const { applySecureCors, verifySupabaseUserJwt, verifyPluggyItemOwnership } = require('./_security');

/**
 * POST /api/pluggy-connect-token
 * Gera o Connect Token na Pluggy via REST nativo (CommonJS),
 * exigindo origem autorizada e sessão Supabase válida (OWASP A01 / A07).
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
    return res.status(403).json({ error: 'Origem não autorizada', erro: 'Origem não autorizada' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido', erro: 'Método não permitido' });
  }

  try {
    // Exige usuário autenticado antes de consumir credenciais Pluggy do servidor
    const authCheck = await verifySupabaseUserJwt(req);
    if (!authCheck.ok) {
      return res.status(authCheck.status || 401).json({
        error: authCheck.error || 'Autenticação obrigatória.',
        erro: authCheck.error || 'Autenticação obrigatória.'
      });
    }

    const clientId = process.env.PLUGGY_CLIENT_ID;
    const clientSecret = process.env.PLUGGY_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      return res.status(500).json({
        error: 'Variáveis PLUGGY_CLIENT_ID ou PLUGGY_CLIENT_SECRET não definidas na Vercel.',
        erro: 'Variáveis PLUGGY_CLIENT_ID ou PLUGGY_CLIENT_SECRET não definidas na Vercel.'
      });
    }

    // Obter API Key da Pluggy via autenticação
    const authResponse = await fetch('https://api.pluggy.ai/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, clientSecret })
    });

    if (!authResponse.ok) {
      const authErr = await authResponse.text();
      console.error('[Pluggy Auth Error]:', authErr);
      return res.status(authResponse.status).json({
        error: 'Falha na autenticação da Pluggy',
        erro: 'Falha na autenticação da Pluggy'
      });
    }

    const { apiKey } = await authResponse.json();

    // Prepara payload sanitizado de criação do Connect Token vinculando estritamente ao usuário autenticado
    const rawBody = (req.body && typeof req.body === 'object') ? req.body : {};
    const bodyPayload = {
      options: {
        clientUserId: String(authCheck.user.id)
      }
    };
    if (rawBody.itemId) {
      const requestedItemId = String(rawBody.itemId).trim();
      if (!/^[a-zA-Z0-9-]{10,64}$/.test(requestedItemId)) {
        return res.status(400).json({ error: 'Identificador itemId inválido.', erro: 'Identificador itemId inválido.' });
      }
      // Verificação fail-closed de propriedade do itemId antes de emitir Connect Token de reconexão
      const itemCheckResp = await fetch(`https://api.pluggy.ai/items/${encodeURIComponent(requestedItemId)}`, {
        headers: { 'X-API-KEY': apiKey }
      });
      if (!itemCheckResp.ok) {
        return res.status(403).json({
          error: 'Não foi possível confirmar propriedade da conexão bancária.',
          erro: 'Não foi possível confirmar propriedade da conexão bancária.'
        });
      }
      const itemData = await itemCheckResp.json();
      const ownsItem = await verifyPluggyItemOwnership({
        itemData,
        itemId: requestedItemId,
        userId: authCheck.user.id,
        authHeader: req.headers?.authorization
      });
      if (!ownsItem) {
        return res.status(403).json({
          error: 'Acesso negado: esta conexão bancária pertence a outro usuário.',
          erro: 'Acesso negado: esta conexão bancária pertence a outro usuário.'
        });
      }
      bodyPayload.itemId = requestedItemId;
    }

    // Criar o connect token
    const tokenResponse = await fetch('https://api.pluggy.ai/connect_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': apiKey
      },
      body: JSON.stringify(bodyPayload)
    });

    if (!tokenResponse.ok) {
      const tokenErr = await tokenResponse.text();
      console.error('[Pluggy Token Error]:', tokenErr);
      return res.status(tokenResponse.status).json({
        error: 'Falha ao gerar Connect Token na Pluggy',
        erro: 'Falha ao gerar Connect Token na Pluggy'
      });
    }

    const tokenData = await tokenResponse.json();
    const finalToken = tokenData.accessToken || tokenData.connectToken;

    return res.status(200).json({
      ...tokenData,
      accessToken: finalToken,
      connectToken: finalToken
    });

  } catch (error) {
    console.error('[pluggy-connect-token crash]:', error.message);
    return res.status(500).json({
      error: error.message || 'Erro interno do servidor',
      erro: error.message || 'Erro interno do servidor'
    });
  }
};
