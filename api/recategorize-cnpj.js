const { applySecureCors, verifySupabaseUserJwt } = require('./_security');
const { extractCnpjFromPluggyTx, resolveCategoriesByCnpjDetailed } = require('./_cnpj-categorizer');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const DEFAULT_SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5jcGRnY3hvemlla3d1cmFsd3p4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNzIzODAsImV4cCI6MjEwODY0ODM4MH0.sQ2fzs3rRbwVKjHrwa6wAP5mAugKtPIbOeSzbSpxD1Y';

function sanitizeUrl(rawUrl) {
    if (!rawUrl) return DEFAULT_SUPABASE_URL;
    const str = String(rawUrl).trim();
    const mdMatch = str.match(/\((https?:\/\/[^)]+)\)/) || str.match(/(https?:\/\/[^\s\]"')]+)/);
    return (mdMatch && mdMatch[1] ? mdMatch[1] : str).replace(/\/+$/, '') || DEFAULT_SUPABASE_URL;
}

module.exports = async function handler(req, res) {
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With'
    });

    if (req.method === 'OPTIONS') {
        return res.status(cors.allowed ? 200 : 403).end();
    }
    if (!cors.allowed) {
        return res.status(403).json({ ok: false, error: 'Origem não autorizada' });
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Método não permitido' });
    }

    const authCheck = await verifySupabaseUserJwt(req);
    if (!authCheck.ok) {
        return res.status(authCheck.status || 401).json({
            ok: false,
            error: authCheck.error || 'Sessão inválida ou expirada.'
        });
    }

    const uid = String(authCheck.user.id);
    const supabaseUrl = sanitizeUrl(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const anonKey = String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON).trim();
    const apiKey = serviceKey || anonKey;
    const bearer = serviceKey ? `Bearer ${serviceKey}` : `Bearer ${authCheck.jwt}`;
    const safeUid = encodeURIComponent(uid);

    try {
        const listResp = await fetch(
            `${supabaseUrl}/rest/v1/bank_statements?select=id,description,raw_description,pluggy_category,merchant_data,payment_data,raw_data&user_id=eq.${safeUid}&type=eq.expense&limit=2000`,
            {
                headers: {
                    'apikey': apiKey,
                    'Authorization': bearer
                }
            }
        );

        if (!listResp.ok) {
            return res.status(502).json({ ok: false, error: 'Falha ao consultar extratos no banco de dados.' });
        }

        const rows = await listResp.json().catch(() => []);
        const statements = Array.isArray(rows) ? rows : [];

        const rowCnpjList = [];
        const uniqueCnpjs = new Set();
        for (let i = 0; i < statements.length; i += 1) {
            const row = statements[i];
            const cnpj = extractCnpjFromPluggyTx(row);
            if (cnpj) {
                rowCnpjList.push({ row, cnpj });
                uniqueCnpjs.add(cnpj);
            }
        }

        if (uniqueCnpjs.size === 0) {
            return res.status(200).json({
                ok: true,
                scanned: statements.length,
                cnpjsFound: 0,
                resolvedCnpjs: 0,
                updatedCount: 0,
                remainingUnresolved: 0,
                unresolvableCnpjs: 0,
                attemptedCnpjs: 0
            });
        }

        // Limite alto o bastante para tentar todos os CNPJs típicos num
        // clique só; o que passar do limite é o único "restante" real.
        const detailed = await resolveCategoriesByCnpjDetailed(Array.from(uniqueCnpjs), {
            supabaseUrl,
            serviceKey,
            anonKey,
            authHeader: `Bearer ${authCheck.jwt}`,
            maxExternalLookups: 50
        });
        const cnpjCategories = detailed.categories;

        const idsByCategory = new Map();
        for (let i = 0; i < rowCnpjList.length; i += 1) {
            const { row, cnpj } = rowCnpjList[i];
            const resolvedCat = cnpjCategories.get(cnpj);
            if (!resolvedCat || resolvedCat === 'Outros') continue;
            if (String(row.pluggy_category || '').trim() === resolvedCat) continue;
            if (!idsByCategory.has(resolvedCat)) idsByCategory.set(resolvedCat, []);
            idsByCategory.get(resolvedCat).push(row.id);
        }

        let updatedCount = 0;
        for (const [category, ids] of idsByCategory.entries()) {
            for (let i = 0; i < ids.length; i += 80) {
                const chunk = ids.slice(i, i + 80);
                const idList = chunk.map(idVal => encodeURIComponent(String(idVal))).join(',');
                const patchResp = await fetch(
                    `${supabaseUrl}/rest/v1/bank_statements?user_id=eq.${safeUid}&id=in.(${idList})`,
                    {
                        method: 'PATCH',
                        headers: {
                            'Content-Type': 'application/json',
                            'apikey': apiKey,
                            'Authorization': bearer,
                            'Prefer': 'return=minimal'
                        },
                        body: JSON.stringify({ pluggy_category: category })
                    }
                );
                if (patchResp.ok) {
                    updatedCount += chunk.length;
                }
            }
        }

        // remainingUnresolved = só CNPJs ainda NÃO tentados (passaram do
        // limite do clique). CNPJ tentado e irresolúvel (intermediário,
        // CNAE genérico -> 'Outros', provedor sem resposta) não é pendência:
        // contá-lo aqui fazia a tela pedir clique de novo para sempre,
        // sempre com o mesmo número.
        const resolvedCnpjs = Array.from(cnpjCategories.values()).filter(c => c && c !== 'Outros').length;

        return res.status(200).json({
            ok: true,
            scanned: statements.length,
            cnpjsFound: uniqueCnpjs.size,
            resolvedCnpjs,
            updatedCount,
            remainingUnresolved: detailed.notAttempted.length,
            unresolvableCnpjs: detailed.unresolvable.length,
            attemptedCnpjs: detailed.attempted.length
        });
    } catch (err) {
        console.error('[RecategorizeCNPJ] Erro inesperado:', err?.message || err);
        return res.status(500).json({ ok: false, error: 'Erro ao processar recategorização por CNPJ.' });
    }
};

