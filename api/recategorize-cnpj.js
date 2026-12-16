const { applySecureCors, verifySupabaseUserJwt, getRequestId, sendGenericError } = require('./_security');
const { extractCnpjFromPluggyTx, resolveCategoriesByCnpjDetailed } = require('./_cnpj-categorizer');
const { resolveCategory, isManualCategorySource } = require('./_categorization');
const { mapPluggyCategory } = require('./pluggy-sync');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const DEFAULT_SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5jcGRnY3hvemlla3d1cmFsd3p4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNzIzODAsImV4cCI6MjEwODY0ODM4MH0.sQ2fzs3rRbwVKjHrwa6wAP5mAugKtPIbOeSzbSpxD1Y';
const PAGE_SIZE = 1000;
const MAX_ROWS = 20000;

function sanitizeUrl(rawUrl) {
    if (!rawUrl) return DEFAULT_SUPABASE_URL;
    const str = String(rawUrl).trim();
    const mdMatch = str.match(/\((https?:\/\/[^)]+)\)/) || str.match(/(https?:\/\/[^\s\]"')]+)/);
    return (mdMatch && mdMatch[1] ? mdMatch[1] : str).replace(/\/+$/, '') || DEFAULT_SUPABASE_URL;
}

module.exports = async function handler(req, res) {
    const requestId = getRequestId(req, res);
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With'
    });
    if (req.method === 'OPTIONS') return res.status(cors.allowed ? 200 : 403).end();
    if (!cors.allowed) return res.status(403).json({ ok: false, error: 'Origem não autorizada' });
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Método não permitido' });

    const authCheck = await verifySupabaseUserJwt(req);
    if (!authCheck.ok) {
        return res.status(authCheck.status || 401).json({ ok: false, error: authCheck.error || 'Sessão inválida ou expirada.' });
    }

    const uid = String(authCheck.user.id);
    const supabaseUrl = sanitizeUrl(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const anonKey = String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON).trim();
    // S5/S4: extratos do usuário são lidos/gravados com o JWT dele
    // (RLS ligado). A service_role é usada só dentro do categorizador
    // para gravar o cache global de CNPJ.
    const apiKey = anonKey;
    const bearer = `Bearer ${authCheck.jwt}`;
    const safeUid = encodeURIComponent(uid);
    const headers = { 'apikey': apiKey, 'Authorization': bearer };
    // N10: maxDuration=30; reserva tempo para leitura paginada + PATCHes.
    const deadlineAt = Date.now() + 26000;
    const partialErrors = [];

    try {
        // N9: paginação honesta com ordem estável (antes limit=2000 sem
        // ordem truncava em silêncio). Inclui category_source (trava
        // manual, N8); sem a migration 014, cai para o select legado.
        const selectWithSource = 'id,description,raw_description,pluggy_category,category_source,merchant_data,payment_data,raw_data';
        const selectLegacy = 'id,description,raw_description,pluggy_category,merchant_data,payment_data,raw_data';
        let selectCols = selectWithSource;
        const statements = [];
        let truncated = false;
        for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
            const url = `${supabaseUrl}/rest/v1/bank_statements?select=${selectCols}&user_id=eq.${safeUid}&type=eq.expense&order=id.asc&offset=${offset}&limit=${PAGE_SIZE}`;
            const listResp = await fetch(url, { headers });
            if (!listResp.ok) {
                if (selectCols === selectWithSource && offset === 0) {
                    selectCols = selectLegacy;
                    partialErrors.push('category_source_column_unavailable');
                    offset -= PAGE_SIZE;
                    continue;
                }
                return res.status(502).json({ ok: false, error: 'Falha ao consultar extratos no banco de dados.', partialErrors });
            }
            const rows = await listResp.json().catch(() => []);
            const page = Array.isArray(rows) ? rows : [];
            statements.push(...page);
            if (page.length < PAGE_SIZE) break;
            if (offset + PAGE_SIZE >= MAX_ROWS) truncated = true;
        }
        if (truncated) partialErrors.push('bank_statements_truncated');

        const rowCnpj = new Map();
        const uniqueCnpjs = new Set();
        let manualLocked = 0;
        for (const row of statements) {
            if (isManualCategorySource(row.category_source)) { manualLocked += 1; continue; }
            const cnpj = extractCnpjFromPluggyTx(row);
            if (cnpj) {
                rowCnpj.set(row.id, cnpj);
                uniqueCnpjs.add(cnpj);
            }
        }

        const detailed = uniqueCnpjs.size > 0
            ? await resolveCategoriesByCnpjDetailed(Array.from(uniqueCnpjs), {
                supabaseUrl, serviceKey, anonKey,
                authHeader: `Bearer ${authCheck.jwt}`,
                maxExternalLookups: 50,
                deadlineMs: Math.max(0, Math.min(15000, deadlineAt - Date.now() - 8000))
            })
            : { categories: new Map(), attempted: [], unresolvable: [], notAttempted: [], truncated: false };
        if (detailed.truncated) partialErrors.push('cnpj_categorization_truncated');
        const cnpjCategories = detailed.categories;

        // N8: recalcula a categoria COMPLETA (descrição forte, marketplace,
        // CNPJ, Pluggy, fallback) e grava se mudou — inclusive corrigindo
        // linha antiga errada para Outros/Transferências, não só quando o
        // CNPJ resolve algo != Outros. Trava manual nunca é tocada.
        const updatesByKey = new Map(); // `${category}|${source}` -> ids
        let unchanged = 0;
        for (const row of statements) {
            if (isManualCategorySource(row.category_source)) continue;
            const desc = row.description || row.raw_description || '';
            const rawPluggy = row.raw_data?.category || '';
            const mapped = mapPluggyCategory(rawPluggy, desc, true);
            const cnpj = rowCnpj.get(row.id) || '';
            const resolved = resolveCategory({
                desc,
                pluggyMappedCategory: mapped,
                cnpj,
                cnpjCategory: cnpj ? cnpjCategories.get(cnpj) : '',
                currentCategory: row.pluggy_category,
                categorySource: row.category_source,
                isExpense: true
            });
            const current = String(row.pluggy_category || '').trim();
            if (resolved.category === current && String(row.category_source || '') === resolved.source) {
                unchanged += 1;
                continue;
            }
            const key = `${resolved.category}|${resolved.source}`;
            if (!updatesByKey.has(key)) updatesByKey.set(key, { category: resolved.category, source: resolved.source, ids: [] });
            updatesByKey.get(key).ids.push(row.id);
        }

        let updatedCount = 0;
        let failedCount = 0;
        for (const { category, source, ids } of updatesByKey.values()) {
            for (let i = 0; i < ids.length; i += 80) {
                if (Date.now() >= deadlineAt) {
                    truncated = true;
                    partialErrors.push('recategorize_deadline');
                    failedCount += ids.length - i;
                    break;
                }
                const chunk = ids.slice(i, i + 80);
                const idList = chunk.map(idVal => encodeURIComponent(String(idVal))).join(',');
                const patchUrl = `${supabaseUrl}/rest/v1/bank_statements?user_id=eq.${safeUid}&id=in.(${idList})`;
                let patchResp = await fetch(patchUrl, {
                    method: 'PATCH',
                    headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
                    body: JSON.stringify(selectCols === selectWithSource
                        ? { pluggy_category: category, category_source: source }
                        : { pluggy_category: category })
                });
                if (!patchResp.ok && selectCols === selectWithSource) {
                    partialErrors.push('category_source_column_unavailable');
                    patchResp = await fetch(patchUrl, {
                        method: 'PATCH',
                        headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
                        body: JSON.stringify({ pluggy_category: category })
                    });
                }
                if (patchResp.ok) updatedCount += chunk.length;
                else {
                    failedCount += chunk.length;
                    partialErrors.push('bank_statements_patch_error');
                }
            }
        }

        const resolvedCnpjs = Array.from(cnpjCategories.values()).filter(c => c && c !== 'Outros').length;
        return res.status(200).json({
            ok: true,
            partial: partialErrors.length > 0,
            partialErrors: Array.from(new Set(partialErrors)),
            truncated: Boolean(truncated || detailed.truncated),
            scanned: statements.length,
            cnpjsFound: uniqueCnpjs.size,
            resolvedCnpjs,
            updatedCount,
            failedCount,
            unchangedCount: unchanged,
            manualLockedCount: manualLocked,
            remainingUnresolved: detailed.notAttempted.length,
            unresolvableCnpjs: detailed.unresolvable.length,
            attemptedCnpjs: detailed.attempted.length
        });
    } catch (err) {
        return sendGenericError(res, {
            status: 500,
            message: 'Erro ao processar recategorização por CNPJ.',
            requestId,
            event: 'recategorize_cnpj_failed',
            error: err,
            extra: { partialErrors }
        });
    }
};
