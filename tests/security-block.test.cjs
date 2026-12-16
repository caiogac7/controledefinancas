const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function createHttpMock() {
    return {
        statusCode: null,
        body: null,
        headers: {},
        setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        end() { return this; }
    };
}

test('S12 sendGenericError devolve erro genérico + requestId e log sem PII', () => {
    const { sendGenericError, getRequestId } = require('../api/_security.js');
    const req = { headers: {} };
    const res = createHttpMock();
    const requestId = getRequestId(req, res);
    assert.ok(requestId);
    assert.equal(res.headers['X-Request-Id'], requestId);

    const origError = console.error;
    const logged = [];
    console.error = (...args) => logged.push(args.join(' '));
    try {
        const sensitive = new Error('falha para pessoa@exemplo.com item abcdef123456 valor 9999');
        sensitive.code = 'XX000';
        sendGenericError(res, {
            status: 500,
            message: 'Erro interno.',
            requestId,
            event: 'teste_generico',
            error: sensitive
        });
    } finally {
        console.error = origError;
    }
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'Erro interno.');
    assert.equal(res.body.requestId, requestId);
    const logText = logged.join('\n');
    assert.ok(logText.includes(requestId));
    assert.ok(!logText.includes('pessoa@exemplo.com'));
    assert.ok(!logText.includes('abcdef123456'));
    assert.ok(!logText.includes('9999'));
});

test('S12 pluggy-connect-token não vaza corpo de erro do provedor', async () => {
    const handler = require('../api/pluggy-connect-token.js');
    const origFetch = global.fetch;
    const prev = { id: process.env.PLUGGY_CLIENT_ID, sec: process.env.PLUGGY_CLIENT_SECRET };
    process.env.PLUGGY_CLIENT_ID = 'pluggy_id_test';
    process.env.PLUGGY_CLIENT_SECRET = 'pluggy_secret_test';
    global.fetch = async (url) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) {
            return { ok: true, json: async () => ({ id: 'user-1' }) };
        }
        if (u.includes('api.pluggy.ai/auth')) {
            return { ok: false, status: 500, text: async () => 'detalhe-interno-do-provedor', json: async () => ({}) };
        }
        return { ok: false, status: 500, text: async () => '', json: async () => ({}) };
    };
    const origError = console.error;
    console.error = () => {};
    try {
        const res = createHttpMock();
        await handler({
            method: 'POST',
            headers: { origin: 'https://controledefinancas.vercel.app', authorization: 'Bearer jwt-teste' },
            body: {}
        }, res);
        assert.equal(res.statusCode, 502);
        assert.ok(res.body.requestId);
        assert.ok(!JSON.stringify(res.body).includes('detalhe-interno-do-provedor'));
    } finally {
        console.error = origError;
        global.fetch = origFetch;
        if (prev.id === undefined) delete process.env.PLUGGY_CLIENT_ID; else process.env.PLUGGY_CLIENT_ID = prev.id;
        if (prev.sec === undefined) delete process.env.PLUGGY_CLIENT_SECRET; else process.env.PLUGGY_CLIENT_SECRET = prev.sec;
    }
});

test('S5 cliente user nunca usa service_role; cliente service exige chave explícita', async () => {
    const { createUserSupabaseClient, createServiceSupabaseClient } = require('../api/pluggy-sync.js');
    const origFetch = global.fetch;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-for-test';
    const seen = [];
    global.fetch = async (url, opts = {}) => {
        seen.push({ url: String(url), headers: opts.headers || {} });
        return { ok: true, status: 200, json: async () => [] };
    };
    try {
        const userClient = createUserSupabaseClient('https://example.supabase.co', 'jwt-do-usuario');
        assert.equal(userClient.mode, 'user');
        await userClient.from('credit_bills').select('id').eq('user_id', 'user-1');
        assert.equal(seen[0].headers.Authorization, 'Bearer jwt-do-usuario');
        assert.notEqual(seen[0].headers.apikey, 'fake-service-role-for-test');

        const serviceClient = createServiceSupabaseClient('https://example.supabase.co', 'fake-service-role-for-test');
        assert.equal(serviceClient.mode, 'service');
        await serviceClient.from('credit_bills').select('id');
        assert.equal(seen[1].headers.Authorization, 'Bearer fake-service-role-for-test');

        delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        assert.throws(() => createServiceSupabaseClient('https://example.supabase.co', ''), /service_role/);
    } finally {
        global.fetch = origFetch;
        if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    }
});

test('S5 credit_bills usa onConflict composto (user_id,id) em todos os upserts', () => {
    for (const rel of ['api/pluggy-sync.js', 'api/pluggy-webhook.js', 'js/app.js']) {
        const src = read(rel);
        assert.ok(src.includes("from('credit_bills')"), rel);
        assert.ok(!/credit_bills'\)\.upsert\([^)]*onConflict: 'id'/.test(src), rel);
        assert.ok(src.includes("onConflict: 'user_id,id'"), rel);
    }
    // Endpoints em nome do usuário não instanciam cliente service.
    assert.ok(!read('api/invoice-calculator.js').includes('SUPABASE_SERVICE_ROLE_KEY'));
    assert.ok(read('api/pluggy-webhook.js').includes('createServiceSupabaseClient'));
});

test('S2 isLegacyPluggyClaimAllowed exige reclamante único pré-corte', () => {
    const { isLegacyPluggyClaimAllowed } = require('../api/_security.js');
    const cutoff = Date.parse('2026-12-16T00:00:00.000Z');
    assert.equal(isLegacyPluggyClaimAllowed(
        [{ user_id: 'u1', created_at: '2026-11-01T00:00:00.000Z' }], 'u1', cutoff), true);
    assert.equal(isLegacyPluggyClaimAllowed(
        [{ user_id: 'u1', created_at: '2026-12-20T00:00:00.000Z' }], 'u1', cutoff), false);
    assert.equal(isLegacyPluggyClaimAllowed(
        [
            { user_id: 'u1', created_at: '2026-11-01T00:00:00.000Z' },
            { user_id: 'u2', created_at: '2026-11-01T00:00:00.000Z' }
        ], 'u1', cutoff), false);
    assert.equal(isLegacyPluggyClaimAllowed([], 'u1', cutoff), false);
    assert.equal(isLegacyPluggyClaimAllowed(
        [{ user_id: 'u1', created_at: null }], 'u1', cutoff), false);
});

test('S1 migration 009: checagem de dono, REVOKE EXECUTE e drop da função hardcoded', () => {
    const sql = read('sql/009_security_rpc_owner_checks.sql');
    assert.equal((sql.match(/RAISE EXCEPTION 'Acesso negado\.'/g) || []).length, 5);
    assert.ok(sql.includes('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated'));
    assert.ok(sql.includes('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon'));
    assert.ok(sql.includes('DROP FUNCTION IF EXISTS public.sync_profile_settings_json(uuid)'));
    for (const fn of [
        'clean_synthetic_statements', 'recalculate_credit_bills_from_statements',
        'recalculate_user_credit_bills', 'refresh_user_settings_bills'
    ]) {
        assert.ok(sql.includes(fn), fn);
    }
    // Função removida também do snapshot do repo (sem dados hardcoded).
    const snapshot = read('sql/schema_producao_completo.sql');
    assert.ok(!snapshot.includes('CREATE OR REPLACE FUNCTION public.sync_profile_settings_json'));
});

test('S2 migration 010: pluggy_items só service_role e backfill só não ambíguo', () => {
    const sql = read('sql/010_pluggy_items_ownership.sql');
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.pluggy_items'));
    assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
    assert.ok(sql.includes('REVOKE ALL ON public.pluggy_items FROM PUBLIC, anon, authenticated'));
    assert.ok(sql.includes('GRANT ALL ON public.pluggy_items TO service_role'));
    assert.ok(sql.includes('HAVING COUNT(DISTINCT c.user_id) = 1'));
    assert.ok(sql.includes('ON CONFLICT (item_id) DO NOTHING'));
    assert.ok(!/CREATE POLICY[^;]*pluggy_items/.test(sql));
});

test('S3 migration 011: trigger força pending/member_id NULL e leitura mínima via RPC', () => {
    const sql = read('sql/011_account_links_insert_guard.sql');
    assert.ok(sql.includes('BEFORE INSERT ON public.account_links'));
    assert.ok(sql.includes("NEW.status := 'pending'"));
    assert.ok(sql.includes('NEW.member_id := NULL'));
    assert.ok(sql.includes('DROP POLICY IF EXISTS shared_accounts_read_profiles'));
    assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.get_shared_profile'));
    assert.ok(sql.includes("al.status = 'accepted'"));
    // Frontend usa a RPC e convida com member_id nulo.
    const app = read('js/app.js');
    assert.ok(app.includes("rpc('get_shared_profile'"));
    assert.ok(app.includes('member_id: null'));
});

test('S4 migrations 008/012: sem escrita authenticated, CHECKs e backup antes do DELETE', () => {
    for (const rel of ['sql/008_cnpj_category_cache_write.sql', 'sql/012_cnpj_category_cache_hardening.sql']) {
        const sql = read(rel);
        assert.ok(!sql.includes('CREATE POLICY cnpj_category_cache_insert_auth'), rel);
        assert.ok(!sql.includes('CREATE POLICY cnpj_category_cache_update_auth'), rel);
        assert.ok(sql.includes('DROP POLICY IF EXISTS cnpj_category_cache_insert_auth'), rel);
        assert.ok(sql.includes('REVOKE INSERT, UPDATE, DELETE ON public.cnpj_category_cache FROM PUBLIC, anon, authenticated'), rel);
        assert.ok(sql.includes('GRANT ALL ON public.cnpj_category_cache TO service_role'), rel);
        assert.ok(sql.includes('cnpj_category_cache_cnpj_format_chk'), rel);
        assert.ok(sql.includes('cnpj_category_cache_category_chk'), rel);
        const backupIdx = sql.indexOf('cnpj_category_cache_backup_20261216 AS');
        const deleteIdx = sql.indexOf('DELETE FROM public.cnpj_category_cache');
        assert.ok(backupIdx !== -1 && deleteIdx !== -1 && backupIdx < deleteIdx, rel);
    }
});

test('S5 migration 013 cria índice único composto de credit_bills', () => {
    const sql = read('sql/013_credit_bills_composite_unique.sql');
    assert.ok(sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS credit_bills_user_id_id_uidx'));
    assert.ok(sql.includes('ON public.credit_bills (user_id, id)'));
});

test('S9 _security não deriva origem de Host/X-Forwarded-Host', () => {
    const src = read('api/_security.js');
    assert.ok(!src.includes("headers?.['x-forwarded-host']"));
    assert.ok(!src.includes('headers?.host'));
    assert.ok(src.includes('ALLOWED_ORIGINS'));
    assert.ok(src.includes('isProductionRuntime'));
});

test('S12 nenhum endpoint devolve error.message cru ao cliente', () => {
    const apiFiles = fs.readdirSync(path.join(root, 'api')).filter(f => f.endsWith('.js'));
    for (const file of apiFiles) {
        const src = read(path.join('api', file));
        assert.ok(!/error:\s*error\.message/.test(src), file);
        assert.ok(!/error:\s*err\?\.message/.test(src), file);
        assert.ok(!/erro:.*err\?\.message/.test(src), file);
        assert.ok(!/console\.(log|warn|error)\([^)]*\$\{(itemId|accountId|acc\.id|acc\?\.id)\}/.test(src), file);
    }
});
