const { applySecureCors } = require('./_security');
const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const DEFAULT_SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5jcGRnY3hvemlla3d1cmFsd3p4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNzIzODAsImV4cCI6MjEwODY0ODM4MH0.sQ2fzs3rRbwVKjHrwa6wAP5mAugKtPIbOeSzbSpxD1Y';

/**
 * POST /api/excluir-conta
 * Exclui todos os dados relacionais e a conta de autenticação (auth.users)
 * do usuário autenticado via Service Role Key no servidor (Conformidade LGPD & OWASP).
 */
module.exports = async function handler(req, res) {
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With'
    });
    if (req.method === 'OPTIONS') {
        return res.status(cors.allowed ? 200 : 403).end();
    }
    if (!cors.allowed) {
        return res.status(403).json({ erro: 'Origem não autorizada' });
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ erro: 'Método não permitido' });
    }

    const rawUrl = String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL).trim();
    const mdMatch = rawUrl.match(/\((https?:\/\/[^)]+)\)/) || rawUrl.match(/(https?:\/\/[^\s\]"')]+)/);
    const SUPABASE_URL = (mdMatch && mdMatch[1] ? mdMatch[1] : rawUrl).replace(/\/+$/, '');
    const SUPABASE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON).trim();

    const authHeader = req.headers.authorization || '';
    const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!jwt) {
        return res.status(401).json({ erro: 'Token de autenticação ausente' });
    }

    try {
        const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
            headers: {
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${jwt}`
            }
        });
        if (!userRes.ok) {
            return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
        }
        const user = await userRes.json();
        const userId = user?.id;
        if (!userId) {
            return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
        }

        const bearer = process.env.SUPABASE_SERVICE_ROLE_KEY || jwt;
        const headers = {
            'apikey': SUPABASE_KEY,
            'Authorization': `Bearer ${bearer}`,
            'Prefer': 'return=minimal'
        };

        // 0. Revoga conexões ativas na Pluggy antes de apagar os registros locais (LGPD)
        if (process.env.PLUGGY_CLIENT_ID && process.env.PLUGGY_CLIENT_SECRET) {
            try {
                const banksRes = await fetch(`${SUPABASE_URL}/rest/v1/banks?select=pluggy_item_id&user_id=eq.${encodeURIComponent(userId)}`, {
                    headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${bearer}` }
                });
                if (banksRes.ok) {
                    const bankRows = await banksRes.json();
                    const itemIds = Array.from(new Set(
                        (Array.isArray(bankRows) ? bankRows : [])
                            .map(b => String(b?.pluggy_item_id || '').trim())
                            .filter(id => /^[a-zA-Z0-9-]{10,64}$/.test(id))
                    ));
                    if (itemIds.length > 0) {
                        const pAuthRes = await fetch('https://api.pluggy.ai/auth', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                clientId: process.env.PLUGGY_CLIENT_ID,
                                clientSecret: process.env.PLUGGY_CLIENT_SECRET
                            })
                        });
                        if (pAuthRes.ok) {
                            const { apiKey } = await pAuthRes.json();
                            if (apiKey) {
                                await Promise.allSettled(
                                    itemIds.map(id => fetch(`https://api.pluggy.ai/items/${encodeURIComponent(id)}`, {
                                        method: 'DELETE',
                                        headers: { 'X-API-KEY': apiKey }
                                    }))
                                );
                            }
                        }
                    }
                }
            } catch (pluggyErr) {
                console.warn('Aviso ao revogar conexões Pluggy na exclusão de conta:', pluggyErr?.message || pluggyErr);
            }
        }

        // 1. Exclui registros das tabelas relacionais do usuário verificando cada resposta
        const tables = [
            'transactions',
            'bank_statements',
            'credit_bills',
            'credit_cards',
            'banks',
            'categories',
            'category_budgets',
            'daily_summaries',
            'balance_audits',
            'purchase_simulations',
            'user_private_secrets'
        ];
        const deleteRequests = [
            ...tables.map(t => ({
                label: t,
                promise: fetch(`${SUPABASE_URL}/rest/v1/${t}?user_id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE', headers })
            })),
            {
                label: 'account_links',
                promise: fetch(`${SUPABASE_URL}/rest/v1/account_links?or=(owner_id.eq.${encodeURIComponent(userId)},member_id.eq.${encodeURIComponent(userId)})`, { method: 'DELETE', headers })
            },
            {
                label: 'profiles',
                promise: fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE', headers })
            }
        ];

        const settledDeletes = await Promise.all(deleteRequests.map(async d => {
            const r = await d.promise;
            return { label: d.label, ok: r.ok, status: r.status, text: r.ok ? '' : await r.text().catch(() => '') };
        }));

        const failedDeletes = settledDeletes.filter(r => !r.ok);
        if (failedDeletes.length > 0) {
            console.error('Falha ao excluir dados relacionais da conta:', failedDeletes);
            return res.status(500).json({
                sucesso: false,
                erro: `Não foi possível remover todos os dados (${failedDeletes.map(f => f.label).join(', ')}). A conta Auth foi preservada para nova tentativa.`
            });
        }

        // 2. Exclui o usuário do Supabase Auth verificando sucesso
        if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
            return res.status(500).json({
                sucesso: false,
                erro: 'SUPABASE_SERVICE_ROLE_KEY ausente no servidor para concluir a remoção no Auth.'
            });
        }

        const delUserRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
            method: 'DELETE',
            headers: {
                'apikey': process.env.SUPABASE_SERVICE_ROLE_KEY,
                'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
            }
        });
        if (!delUserRes.ok) {
            const authErr = await delUserRes.text().catch(() => '');
            console.error('Erro ao excluir auth.users:', authErr);
            return res.status(500).json({ sucesso: false, erro: 'Falha ao remover usuário do sistema de autenticação.' });
        }

        return res.status(200).json({ sucesso: true });
    } catch (error) {
        console.error('Erro ao excluir conta:', error);
        return res.status(500).json({ erro: 'Erro interno ao processar exclusão de conta' });
    }
};
