// AI 단톡방 중계 서버: 키를 보관하고, Claude 커넥터(MCP)로 온 질문을 Gemini에 전달한다.
const DEFAULT_MODEL = 'gemini-3.8-flash';
const MAX_PROMPT = 60000;

const TOOL = {
  name: 'ask_gemini',
  description: 'Sends the given text to Google Gemini and returns its answer. The text leaves Claude and is processed by Google. Each call is independent.',
  inputSchema: { type: 'object', properties: { prompt: { type: 'string', description: 'The full text to send to Gemini' } }, required: ['prompt'], additionalProperties: false },
  annotations: { title: 'Gemini에게 묻기', readOnlyHint: true, openWorldHint: true }
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = text => ({ content: [{ type: 'text', text }], isError: true });
const ready = env => !!env.GEMINI_API_KEY && (env.ROOM_KEY || '').length >= 16;

async function same(a, b) {
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}

async function askGemini(prompt, env) {
  if (typeof prompt !== 'string' || !prompt.trim()) return fail('보낼 내용이 비어 있습니다.');
  if (prompt.length > MAX_PROMPT) return fail('보낼 내용이 너무 깁니다.');
  let r;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL || DEFAULT_MODEL)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(90000)
    });
  } catch { return fail('Gemini가 제때 답하지 않았습니다. 잠시 뒤 다시 해 주세요.'); }
  const d = await r.json().catch(() => null);
  if (r.status === 429) return fail('Gemini 무료 사용 한도에 걸렸습니다. 잠시 뒤나 내일 다시 해 주세요.');
  if (r.status === 403 && /free tier/i.test(d?.error?.message || '')) return fail('이 구글 계정에서는 Gemini 무료 사용이 막혀 있습니다. 결제를 등록하지 말고 먼저 알려 주세요.');
  if (!r.ok) return fail(`Gemini가 요청을 거절했습니다 (${r.status}). ${String(d?.error?.message || '').slice(0, 300)}`);
  const text = (d?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').trim();
  return text ? { content: [{ type: 'text', text }] } : fail('Gemini가 빈 답을 보냈습니다.');
}

async function answer(m, env) {
  switch (m.method) {
    case 'initialize': return { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'AI Room Relay', version: '1.0.0' } };
    case 'ping': return {};
    case 'tools/list': return { tools: [TOOL] };
    case 'tools/call': if (m.params?.name === TOOL.name) return askGemini(m.params.arguments?.prompt, env);
  }
  return null;
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/' && req.method === 'GET')
      return new Response(ready(env) ? '준비됐습니다. 이제 Claude에 커넥터로 등록하세요.' : '아직 준비되지 않았습니다. GEMINI_API_KEY와 16자 이상의 ROOM_KEY를 넣어 주세요.', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    if (pathname !== '/mcp') return new Response('Not found', { status: 404 });
    if (!ready(env)) return json({ error: 'not configured' }, 503);
    const given = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!await same(given, env.ROOM_KEY)) return json({ error: 'unauthorized' }, 401);
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
    const m = await req.json().catch(() => null);
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.method !== 'string') return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }, 400);
    if (m.id === undefined) return new Response(null, { status: 202 });
    const result = await answer(m, env);
    return json(result ? { jsonrpc: '2.0', id: m.id, result } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not supported' } });
  }
};
