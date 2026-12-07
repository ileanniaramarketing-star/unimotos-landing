// Servidor da landing (sem dependências): arquivos estáticos + /api/lead (encaminha ao Power CRM).
//   npm start                 serve dist/ (produção; porta = PORT da hospedagem)
//   npm run dev               serve os arquivos-fonte em 127.0.0.1:4321, com o cofre carregado
// Flags: --port 4321  --host 127.0.0.1  --src (serve os arquivos-fonte em vez de dist/)
//
// SEGURANÇA: segredos (POWERCRM_TOKEN) só existem aqui, no servidor, como variável de ambiente.
// Nada em index.html, css/, js/ ou assets/ referencia ou recebe o token.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const build = require('./build');
const { processLead } = require('./lib/lead');
const { processPageView } = require('./lib/pageview');
const { status: crmStatus } = require('./lib/powercrm');
const auth = require('./lib/auth');
const store = require('./lib/store');
const planilha = require('./lib/planilha');
const crmsync = require('./lib/crmsync');
const disparo = require('./lib/disparo');
const zapi = require('./lib/zapi');

const has = (name) => process.argv.includes('--' + name);
const arg = (name) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : undefined; };
const PORT = Number(arg('port') || process.env.PORT || 3000);
const HOST = arg('host') || process.env.HOST || '0.0.0.0';
const SRC = has('src');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const PUBLIC = ['index.html', 'motos', 'carros', 'css', 'js', 'assets', 'painel'];
let webRoot = root;
if (!SRC) { if (!fs.existsSync(path.join(dist, 'index.html'))) build(); webRoot = dist; }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.svg', '.json', '.txt']);
const gz = new Map();
const allowedHosts = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);

const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' };

function json(res, code, obj) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, SEC));
  res.end(JSON.stringify(obj));
}

function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  return (xf ? String(xf).split(',')[0].trim() : req.socket.remoteAddress) || 'unknown';
}

function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true; // chamadas sem Origin (curl/servidor) não são navegador
  try {
    const h = new URL(o).host;
    return h === req.headers.host || h === req.headers['x-forwarded-host'] || allowedHosts.includes(h);
  } catch (e) { return false; }
}

function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    let over = false;
    req.on('data', (c) => {
      size += c.length;
      if (over) return;                 // já estourou: descarta o resto (a conexão é fechada após a resposta 413)
      if (size > limit) { over = true; chunks.length = 0; reject(Object.assign(new Error('too_large'), { code: 413 })); }
      else chunks.push(c);
    });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(Object.assign(new Error('bad_json'), { code: 400 })); } });
    req.on('error', reject);
  });
}

// converte "2026-09-01" (ou timestamp em ms) em epoch ms; vazio/ inválido -> undefined (sem filtro)
// edge: 'from' = início do dia, 'to' = fim do dia (horário de Brasília, UTC-3) quando vem só AAAA-MM-DD;
// antes o "Até" virava meia-noite UTC e deixava o dia escolhido (inclusive hoje) de fora.
function parseDateParam(v, edge) {
  if (!v) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const t = Date.parse(v + (edge === 'to' ? 'T23:59:59.999-03:00' : 'T00:00:00.000-03:00'));
    return Number.isFinite(t) ? t : undefined;
  }
  const n = Number(v);
  if (Number.isFinite(n) && String(n) === v) return n;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : undefined;
}

// "Situação no CRM" aceita no filtro das listas (qualquer outro valor é ignorado)
const SITUACOES = ['aberto', 'ganho', 'perdido', 'nao_encontrado', 'pendente'];
const situacaoParam = (v) => (SITUACOES.includes(v) ? v : undefined);

async function api(req, res, p) {
  if (p === '/api/health' && req.method === 'GET') return json(res, 200, { ok: true, crm: crmStatus().state });
  if (p === '/api/lead') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false, error: 'unsupported_media_type' });
    try {
      const body = await readJson(req);
      const out = await processLead(body, { ip: clientIp(req), userAgent: req.headers['user-agent'] || '' });
      return json(res, out.status, out.body);
    } catch (e) {
      if (e.code === 413) { res.setHeader('Connection', 'close'); res.once('finish', () => req.destroy()); }
      return json(res, e.code || 400, { ok: false, error: e.message === 'too_large' ? 'too_large' : 'invalid' });
    }
  }
  // Formulário do Meta: o script da planilha chama aqui (sem navegador, então autentica por segredo e não por origem)
  if (p === '/api/lead-planilha') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    if (!planilha.authorized(req.headers['x-planilha-segredo'])) return json(res, 401, { ok: false, error: 'not_authorized' });
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false, error: 'unsupported_media_type' });
    try {
      const out = await planilha.processRow(await readJson(req, 8 * 1024));
      return json(res, out.status, out.body);
    } catch (e) {
      if (e.code) return json(res, e.code, { ok: false, error: 'invalid' });
      console.error('[planilha]', e.message);
      return json(res, 502, { ok: false, error: 'store_unavailable' }); // o script tenta de novo
    }
  }
  // PageView pro Meta Conversions API (espelha o fbq('track','PageView') do navegador, com dedup por eventId)
  if (p === '/api/pageview') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false, error: 'unsupported_media_type' });
    try {
      const body = await readJson(req, 4 * 1024); // bem menor que o de lead: só campos curtos
      const out = await processPageView(body, { ip: clientIp(req), userAgent: req.headers['user-agent'] || '' });
      return json(res, out.status, out.body);
    } catch (e) {
      return json(res, e.code || 400, { ok: false, error: 'invalid' });
    }
  }

  // ---------- Painel interno (/painel): login via Supabase Auth + leads + relatórios ----------
  // O navegador já cadastrou/entrou direto no Supabase (chave pública "anon") e tem um token de
  // acesso; aqui só confirmamos com o Supabase que esse token é válido e criamos NOSSA sessão.
  if (p === '/api/painel/login') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    if (!auth.configured()) return json(res, 503, { ok: false, error: 'not_configured' });
    if (auth.rateLimited(clientIp(req))) return json(res, 429, { ok: false, error: 'rate_limited' });
    let body;
    try { body = await readJson(req); } catch (e) { return json(res, e.code || 400, { ok: false, error: 'invalid' }); }
    const email = await auth.verifySupabaseToken(body && body.accessToken);
    if (!email) return json(res, 401, { ok: false, error: 'invalid_credentials' });
    res.setHeader('Set-Cookie', auth.createSessionCookie(email));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/painel/logout') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    res.setHeader('Set-Cookie', auth.clearSessionCookie());
    return json(res, 200, { ok: true });
  }
  if (p === '/api/painel/leads' || p === '/api/painel/relatorios') {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    if (!auth.isAuthenticated(req)) return json(res, 401, { ok: false, error: 'not_authenticated' });
    const q = new URL(req.url, 'http://x').searchParams;
    const filters = { veiculo: q.get('veiculo') || undefined, status: q.get('status') || undefined, situacao: situacaoParam(q.get('situacao')), q: q.get('q') || undefined, from: parseDateParam(q.get('from')), to: parseDateParam(q.get('to'), 'to'), limit: q.get('limit') || undefined };
    try {
      if (p === '/api/painel/leads') return json(res, 200, Object.assign({ ok: true }, await store.listLeads(filters)));
      return json(res, 200, Object.assign({ ok: true }, await store.aggregate(filters)));
    } catch (e) {
      console.error('[painel] erro ao consultar o Supabase:', e.message);
      if (store.isSchemaMissing(e)) return json(res, 503, { ok: false, error: 'migration_pendente' });
      return json(res, 502, { ok: false, error: 'store_unavailable' });
    }
  }

  // Conciliação com o Power CRM (botão "Conciliar com o Power CRM"). GET = estado da última conciliação;
  // POST = roda agora (busca etapa/descarte/venda de cada lead no CRM e grava nos leads; só LÊ do CRM).
  if (p === '/api/painel/crm-sync') {
    if (!auth.isAuthenticated(req)) return json(res, 401, { ok: false, error: 'not_authenticated' });
    if (req.method === 'POST') {
      if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
      if (!/^application\/json/i.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false, error: 'unsupported_media_type' });
    } else if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    try {
      if (req.method === 'GET') return json(res, 200, Object.assign({ ok: true }, await crmsync.status()));
      const out = await crmsync.reconcile();
      const code = out.status || 200;
      delete out.status;
      return json(res, code, out);
    } catch (e) {
      console.error('[painel] erro na conciliação:', e.message);
      if (store.isSchemaMissing(e)) return json(res, 503, { ok: false, error: 'migration_pendente' });
      return json(res, 502, { ok: false, error: 'store_unavailable' });
    }
  }

  // Exportação bruta dos leads (CSV) — só com sessão do painel (contém dado pessoal), respeita os filtros da aba Leads
  if (p === '/api/painel/leads.csv') {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'method_not_allowed' });
    if (!auth.isAuthenticated(req)) return json(res, 401, { ok: false, error: 'not_authenticated' });
    const q = new URL(req.url, 'http://x').searchParams;
    const filters = { veiculo: q.get('veiculo') || undefined, status: q.get('status') || undefined, situacao: situacaoParam(q.get('situacao')), q: q.get('q') || undefined, from: parseDateParam(q.get('from')), to: parseDateParam(q.get('to'), 'to') };
    try {
      const csv = await store.exportCsv(filters);
      const nome = 'leads-' + new Date().toISOString().slice(0, 10) + '.csv';
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="' + nome + '"', 'Cache-Control': 'no-store' });
      return res.end(csv);
    } catch (e) {
      console.error('[painel] erro ao exportar:', e.message);
      return json(res, 502, { ok: false, error: 'store_unavailable' });
    }
  }

  // ---------- Disparos em massa (WhatsApp via Z-API) — só com sessão do painel ----------
  if (p === '/api/painel/disparos' || p.startsWith('/api/painel/disparos/')) return disparosApi(req, res, p);

  return json(res, 404, { ok: false, error: 'not_found' });
}

let zapiCache = { at: 0, v: null };
const testHits = new Map(); // limite do "enviar teste": 5 a cada 10 min por IP
async function disparosApi(req, res, p) {
  if (!auth.isAuthenticated(req)) return json(res, 401, { ok: false, error: 'not_authenticated' });
  const isPost = req.method === 'POST';
  if (isPost) {
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false, error: 'unsupported_media_type' });
  } else if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'method_not_allowed' });
  const fail = (e) => {
    if (e && e.code) { if (e.code === 413) { res.setHeader('Connection', 'close'); res.once('finish', () => req.destroy()); } return json(res, e.code, { ok: false, error: e.message === 'too_large' ? 'too_large' : 'invalid' }); }
    console.error('[painel/disparos]', e && e.message);
    return json(res, 502, { ok: false, error: 'store_unavailable' });
  };
  try {
    const rest = p.slice('/api/painel/disparos'.length).replace(/^\/+/, '');
    if (rest === '' && req.method === 'GET') {
      if (Date.now() - zapiCache.at > 15000) zapiCache = { at: Date.now(), v: await zapi.status() };
      return json(res, 200, { ok: true, zapi: zapiCache.v, limiteDiario: Number(process.env.DISPARO_LIMITE_DIARIO) || 500, maxDestinatarios: disparo.MAX_RECIPIENTS, campanhas: await disparo.listCampaigns() });
    }
    if (rest === '' && isPost) { const out = await disparo.createCampaign(await readJson(req, 3 * 1024 * 1024), auth.sessionUser(req)); return json(res, out.status, out.body); }
    if (rest === 'midia' && isPost) {
      const b = await readJson(req, 23 * 1024 * 1024);
      const out = await disparo.uploadMedia(b && b.contentType, b && b.data);
      return out.error ? json(res, out.error === 'arquivo_grande' ? 413 : 400, { ok: false, error: out.error }) : json(res, 200, { ok: true, url: out.url, tipo: out.tipo });
    }
    if (rest === 'teste' && isPost) {
      const ip = clientIp(req), now = Date.now();
      const hits = (testHits.get(ip) || []).filter((t) => now - t < 600000);
      if (hits.length >= 5) return json(res, 429, { ok: false, error: 'rate_limited' });
      hits.push(now); testHits.set(ip, hits);
      const out = await disparo.sendTest(await readJson(req, 16 * 1024));
      return json(res, out.status, out.body);
    }
    const m = /^([0-9a-f-]{36})(?:\/(pausar|retomar|cancelar))?$/.exec(rest);
    if (m && req.method === 'GET' && !m[2]) {
      const c = await disparo.getCampaign(m[1], new URL(req.url, 'http://x').searchParams.get('status') || undefined);
      return c ? json(res, 200, { ok: true, campanha: c }) : json(res, 404, { ok: false, error: 'not_found' });
    }
    if (m && m[2] && isPost) {
      await readJson(req).catch(() => ({}));
      const fn = { pausar: disparo.pause, retomar: disparo.resume, cancelar: disparo.cancel }[m[2]];
      const changed = await fn(m[1]);
      return json(res, changed ? 200 : 409, { ok: changed, error: changed ? undefined : 'estado_invalido' });
    }
    return json(res, 404, { ok: false, error: 'not_found' });
  } catch (e) { return fail(e); }
}

// GET em /painel,/painel/ ou /painel/index.html: exige sessão válida (senão manda pro login).
// GET em /painel/login(.html) com sessão já válida: manda pro painel (evita mostrar login à toa).
// Demais arquivos dentro de /painel/ (css, js) são estáticos normais — sem dado nenhum ali.
function painelPageGuard(req, res, p) {
  const isShell = p === '/painel' || p === '/painel/' || p === '/painel/index.html';
  const isLogin = p === '/painel/login' || p === '/painel/login.html';
  if (!isShell && !isLogin) return false;
  const authed = auth.isAuthenticated(req);
  if (isShell && !authed) { res.writeHead(302, Object.assign({ Location: '/painel/login' }, SEC)); res.end(); return true; }
  if (isLogin && authed) { res.writeHead(302, Object.assign({ Location: '/painel/' }, SEC)); res.end(); return true; }
  if (p === '/painel') { res.writeHead(302, Object.assign({ Location: '/painel/' }, SEC)); res.end(); return true; }
  return false; // segue para o serveStatic normal (index.html ou login.html)
}

function serveStatic(req, res, p) {
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(webRoot, p));
  if (!file.startsWith(webRoot + path.sep) && file !== webRoot) { res.writeHead(403, SEC); res.end('forbidden'); return; }
  if (SRC) { // modo dev: só expõe o que é público (nunca package.json, scripts/, config/, .local/, .git/…)
    const first = path.relative(webRoot, file).split(path.sep)[0];
    if (!PUBLIC.includes(first)) { res.writeHead(404, SEC); res.end('404'); return; }
  }
  fs.stat(file, (err, st) => {
    // /motos -> /motos/ (mantém a query string das campanhas: ?utm_source=...)
    if (!err && st.isDirectory() && !req.url.split('?')[0].endsWith('/')) {
      const q = req.url.indexOf('?') > -1 ? req.url.slice(req.url.indexOf('?')) : '';
      res.writeHead(301, Object.assign({ Location: req.url.split('?')[0] + '/' + q }, SEC)); res.end(); return;
    }
    if (err || !st.isFile()) { res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, SEC)); res.end('404 - página não encontrada'); return; }
    const ext = path.extname(file).toLowerCase();
    // Cache: HTML/CSS/JS SEMPRE revalidam (nunca ficam "velhos" depois de um deploy); só arquivos com
    // versão no endereço (?v=hash, gerado por scripts/version-assets.js) podem ficar em cache por 1 ano.
    const query = req.url.indexOf('?') > -1 ? req.url.slice(req.url.indexOf('?') + 1) : '';
    const versioned = /(^|&)v=[0-9a-f]{6,}(&|$)/.test(query);
    let cache;
    if (SRC) cache = 'no-store';
    else if (versioned) cache = 'public, max-age=31536000, immutable';
    else if (['.html', '.css', '.js', '.json', '.txt'].includes(ext)) cache = 'no-cache';
    else cache = 'public, max-age=86400';
    const wantsGzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const etag = 'W/"' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + (wantsGzip ? '-gz' : '') + '"';
    const headers = Object.assign({ 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache }, SEC);
    if (!SRC) headers.ETag = etag;
    if (!SRC && req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(500, SEC); res.end('erro'); return; }
      if (wantsGzip) {
        const key = file + ':' + st.mtimeMs;
        if (!gz.has(key)) gz.set(key, zlib.gzipSync(buf, { level: 9 }));
        headers['Content-Encoding'] = 'gzip'; headers['Vary'] = 'Accept-Encoding';
        res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : gz.get(key)); return;
      }
      res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : buf);
    });
  });
}

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400); res.end('bad request'); return; }
  if (p.startsWith('/api/')) { api(req, res, p).catch(() => json(res, 500, { ok: false, error: 'server_error' })); return; }
  if (req.method === 'GET' && painelPageGuard(req, res, p)) return;
  // rota bonita sem sessão: /painel/login não é um arquivo (o arquivo é login.html)
  if (p === '/painel/login') p = '/painel/login.html';
  serveStatic(req, res, p);
});

server.on('error', (e) => { console.error('Erro ao iniciar (' + e.code + ') na porta ' + PORT); process.exit(1); });
server.listen(PORT, HOST, () => {
  console.log('Unimotos LP em http://' + (HOST === '0.0.0.0' ? 'localhost' : HOST) + ':' + PORT + (SRC ? '  [modo dev: arquivos-fonte]' : '  [dist/]'));
  console.log('CRM: ' + crmStatus().state);
  console.log('Z-API (disparos): ' + (zapi.configured() ? 'configurada' : 'não configurada'));
  disparo.start();
});
