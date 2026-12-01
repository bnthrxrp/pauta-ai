// Painel da esteira de postagem. Nada e servido sem sessao: pagina, dados, capas e videos passam por aqui.
// Alem do painel, este Worker guarda as contas ligadas (Instagram, YouTube, TikTok) e publica sozinho, na hora marcada, o que foi aprovado.
//
// Segredos (wrangler secret): USUARIO, SENHA_HASH (pbkdf2$iteracoes$sal$hash), CHAVE_SESSAO, TOKEN_API, CHAVE_COFRE (cifra os tokens das contas)
//   e, por rede, as credenciais do app que voce cria em cada rede: IG_APP_ID, IG_APP_SECRET, IG_CONFIG_ID (app da Meta e configuracao do login unificado),
//   IG_WEBHOOK_TOKEN, YT_CLIENT_ID, YT_CLIENT_SECRET, TT_CLIENT_KEY, TT_CLIENT_SECRET.
//   Buffer: uma chave por perfil, BUFFER_<SLUG> (ex.: BUFFER_MEUPERFIL). A conta ligada pelo Buffer tem via: 'buffer' e o id do canal.
// KV: "estado" { <id>: { aprovado, redes, links, erros, etapas, metricas, data, hora, obs } }, "contas" { "<slug>:<rede>": {...} }, "log" [ ... ], "robo".
import { PROVEDOR, BUFFER, chaveBuffer, contaDaRede, tokenValido, cifra } from './redes.js';

const ICONE = `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Crect width='256' height='256' rx='58' fill='%230F1115'/%3E%3Cpath fill='%23F4F0E8' fill-rule='evenodd' d='M121.22,59.78 121.15,49.28 120.08,45.01 118.74,42.53 116.02,39.53 111.08,36.85 106.77,36.20 94.17,36.20 89.95,36.85 86.29,38.58 84.10,40.36 82.20,42.68 80.47,46.34 79.82,50.64 79.88,203.12 80.95,207.39 83.97,211.92 87.51,214.54 91.49,215.94 106.77,216.20 110.91,215.60 116.02,212.87 118.74,209.87 120.08,207.39 121.22,201.76 121.23,152.71 180.93,118.14 184.84,113.98 186.82,108.63 186.98,105.59 186.10,101.39 184.13,97.78 181.08,94.76Z M143.30,102.49 144.93,104.09 145.56,106.22 145.10,108.39 143.66,110.08 111.79,128.46 108.72,128.66 106.24,126.84 105.48,124.32 105.48,88.43 106.01,86.34 107.51,84.70 109.60,83.97 111.87,84.37Z'/%3E%3Cpath fill='%234FD08C' fill-rule='evenodd' d='M112.23,84.56 110.10,83.95 107.93,84.45 106.27,85.92 105.51,88.01 105.51,124.79 106.84,127.57 109.65,128.83 112.23,128.24 143.32,110.30 144.91,108.75 145.56,106.62 145.12,104.45 143.69,102.75Z'/%3E%3C/svg%3E">`;

const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const DIAS30 = 30 * 24 * 3600 * 1000;
// Fuso das datas e horas do calendario, como deslocamento fixo do UTC (var FUSO no wrangler.jsonc, ex.: "-03:00"). Nao segue horario de verao.
let FUSO = '-03:00', DESLOC = -3 * 3600e3;
function acertaFuso(env) {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(env.FUSO || ''); if (!m) return;
  FUSO = env.FUSO; DESLOC = (m[1] === '-' ? -1 : 1) * (+m[2] * 3600e3 + +m[3] * 60e3);
}
const REDES_OK = ['tiktok', 'reels', 'shorts', 'youtube'], MANUAL_OK = ['a_fazer', 'agendado', 'no_ar'];

function igual(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
async function hmac(chave, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(chave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', k, enc.encode(msg))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
async function senhaConfere(senha, guardada) {
  const [alg, it, sal, hash] = String(guardada || '').split('$'); if (alg !== 'pbkdf2' || !hash) return false;
  const k = await crypto.subtle.importKey('raw', enc.encode(senha), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: ub64(sal), iterations: +it }, k, 256);
  return igual(b64(bits), hash);
}
async function sessaoValida(req, env) {
  const m = /(?:^|;\s*)sessao=(\d+)\.([\w-]+)/.exec(req.headers.get('Cookie') || ''); if (!m || !env.CHAVE_SESSAO) return false;
  return +m[1] > Date.now() && igual(m[2], await hmac(env.CHAVE_SESSAO, 'sessao:' + m[1]));
}
const SEGURO = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; media-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', ...SEGURO } });
const html = (s, status = 200, extra = {}) => new Response(s, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', ...SEGURO, ...extra } });
const vai = (para, extra = {}) => new Response(null, { status: 303, headers: { Location: para, ...SEGURO, ...extra } });

function paginaLogin(aviso = '') {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Entrar · Pauta Aí</title>${ICONE}
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#E3E7ED;color:#131A26;font:16px/1.4 system-ui,sans-serif}
form{width:min(340px,calc(100vw - 48px));display:grid;gap:14px}h1{font-size:22px;margin:0 0 6px;font-weight:700}label{display:grid;gap:6px;font-size:14px}
input{font:inherit;padding:12px 14px;border:1.5px solid #9AA5B4;border-radius:8px;background:#fff;color:inherit}input:focus-visible{outline:3px solid #1F5FD1;outline-offset:1px;border-color:#1F5FD1}
button{font:inherit;font-weight:700;padding:13px;border:0;border-radius:8px;background:#131A26;color:#fff;cursor:pointer}button:focus-visible{outline:3px solid #1F5FD1;outline-offset:2px}
p{margin:0;font-size:14px;color:#A32020;min-height:1.4em}</style></head><body>
<form method="post" action="/login"><h1>Entrar</h1><label>Login<input name="usuario" autocomplete="username" autocapitalize="none" required autofocus></label>
<label>Senha<input name="senha" type="password" autocomplete="current-password" required></label><p role="alert">${aviso}</p><button>Entrar</button></form></body></html>`;
}

function paginaEscolha(st, perfil, contas) {
  const e = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Escolher conta · Pauta Aí</title>${ICONE}
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#E3E7ED;color:#131A26;font:16px/1.4 system-ui,sans-serif}
form{width:min(420px,calc(100vw - 48px));display:grid;gap:12px}h1{font-size:22px;margin:0;font-weight:700}p{margin:0 0 6px;color:#56627A}
button{font:inherit;font-weight:700;padding:14px;border:1.5px solid #131A26;border-radius:8px;background:#fff;color:#131A26;cursor:pointer;text-align:left}button:hover,button:focus-visible{background:#131A26;color:#fff}
a{color:#56627A;font-size:14px}</style></head><body>
<form method="post" action="/oauth/instagram/escolher"><h1>Qual conta do Instagram é do ${e(perfil)}?</h1><p>A autorização trouxe mais de uma conta e nenhuma tem o nome do perfil.</p>
<input type="hidden" name="st" value="${e(st)}">${contas.map(c => `<button name="id" value="${e(c.id)}">${e(c.nome)}</button>`).join('')}<a href="/#contas">Cancelar</a></form></body></html>`;
}

async function asset(env, req, caminho, cache, extra = {}) {
  const u = new URL(req.url); u.pathname = caminho; u.search = '';
  const r = await env.ASSETS.fetch(new Request(u, { method: 'GET', headers: req.headers }));
  if (r.status === 404) {
    // video grande fica guardado em partes (o arquivo do painel tem teto de 25 MiB): junta aqui, com suporte a resposta parcial
    const mm = /^\/m\/([\w-]+)\.mp4$/.exec(caminho), post = mm && (await dados(env)).posts.find(q => q.id === mm[1]);
    if (post && post.partes) return juntado(env, req, post, cache, extra);
    return json({ erro: 'não existe' }, 404);
  }
  const h = new Headers(r.headers); h.set('Cache-Control', cache); for (const [k, v] of Object.entries({ ...SEGURO, ...extra })) h.set(k, v);
  // video no iPhone so toca com resposta parcial: se o pedido trouxe Range e a resposta veio inteira, corta aqui
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('Range') || '');
  if (m && r.status === 200 && (m[1] || m[2])) {
    const buf = await r.arrayBuffer(), total = buf.byteLength;
    let ini = m[1] ? +m[1] : Math.max(0, total - +m[2]), fim = m[1] && m[2] ? Math.min(+m[2], total - 1) : total - 1;
    if (ini >= total || ini > fim) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
    h.set('Content-Range', `bytes ${ini}-${fim}/${total}`); h.set('Content-Length', String(fim - ini + 1)); h.set('Accept-Ranges', 'bytes');
    return new Response(buf.slice(ini, fim + 1), { status: 206, headers: h });
  }
  h.set('Accept-Ranges', 'bytes'); return new Response(r.body, { status: r.status, headers: h });
}
async function juntado(env, req, post, cache, extra) {
  const tam = post.partes, total = tam.reduce((x, y) => x + y, 0), m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('Range') || '');
  let ini = 0, fim = total - 1, st = 200;
  if (m && (m[1] || m[2])) { ini = m[1] ? +m[1] : Math.max(0, total - +m[2]); fim = m[1] && m[2] ? Math.min(+m[2], total - 1) : total - 1; st = 206; }
  if (ini >= total || ini > fim) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  const h = new Headers({ 'Content-Type': 'video/mp4', 'Cache-Control': cache, 'Accept-Ranges': 'bytes', ...SEGURO, ...extra }); if (st === 206) h.set('Content-Range', `bytes ${ini}-${fim}/${total}`);
  const { readable, writable } = new FixedLengthStream(fim - ini + 1);
  (async () => {
    const w = writable.getWriter();
    try {
      let pos = 0;
      for (let i = 0; i < tam.length; i++) {
        const a = pos, b = pos + tam[i] - 1; pos += tam[i];
        if (b < ini || a > fim) continue;
        const r = await env.ASSETS.fetch(new Request(`https://painel/m/${post.id}.parte${i}`)); if (!r.ok) throw new Error('parte ausente');
        await w.write(new Uint8Array(await r.arrayBuffer()).subarray(Math.max(ini, a) - a, Math.min(fim, b) - a + 1));
      }
      await w.close();
    } catch (e) { try { await w.abort(e); } catch (_) {} }
  })();
  return new Response(readable, { status: st, headers: h });
}
async function dados(env) { const r = await env.ASSETS.fetch(new Request('https://painel/dados.json')); return r.ok ? r.json() : { perfis: [], posts: [], estoque: {} }; }
const ler = async (env, chave, vazio) => (await env.KV.get(chave, 'json')) || vazio;
async function anota(env, item) { const L = await ler(env, 'log', []); L.unshift({ quando: new Date().toISOString(), ...item }); await env.KV.put('log', JSON.stringify(L.slice(0, 150))); }
const contaPublica = (chave, c) => ({ chave, slug: c.slug, rede: c.rede, nome: c.nome, conectado_em: c.conectado_em, auto: c.auto !== false, modo: c.modo || null, ia: !!c.ia, expira: c.expira || null, erro: c.erro || null, via: c.via || null });
const appsProntos = env => Object.fromEntries(Object.entries(PROVEDOR).map(([k, p]) => [k, p.pronto(env)]));
// O video sai por SITE_VIDEO (o endereco workers.dev deste Worker): um dominio proprio atras do Cloudflare pode barrar o robo do Buffer antes de chegar aqui.
// Por esse endereco so sai o video com assinatura e prazo.
async function urlPublica(env, origem, id, ate = 0) { const exp = Math.max(Date.now() + 6 * 3600 * 1000, ate + 48 * 3600 * 1000);   // post agendado no Buffer: o endereco vale ate dois dias depois da hora marcada, porque o Buffer busca o video quando o post sai
  return `${env.SITE_VIDEO || origem}/pub/${exp}.${await hmac(env.CHAVE_SESSAO, `pub:${exp}:${id}`)}/${id}.mp4`; }

// ---------- o que o painel pode mudar em um post ----------
function validaMudanca(m, post) {
  const out = {};
  if (typeof m.aprovado === 'boolean') out.aprovado = m.aprovado;
  if (m.redes && typeof m.redes === 'object') { out.redes = {}; for (const [k, v] of Object.entries(m.redes)) if (REDES_OK.includes(k) && post.redes.includes(k) && MANUAL_OK.includes(v)) out.redes[k] = v; }
  if (m.links && typeof m.links === 'object') { out.links = {}; for (const [k, v] of Object.entries(m.links)) if (REDES_OK.includes(k) && typeof v === 'string' && v.length <= 300 && (v === '' || /^https:\/\/[^\s]+$/.test(v))) out.links[k] = v; }
  if (m.metricas && typeof m.metricas === 'object') {
    out.metricas = {};
    for (const [k, v] of Object.entries(m.metricas)) if (REDES_OK.includes(k) && v && typeof v === 'object') out.metricas[k] = Object.fromEntries(['views', 'curtidas', 'comentarios', 'compartilhamentos'].filter(c => Number.isFinite(+v[c]) && +v[c] >= 0 && v[c] !== '' && v[c] != null).map(c => [c, Math.round(+v[c])]).concat([['em', new Date().toISOString()]]));
  }
  if (typeof m.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.data)) out.data = m.data;
  if (typeof m.hora === 'string' && /^\d{2}:\d{2}$/.test(m.hora)) out.hora = m.hora;
  if (typeof m.obs === 'string') out.obs = m.obs.slice(0, 1000);
  return out;
}
function aplica(atual, mud) {
  const n = { ...atual, ...mud, redes: { ...(atual.redes || {}), ...(mud.redes || {}) }, links: { ...(atual.links || {}), ...(mud.links || {}) }, metricas: { ...(atual.metricas || {}), ...(mud.metricas || {}) }, atualizado: new Date().toISOString() };
  for (const k of Object.keys(mud.redes || {})) { if (n.erros) delete n.erros[k]; if (n.etapas) delete n.etapas[k]; }   // marcar a mao limpa erro e etapa do robo
  const volta = k => { n.redes[k] = 'a_fazer'; if (n.erros) delete n.erros[k]; if (n.etapas) delete n.etapas[k]; };
  if (mud.data || mud.hora) Object.keys(n.redes).forEach(k => n.redes[k] === 'erro' && volta(k));      // mudou o dia ou a hora: o que deu erro volta para a fila
  if (mud.aprovado === false) Object.keys(n.redes).forEach(k => (['erro', 'rascunho'].includes(n.redes[k]) || (n.redes[k] === 'agendado' && ((atual.etapas || {})[k] || {}).post)) && volta(k));   // tirar a aprovacao desfaz erro, rascunho e o que o robo agendou no Buffer (o pedido apaga la)
  if (!n.aprovado && Object.values(n.redes).some(v => v === 'enviando')) return { erro: 'O robô está enviando este vídeo agora. Espere terminar para tirar a aprovação.' };
  if (!n.aprovado && Object.values(n.redes).some(v => v !== 'a_fazer')) return { erro: mud.aprovado === false ? 'Este vídeo já foi agendado ou está no ar em alguma rede. Volte essas redes para "a fazer" antes de tirar a aprovação.' : 'Aprove o vídeo antes de marcar como agendado ou no ar.' };
  return { novo: n };
}

// ---------- o robo: publica na hora marcada o que esta aprovado e tem conta ligada ----------
const horaDoPost = (p, e) => Date.parse(`${e.data || p.data}T${e.hora || p.hora}:00${FUSO}`);
async function publica(env, origem, post, rede, E, C) {
  /* um passo da publicacao de um post em uma rede. Grava "enviando" antes de falar com a rede, para nunca postar duas vezes */
  const e = E[post.id] = E[post.id] || {}, chave = `${post.slug}:${contaDaRede(rede)}`, conta = C[chave], pelo = !!conta && conta.via === 'buffer', prov = pelo ? BUFFER : PROVEDOR[contaDaRede(rede)];
  e.redes = e.redes || {}; e.etapas = e.etapas || {}; e.erros = e.erros || {}; e.links = e.links || {};
  try {
    if (!conta) throw new Error('Nenhuma conta ligada para este perfil nesta rede.');
    if (pelo && post.longo) throw new Error('O Buffer só publica Shorts no YouTube. O vídeo longo sai direto pelo canal: ligue o canal na aba Contas.');
    let tok;
    try { tok = pelo ? chaveBuffer(env, post.slug) : await tokenValido(env, conta, async () => env.KV.put('contas', JSON.stringify(C))); }
    catch (x) {
      const et = e.etapas[rede];                             // ja estava agendado no proprio YouTube: ele publica sozinho, mesmo sem o painel conseguir conferir
      if (!et || !et.video) throw x;
      e.redes[rede] = 'no_ar'; e.links[rede] = prov.link(post, et.video); delete e.etapas[rede]; e.atualizado = new Date().toISOString();
      await anota(env, { id: post.id, rede, tipo: 'publicado', msg: 'Estava agendado no YouTube para esta hora. Não deu para confirmar porque o acesso ao canal venceu: ligue o canal de novo na aba Contas.', link: e.links[rede] }); return;
    }
    if (!tok) throw new Error(`Falta a chave do Buffer deste perfil no servidor. No computador, na pasta do projeto, rode: python3 painel.py buffer ${post.slug}`);
    if (e.redes[rede] !== 'enviando') { e.redes[rede] = 'enviando'; delete e.erros[rede]; delete e.etapas[rede]; await env.KV.put('estado', JSON.stringify(E)); }
    let r, voltas = 0;
    do {
      if (voltas) await new Promise(ok => setTimeout(ok, 6000));
      r = await prov.passo({ env, post, conta, tok, etapa: e.etapas[rede], rede, urlVideo: () => urlPublica(env, origem, post.id) });
      if (r.etapa) { const nova = !e.etapas[rede]; e.etapas[rede] = r.etapa; if (nova) await env.KV.put('estado', JSON.stringify(E)); }   // grava ja: se o servidor tropecar agora, o robo continua daqui e nao posta duas vezes
    } while (r.estado === 'enviando' && ++voltas < 4);
    e.redes[rede] = r.estado;
    if (r.estado === 'no_ar' && pelo && e.etapas[rede] && e.etapas[rede].post) { e.buffer = e.buffer || {}; e.buffer[rede] = e.etapas[rede].post; }   // para achar os numeros deste post no Buffer
    if (r.estado !== 'enviando') { delete e.etapas[rede]; if (r.link) e.links[rede] = r.link; await anota(env, { id: post.id, rede, tipo: r.estado === 'rascunho' ? 'rascunho' : 'publicado', msg: r.nota || (r.estado === 'rascunho' ? 'Enviado como rascunho. Falta publicar pelo app.' : 'No ar.'), link: r.link || '' }); }
    delete conta.erro;
  } catch (x) {
    const cru = String(x.message || x), ilegivel = /atob|decrypt|OperationError|cofre|base64/i.test(cru) || x.name === 'OperationError';
    e.redes[rede] = 'erro'; e.erros[rede] = ilegivel ? 'Não deu para ler o acesso desta conta. Ligue a conta de novo na aba Contas.' : cru.slice(0, 400); delete e.etapas[rede];
    if (conta && ilegivel) conta.erro = e.erros[rede];
    if (conta && /token|autoriza|permiss|scope|login/i.test(e.erros[rede])) conta.erro = e.erros[rede];
    await anota(env, { id: post.id, rede, tipo: 'erro', msg: e.erros[rede] });
  }
  e.atualizado = new Date().toISOString();
}
const ANTES = env => (+env.BUFFER_ANTECEDENCIA_MIN || 10) * 60000;   // falta mais que isso para a hora: agenda no Buffer. Menos: espera a hora e manda sair na hora
async function agenda(env, origem, post, rede, E, C) {
  /* deixa o post agendado no Buffer para a hora marcada. Grava logo depois de o Buffer aceitar, para nunca agendar duas vezes */
  const e = E[post.id], conta = C[`${post.slug}:${contaDaRede(rede)}`], quando = horaDoPost(post, e);
  e.redes = e.redes || {}; e.etapas = e.etapas || {}; e.erros = e.erros || {};
  try {
    const tok = chaveBuffer(env, post.slug); if (!tok) throw new Error(`Falta a chave do Buffer deste perfil no servidor. No computador, na pasta do projeto, rode: python3 painel.py buffer ${post.slug}`);
    const r = await BUFFER.agenda({ env, post, conta, tok, quando, urlVideo: () => urlPublica(env, origem, post.id, quando) });
    if (r.limite) { conta.espera = Date.now() + 30 * 60000; await anota(env, { id: post.id, rede, tipo: 'conta', msg: `O Buffer está no limite de posts agendados em ${conta.nome}. O robô tenta de novo em 30 minutos.` }); return false; }
    e.redes[rede] = 'agendado'; e.etapas[rede] = { post: r.post, quando }; delete e.erros[rede]; delete conta.erro; delete conta.espera; e.atualizado = new Date().toISOString();
    await env.KV.put('estado', JSON.stringify(E)); return true;
  } catch (x) {
    if (x.limite) { conta.espera = Date.now() + 15 * 60000; return false; }   // o Buffer segurou os pedidos: nao e erro do post, o robo tenta de novo em 15 minutos
    e.redes[rede] = 'erro'; e.erros[rede] = String(x.message || x).slice(0, 400); if (/autorizou|chave/i.test(e.erros[rede])) conta.erro = e.erros[rede];
    e.atualizado = new Date().toISOString(); await anota(env, { id: post.id, rede, tipo: 'erro', msg: e.erros[rede] }); return false;
  }
}
// ---------- numeros: o que o Buffer puxou de cada rede vai para metricas[rede] de cada post, e a soma do dia vai para o historico ----------
const M_BUFFER = { views: 'views', reactions: 'curtidas', comments: 'comentarios', shares: 'compartilhamentos', saves: 'salvos', reach: 'alcance', follows: 'seguidores', averageTimeWatched: 'tempo_medio', totalTimeWatched: 'tempo_total', engagementRate: 'taxa' };
const COM_CASAS = ['tempo_medio', 'tempo_total', 'taxa'];
// o mesmo video do YouTube aparece ora como watch?v=, ora como /shorts/: compara pelo codigo do video
const idYT = u => (/(?:[?&]v=|\/shorts\/|youtu\.be\/)([\w-]{11})/.exec(String(u || '')) || [])[1];
const mesmoLink = (a, b) => !!a && !!b && (a === b || (!!idYT(a) && idYT(a) === idYT(b)));
async function coleta(env) {
  const [d, E, H] = await Promise.all([dados(env), ler(env, 'estado', {}), ler(env, 'historico', {})]), meta = { coletado: new Date().toISOString(), perfis: {} }; let total = 0;
  for (const pf of d.perfis) {
    const chave = chaveBuffer(env, pf.slug); if (!chave) continue;
    try {
      const N = await BUFFER.metricas(env, chave), posts = d.posts.filter(q => q.slug === pf.slug); let achados = 0, sem = 0;
      for (const no of N) {
        let rede = null; const post = posts.find(q => { const e = E[q.id] || {}, r = q.redes.find(x => contaDaRede(x) === no.channelService); if (r && (((e.buffer || {})[r] === no.id) || (no.externalLink && mesmoLink((e.links || {})[r], no.externalLink)))) { rede = r; return true; } return false; });
        if (!post) continue;
        const e = E[post.id]; e.buffer = e.buffer || {}; e.buffer[rede] = no.id;
        if (!no.metrics) { sem++; continue; }                // o Buffer ainda nao buscou os numeros deste post
        const m = { em: no.metricsUpdatedAt || meta.coletado, fonte: 'buffer' };
        for (const x of no.metrics) { const k = M_BUFFER[x.type]; if (k) m[k] = COM_CASAS.includes(k) ? Math.round(x.value * 100) / 100 : Math.round(x.value); }
        e.metricas = { ...(e.metricas || {}), [rede]: m }; achados++; total++;
      }
      meta.perfis[pf.slug] = { posts: achados, esperando: sem };
    } catch (x) { meta.perfis[pf.slug] = { erro: String(x.message || x).slice(0, 200) }; }
  }
  // historico: a soma de cada perfil em cada rede, uma foto por dia (dia no FUSO do painel). Guarda 180 dias
  const hoje = new Date(Date.now() + DESLOC).toISOString().slice(0, 10), foto = {};
  for (const q of d.posts) for (const [r, m] of Object.entries((E[q.id] || {}).metricas || {})) {
    const t = ((foto[q.slug] = foto[q.slug] || {})[r] = foto[q.slug][r] || { views: 0, inter: 0, posts: 0 });
    t.views += +m.views || 0; t.inter += (+m.curtidas || 0) + (+m.comentarios || 0) + (+m.compartilhamentos || 0) + (+m.salvos || 0); t.posts++;
  }
  H[hoje] = foto; for (const k of Object.keys(H).sort().slice(0, -180)) delete H[k];
  await Promise.all([env.KV.put('estado', JSON.stringify(E)), env.KV.put('historico', JSON.stringify(H)), env.KV.put('metricas', JSON.stringify(meta))]);
  return { ...meta, posts_com_numeros: total };
}

/* ciclo dos perfis (regra de 12/11/2026): todo perfil passa por uma prova de 14 dias e recebe um veredito no domingo do julgamento.
   No KV fica so o que e decisao de gente: o veredito de cada perfil e a regua de corte. As datas saem dos posts, na tela.
   flop: mediana abaixo de `flop` views, nenhum video acima de `pico` e sem crescer. vingou: mediana de `vingou` ou mais, ou `estouros` videos acima de `estouro`. */
const REGUA = { flop: 300, pico: 2000, vingou: 1000, estouro: 10000, estouros: 2, prova: 14, congela: 30, teto: 7 };
const VEREDITO = { vingou: 'vingou', morno: 'morno (mais 14 dias de prova)', flop: 'flop (congelado)' };
const cicloPublico = K => { const { _regua, ...ciclo } = K || {}; return { ciclo, regua: { ...REGUA, ...(_regua || {}) } }; };

async function leitura(env, p) {
  if (p === '/api/estado') return json(await ler(env, 'estado', {}));
    const [d, e, C, L, robo, coletaMeta, historico, K] = await Promise.all([dados(env), ler(env, 'estado', {}), ler(env, 'contas', {}), ler(env, 'log', []), ler(env, 'robo', null), ler(env, 'metricas', null), ler(env, 'historico', {}), ler(env, 'ciclo', {})]);
    return json({ ...d, estado: e, contas: Object.entries(C).map(([k, c]) => contaPublica(k, c)), apps: appsProntos(env), buffer: Object.fromEntries(d.perfis.map(pf => [pf.slug, !!chaveBuffer(env, pf.slug)])), log: L.slice(0, 60), robo, coleta: coletaMeta, historico, ...cicloPublico(K), fuso: FUSO, agora: new Date().toISOString() });
}

/* Fila: tudo o que grava o estado dos posts e das contas (a rodada do robo e os pedidos do painel que mudam algo) passa por um objeto
   unico no mundo, que executa um de cada vez. Antes disso, o relogio de 5 minutos e um pedido a mao rodavam juntos em servidores
   diferentes, um gravava por cima do outro e o Buffer ficou com post em dobro . Uma trava no KV nao resolve: o KV demora
   a espalhar o que foi gravado. */
export class Fila {
  constructor(state, env) { this.env = env; this.vez = Promise.resolve(); }
  async fetch(req) {
    acertaFuso(this.env);
    const { tipo, origem, p, corpo } = await req.json();
    if (tipo === 'ler') return leitura(this.env, p);       // leitura nao entra na fila: nao espera um envio longo terminar
    const faz = async () => tipo === 'robo' ? json(await rodada(this.env, origem)) : tipo === 'metricas' ? json(await coleta(this.env)) : (await pedidoPost(this.env, origem, p, corpo)) || json({ erro: 'não existe' }, 404);
    const r = this.vez.then(faz, faz); this.vez = r.catch(() => {});
    try { return await r; } catch (x) { return json({ erro: 'O servidor tropeçou: ' + String(x.message || x).slice(0, 200) }, 500); }
  }
}
const naFila = (env, o) => env.FILA.get(env.FILA.idFromName('unica')).fetch('https://fila/', { method: 'POST', body: JSON.stringify(o) });
async function agendaYT(env, post, rede, E, C) {
  /* canal ligado direto: sobe o video ja, privado e com hora marcada, para o proprio YouTube publicar. Marca "subindo" antes, para um tropeco no meio nao fazer subir duas vezes */
  const e = E[post.id], conta = C[`${post.slug}:youtube`], quando = horaDoPost(post, e);
  e.redes = e.redes || {}; e.etapas = e.etapas || {}; e.erros = e.erros || {};
  try {
    const tok = await tokenValido(env, conta, async () => env.KV.put('contas', JSON.stringify(C)));
    e.etapas[rede] = { subindo: Date.now() }; await env.KV.put('estado', JSON.stringify(E));
    const r = await PROVEDOR.youtube.agenda({ env, post, conta, tok, quando });
    e.redes[rede] = 'agendado'; e.etapas[rede] = { video: r.video, quando, publishAt: r.publishAt, privacidade: r.privacidade, miniatura: r.miniatura }; e.links = { ...(e.links || {}), [rede]: PROVEDOR.youtube.link(post, r.video) }; delete e.erros[rede]; delete conta.erro; e.atualizado = new Date().toISOString();
    await env.KV.put('estado', JSON.stringify(E));
    await anota(env, { id: post.id, rede, tipo: 'conta', msg: `Agendado no YouTube${r.publishAt ? '' : ' (o YouTube não confirmou a hora: confira no YouTube Studio)'}.${r.nota}`, link: e.links[rede] });
    return true;
  } catch (x) {
    e.redes[rede] = 'erro'; e.erros[rede] = String(x.message || x).slice(0, 400); delete e.etapas[rede]; if (/token|autoriza|permiss|scope|login/i.test(e.erros[rede])) conta.erro = e.erros[rede];
    e.atualizado = new Date().toISOString(); await anota(env, { id: post.id, rede, tipo: 'erro', msg: e.erros[rede] }); return false;
  }
}
async function roda(env, origem) { return (await naFila(env, { tipo: 'robo', origem })).json(); }
async function rodada(env, origem) {
  const [d, E, C] = await Promise.all([dados(env), ler(env, 'estado', {}), ler(env, 'contas', {})]), agora = Date.now(); let novos = 0, marcados = 0, subidos = 0, feitos = 0, mudou = false;
  const fila = d.posts.filter(p => E[p.id] && E[p.id].aprovado).sort((a, b) => horaDoPost(a, E[a.id]) - horaDoPost(b, E[b.id]));   // em ordem de hora: o que sai antes e tratado antes
  const noBuffer = {};                                      // quantos posts de cada conta o robo ja deixou agendados no Buffer (o plano gratis guarda 10 por canal)
  for (const p of d.posts) for (const [r, st] of Object.entries((E[p.id] || {}).redes || {})) if (st === 'agendado' && ((E[p.id].etapas || {})[r] || {}).post) { const k = `${p.slug}:${contaDaRede(r)}`; noBuffer[k] = (noBuffer[k] || 0) + 1; }
  // YouTube: o que esta agendado la pode ter a hora mudada pelo YouTube Studio (o painel so consegue enviar, nao mudar la). O painel acompanha
  // a hora do YouTube, com uma consulta por canal a cada rodada, e tenta de novo a miniatura que o YouTube recusou
  const noYT = {};
  for (const p of d.posts) for (const [r, et] of Object.entries((E[p.id] || {}).etapas || {})) if (et && et.video && (E[p.id].redes || {})[r] === 'agendado') (noYT[p.slug] = noYT[p.slug] || []).push({ p, r, et });
  for (const [slug, L] of Object.entries(noYT)) {
    const conta = C[`${slug}:youtube`]; if (!conta || conta.via) continue;
    try {
      const tok = await tokenValido(env, conta, async () => env.KV.put('contas', JSON.stringify(C))), S = await PROVEDOR.youtube.situacao(tok, L.map(x => x.et.video));
      for (const { p, r, et } of L) {
        const s = S[et.video], e = E[p.id]; if (!s || !s.publishAt) continue;
        if (Math.abs(Date.parse(s.publishAt) - horaDoPost(p, e)) > 60000) {
          const t = new Date(Date.parse(s.publishAt) + DESLOC).toISOString(); e.data = t.slice(0, 10); e.hora = t.slice(11, 16); et.quando = Date.parse(s.publishAt); et.publishAt = s.publishAt; e.atualizado = new Date().toISOString(); mudou = true;
          await anota(env, { id: p.id, rede: r, tipo: 'conta', msg: `A hora deste vídeo mudou no YouTube para ${e.data.slice(8, 10)}/${e.data.slice(5, 7)} às ${e.hora}. O painel acompanhou.` });
        }
      }
      const semMini = L.filter(x => x.p.longo && x.et.miniatura !== true);
      if (semMini.length && agora - (conta.miniTentou || 0) > 30 * 60000) {       // uma tentativa a cada meia hora; se a primeira passar, poe as outras
        conta.miniTentou = agora; mudou = true;
        try { for (const x of semMini) { await PROVEDOR.youtube.miniatura(env, x.p, tok, x.et.video); x.et.miniatura = true; } await anota(env, { tipo: 'conta', rede: 'youtube', msg: `Miniaturas colocadas no YouTube em ${semMini.length} ${semMini.length === 1 ? 'vídeo' : 'vídeos'} de ${slug}.` }); } catch (_) { /* o canal ainda nao aceita miniatura propria */ }
      }
    } catch (_) { /* sem acesso ao canal agora: tenta na proxima rodada */ }
  }
  for (const post of fila) {
    const e = E[post.id];
    for (const rede of post.redes) {
      const st = (e.redes || {})[rede] || 'a_fazer', chave = `${post.slug}:${contaDaRede(rede)}`, conta = C[chave], quando = horaDoPost(post, e), et = (e.etapas || {})[rede];
      if (!conta || conta.auto === false) continue;
      if (st === 'enviando') { await publica(env, origem, post, rede, E, C); mudou = true; continue; }
      if (st === 'agendado' && et && ((et.post && conta.via === 'buffer') || (et.video && !conta.via && conta.rede === 'youtube'))) {   // agendado pelo robo no Buffer ou no proprio YouTube: passada a hora, pergunta se saiu
        if (agora < quando + 60000) continue;
        e.redes[rede] = 'enviando'; et.desde = quando; await publica(env, origem, post, rede, E, C); mudou = true; continue;
      }
      if (st !== 'a_fazer') continue;
      if (et && et.subindo) {                                // um envio ao YouTube ficou pelo meio
        if (agora - et.subindo < 30 * 60000) continue;
        e.redes = { ...(e.redes || {}), [rede]: 'erro' }; e.erros = { ...(e.erros || {}), [rede]: 'O envio ao YouTube foi interrompido. Confira no YouTube Studio se o vídeo chegou antes de tentar de novo, para não subir duas vezes.' }; delete e.etapas[rede]; mudou = true; continue;
      }
      if (!conta.via && conta.rede === 'youtube' && quando - agora > ANTES(env)) {   // canal ligado direto: sobe ja para o YouTube, agendado, para aparecer no YouTube Studio
        if (subidos >= 2 || (conta.espera && conta.espera > agora)) continue;       // dois envios por rodada: o arquivo e grande
        subidos++; mudou = true; if (await agendaYT(env, post, rede, E, C)) feitos++;
        continue;
      }
      if (conta.via === 'buffer' && !post.longo && quando - agora > ANTES(env)) {   // conta do Buffer: agenda la desde ja, para aparecer no calendario do Buffer
        if (marcados >= 9 || (noBuffer[chave] || 0) >= 10 || (conta.espera && conta.espera > agora)) continue;
        marcados++; mudou = true;
        if (await agenda(env, origem, post, rede, E, C)) { noBuffer[chave] = (noBuffer[chave] || 0) + 1; feitos++; }
        continue;
      }
      if (agora < quando) continue;
      if (agora - quando > 6 * 3600 * 1000) { e.redes = { ...(e.redes || {}), [rede]: 'erro' }; e.erros = { ...(e.erros || {}), [rede]: 'Passou mais de 6 horas da hora marcada. Publique agora ou escolha outro dia.' }; mudou = true; continue; }
      if (novos >= 2) continue;                              // no maximo dois envios novos por rodada
      novos++; await publica(env, origem, post, rede, E, C); mudou = true;
    }
  }
  if (feitos) await anota(env, { tipo: 'conta', rede: 'buffer', msg: `${feitos} ${feitos === 1 ? 'post agendado' : 'posts agendados'} nas redes.` });
  for (const c of Object.values(C)) {                       // acesso do Instagram vale 60 dias: renova na ultima semana, mesmo sem post saindo
    if (c.rede !== 'instagram' || !c.expira || Date.parse(c.expira) - agora > PROVEDOR.instagram.margem) continue;
    try { await tokenValido(env, c, async () => {}); delete c.erro; } catch (x) { c.erro = 'O acesso ao Instagram não renovou. Ligue a conta de novo.'; }
    mudou = true;
  }
  if (mudou) await Promise.all([env.KV.put('estado', JSON.stringify(E)), env.KV.put('contas', JSON.stringify(C))]);
  await env.KV.put('robo', JSON.stringify({ rodou: new Date().toISOString(), enviou: novos, agendou: feitos }));
  return { enviou: novos, agendou: feitos };
}

/* as rotas que mudam algo. Devolve a resposta, ou null quando o caminho nao e nenhuma delas */
async function pedidoPost(env, origem, p, corpo) {
    if (p.startsWith('/api/post/') || p === '/api/aprovar') {
      const [d, E] = await Promise.all([dados(env), ler(env, 'estado', {})]), porId = Object.fromEntries(d.posts.map(x => [x.id, x]));
      const mudancas = p === '/api/aprovar' ? (Array.isArray(corpo.ids) ? corpo.ids : []).map(id => [id, { aprovado: corpo.aprovado !== false }]) : [[decodeURIComponent(p.slice('/api/post/'.length)), corpo]];
      const feitos = {};
      for (const [id, m] of mudancas) {
        const post = porId[id]; if (!post) return json({ erro: 'Vídeo não encontrado: ' + id }, 404);
        const antes = E[id] || {}, etAntes = { ...(antes.etapas || {}) }, redesAntes = { ...(antes.redes || {}) }, horaAntes = horaDoPost(post, antes);
        const r = aplica(antes, validaMudanca(m, post)); if (r.erro) return json({ erro: r.erro }, 409);
        const n = r.novo, mexeuHora = horaDoPost(post, n) !== horaAntes;
        for (const [rede, et] of Object.entries(etAntes)) {
          if (et && et.video && redesAntes[rede] === 'agendado') {                             // agendado no proprio YouTube: o painel so consegue enviar, nao mudar nem apagar la
            const agoraR = (n.redes || {})[rede], fica = agoraR === 'agendado';
            if ((fica && !mexeuHora) || agoraR === 'no_ar') continue;
            let existe = true;
            try { const C = await ler(env, 'contas', {}), conta = C[`${post.slug}:youtube`]; existe = await PROVEDOR.youtube.existe(await tokenValido(env, conta, async () => env.KV.put('contas', JSON.stringify(C))), et.video); } catch (_) { /* sem como conferir: trata como existente */ }
            if (existe) { if (E[id]) E[id].etapas = etAntes; return json({ erro: fica ? 'Este vídeo já está agendado no YouTube. Para mudar o dia ou a hora, mude no YouTube Studio.' : 'Este vídeo está agendado no YouTube. Apague o vídeo no YouTube Studio antes de tirar daqui, senão ele sai do mesmo jeito.' }, 409); }
            if (fica) n.redes[rede] = 'a_fazer'; if (n.etapas) delete n.etapas[rede]; if (n.links) delete n.links[rede];
            continue;
          }
          if (!et || !et.post || redesAntes[rede] !== 'agendado') continue;                     // so o que o robo agendou no Buffer
          const saiu = (n.redes || {})[rede] !== 'agendado'; if (!saiu && !mexeuHora) continue;
          try { await BUFFER.apaga({ env, tok: chaveBuffer(env, post.slug), id: et.post }); }
          catch (x) { if (E[id]) E[id].etapas = etAntes; await env.KV.put('estado', JSON.stringify(E)); return json({ erro: 'Não deu para tirar o agendamento do Buffer. ' + String(x.message || x).slice(0, 200) }, 502); }
          if (!saiu) n.redes[rede] = 'a_fazer';                                              // mudou o dia ou a hora: volta para a fila e o robo agenda de novo no Buffer
          if (n.etapas) delete n.etapas[rede];
        }
        E[id] = n; feitos[id] = n;
      }
      await env.KV.put('estado', JSON.stringify(E)); return json({ estado: feitos });
    }
    if (p === '/api/conta') {
      const C = await ler(env, 'contas', {}), c = C[corpo.chave]; if (!c) return json({ erro: 'Conta não encontrada.' }, 404);
      if (corpo.desligar === true && c.via === 'buffer') {
        const [d, E] = await Promise.all([dados(env), ler(env, 'estado', {})]), n = d.posts.filter(q => q.slug === c.slug && q.redes.some(r => contaDaRede(r) === c.rede && ((E[q.id] || {}).redes || {})[r] === 'agendado' && (((E[q.id] || {}).etapas || {})[r] || {}).post)).length;
        if (n) return json({ erro: `Há ${n} ${n === 1 ? 'post agendado' : 'posts agendados'} no Buffer por esta conta. Tire a aprovação deles (ou volte a rede para "a fazer") antes de desligar.` }, 409);
      }
      if (corpo.desligar === true) { if (c.anterior) C[corpo.chave] = c.anterior; else delete C[corpo.chave]; await anota(env, { tipo: 'conta', rede: c.rede, msg: `Conta ${c.nome} desligada de ${c.slug}.${c.anterior ? ` Voltou a valer a conta direta ${c.anterior.nome}.` : ''}` }); }
      else { if (typeof corpo.auto === 'boolean') c.auto = corpo.auto; if (typeof corpo.ia === 'boolean') c.ia = corpo.ia; if (c.rede === 'tiktok' && ['rascunho', 'direto'].includes(corpo.modo)) c.modo = corpo.modo; }
      await env.KV.put('contas', JSON.stringify(C)); return json({ contas: Object.entries(C).map(([k, x]) => contaPublica(k, x)) });
    }
    if (p === '/api/ciclo') {                             // o veredito de um perfil ({slug, veredito}; veredito null tira) e a regua de corte ({regua})
      const [d, K] = await Promise.all([dados(env), ler(env, 'ciclo', {})]);
      if (corpo.regua && typeof corpo.regua === 'object') {
        const r = { ...(K._regua || {}) }; for (const k of Object.keys(REGUA)) { const v = +corpo.regua[k]; if (Number.isFinite(v) && v > 0) r[k] = Math.round(v); }
        K._regua = r; await anota(env, { tipo: 'perfil', msg: 'A régua de corte dos perfis foi ajustada.' });
      }
      if (corpo.slug != null) {
        const pf = d.perfis.find(x => x.slug === corpo.slug), v = corpo.veredito; if (!pf) return json({ erro: 'Perfil não encontrado.' }, 404);
        if (v == null) { if (K[pf.slug]) { delete K[pf.slug]; await anota(env, { tipo: 'perfil', msg: `${pf.nome}: veredito retirado. O perfil voltou para a prova.` }); } }
        else if (VEREDITO[v]) { K[pf.slug] = { veredito: v, em: typeof corpo.em === 'string' && !Number.isNaN(Date.parse(corpo.em)) ? new Date(corpo.em).toISOString() : new Date().toISOString() }; await anota(env, { tipo: 'perfil', msg: `${pf.nome}: veredito ${VEREDITO[v]}.` }); }
        else return json({ erro: 'Veredito desconhecido.' }, 400);
      }
      await env.KV.put('ciclo', JSON.stringify(K)); return json(cicloPublico(K));
    }
    if (p === '/api/metricas') { const r = await coleta(env); return json({ ...r, estado: await ler(env, 'estado', {}), historico: await ler(env, 'historico', {}) }); }   // buscar os numeros agora
    if (p === '/api/robo') { const r = await rodada(env, origem); return json({ ...r, estado: await ler(env, 'estado', {}) }); }   // roda o robo agora, sem esperar a conferida de hora em hora
    if (p === '/api/buffer') {                            // busca os canais da conta do Buffer do perfil e liga cada um como conta do painel
      const d = await dados(env), pf = d.perfis.find(x => x.slug === corpo.slug); if (!pf) return json({ erro: 'Perfil não encontrado.' }, 404);
      const chave = chaveBuffer(env, pf.slug); if (!chave) return json({ erro: `Falta a chave do Buffer do ${pf.nome} no servidor. No computador, na pasta do projeto, rode: python3 painel.py buffer ${pf.slug}`, sem_chave: true }, 409);
      if (corpo.teste === true) {                         // ensaio: manda um video do perfil como rascunho para cada canal ligado e apaga em seguida. Nada e publicado
        const C = await ler(env, 'contas', {}), post = d.posts.find(q => q.slug === pf.slug && !q.longo && q.video), out = [];
        if (!post) return json({ erro: 'Este perfil não tem vídeo curto no painel para o ensaio.' }, 409);
        for (const c of Object.values(C)) {
          if (c.slug !== pf.slug || c.via !== 'buffer') continue;
          try { out.push({ rede: c.rede, nome: c.nome, ...(await BUFFER.ensaio({ env, post, conta: c, tok: chave, urlVideo: () => urlPublica(env, origem, post.id) })) }); }
          catch (x) { out.push({ rede: c.rede, nome: c.nome, ok: false, msg: String(x.message || x).slice(0, 300) }); }
        }
        await anota(env, { tipo: 'conta', rede: 'buffer', msg: `Ensaio do Buffer de ${pf.slug}: ${out.map(x => `${x.rede} ${x.ok ? 'ok' : 'falhou'}`).join(', ') || 'nenhum canal ligado'}.` });
        return json({ video: post.id, ensaio: out });
      }
      let canais; try { canais = await BUFFER.canais(env, chave); } catch (x) { return json({ erro: String(x.message || x).slice(0, 300) }, 502); }
      const C = await ler(env, 'contas', {}), temLongo = d.posts.some(q => q.slug === pf.slug && q.longo), ligadas = [], fora = [], usados = new Set();
      for (const c of canais) {
        if (!c.rede) { fora.push(`${c.nome} (${c.servico}): o painel não usa esta rede.`); continue; }
        if (c.parado) { fora.push(`${c.nome} (${c.servico}): ${c.parado}. Ligue de novo no Buffer.`); continue; }
        if (c.rede === 'youtube' && temLongo) { fora.push(`${c.nome} (youtube): o Buffer só publica Shorts. O vídeo longo deste perfil continua saindo direto pelo canal.`); continue; }
        if (usados.has(c.rede)) { fora.push(`${c.nome} (${c.servico}): já há outro canal desta rede nesta conta do Buffer. Usei o primeiro.`); continue; }
        usados.add(c.rede);
        const k = `${pf.slug}:${c.rede}`, antes = C[k], mesma = antes && antes.via === 'buffer', anterior = antes && !mesma ? antes : mesma ? antes.anterior : null;
        C[k] = { slug: pf.slug, rede: c.rede, via: 'buffer', nome: c.nome, id: c.id, conectado_em: mesma && antes.id === c.id ? antes.conectado_em : new Date().toISOString(), auto: antes ? antes.auto !== false : true, modo: null, ia: antes ? !!antes.ia : false, ...(anterior ? { anterior } : {}) };
        ligadas.push({ rede: c.rede, nome: c.nome, no_lugar_de: antes && !mesma ? antes.nome : null });
      }
      for (const [k, c] of Object.entries(C)) if (c.slug === pf.slug && c.via === 'buffer' && !usados.has(c.rede)) { if (c.anterior) C[k] = c.anterior; else delete C[k]; fora.push(`${c.nome} (${c.rede}): não está mais na conta do Buffer. Desliguei do painel.`); }
      await env.KV.put('contas', JSON.stringify(C)); await anota(env, { tipo: 'conta', rede: 'buffer', msg: `Buffer de ${pf.slug}: ${ligadas.length ? ligadas.map(x => `${x.rede} ${x.nome}`).join(', ') : 'nenhum canal ligado'}.` });
      return json({ ligadas, fora, contas: Object.entries(C).map(([k, x]) => contaPublica(k, x)) });
    }
    if (p === '/api/publicar') {                          // publicar agora, sem esperar a hora
      const [d, E, C] = await Promise.all([dados(env), ler(env, 'estado', {}), ler(env, 'contas', {})]), post = d.posts.find(x => x.id === corpo.id), rede = corpo.rede;
      if (!post || !post.redes.includes(rede)) return json({ erro: 'Vídeo ou rede não encontrados.' }, 404);
      if (!(E[post.id] || {}).aprovado) return json({ erro: 'Aprove o vídeo antes de publicar.' }, 409);
      if (['no_ar', 'rascunho'].includes(((E[post.id] || {}).redes || {})[rede])) return json({ erro: 'Este vídeo já foi enviado para esta rede.' }, 409);
      await publica(env, origem, post, rede, E, C); await Promise.all([env.KV.put('estado', JSON.stringify(E)), env.KV.put('contas', JSON.stringify(C))]);
      return json({ estado: { [post.id]: E[post.id] } });
    }
  return null;
}

export default {
  async scheduled(evento, env, ctx) {
    acertaFuso(env);
    ctx.waitUntil((async () => {
      await roda(env, env.SITE);
      const t = new Date(evento.scheduledTime || Date.now());
      if (t.getUTCMinutes() < 5 && t.getUTCHours() % 3 === 0) await naFila(env, { tipo: 'metricas' });   // os numeros: a cada 3 horas (o Buffer atualiza uma vez por dia, em horas diferentes por post)
    })());
  },

  async fetch(req, env, ctx) {
    acertaFuso(env);
    const url = new URL(req.url), p = url.pathname, ip = req.headers.get('CF-Connecting-IP') || 'local', origem = env.SITE || url.origin;
    if (url.hostname.endsWith('.workers.dev') && env.SITE && new URL(env.SITE).hostname !== url.hostname && !p.startsWith('/pub/')) return new Response('não existe', { status: 404, headers: SEGURO });   // com dominio proprio em SITE, pelo workers.dev so sai o video assinado
    if (p === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain', ...SEGURO } });

    // ---------- video com endereco assinado e prazo: e por aqui que o Instagram busca o arquivo ----------
    const pub = /^\/pub\/(\d+)\.([\w-]+)\/([\w-]+)\.mp4$/.exec(p);
    if (pub && (req.method === 'GET' || req.method === 'HEAD')) {
      if (+pub[1] < Date.now() || !env.CHAVE_SESSAO || !igual(pub[2], await hmac(env.CHAVE_SESSAO, `pub:${pub[1]}:${pub[3]}`))) return new Response('expirado', { status: 403, headers: SEGURO });
      const r = await asset(env, req, `/m/${pub[3]}.mp4`, 'private, max-age=600');
      if (req.method !== 'HEAD') return r;
      // HEAD: so os cabecalhos, com o tamanho do arquivo, para quem confere o video antes de baixar
      const post = (await dados(env)).posts.find(q => q.id === pub[3]), h = new Headers(r.headers), n = post && post.partes ? post.partes.reduce((x, y) => x + y, 0) : r.headers.get('Content-Length') || (r.ok ? (await r.arrayBuffer()).byteLength : null);
      if (r.body && !r.bodyUsed) { try { await r.body.cancel(); } catch (_) { /* ja fechado */ } }
      if (n != null) h.set('Content-Length', String(n));
      return new Response(null, { status: r.status, headers: h });
    }

    // ---------- webhook da Meta: so confirma o endereco quando o painel de apps pede; o que chegar e ignorado ----------
    if (p === '/webhook/instagram') {
      if (req.method === 'GET') return url.searchParams.get('hub.mode') === 'subscribe' && !!env.IG_WEBHOOK_TOKEN && igual(url.searchParams.get('hub.verify_token') || '', env.IG_WEBHOOK_TOKEN) ? new Response(url.searchParams.get('hub.challenge') || '', { headers: { 'Content-Type': 'text/plain', ...SEGURO } }) : new Response('recusado', { status: 403, headers: SEGURO });
      return new Response('ok', { headers: { 'Content-Type': 'text/plain', ...SEGURO } });
    }

    // ---------- entrar e sair ----------
    if (p === '/login' && req.method === 'GET') return (await sessaoValida(req, env)) ? vai('/') : html(paginaLogin());
    if (p === '/login' && req.method === 'POST') {
      const chave = 'tent:' + ip, n = +(await env.KV.get(chave) || 0);
      if (n >= 8) return html(paginaLogin('Muitas tentativas. Espere 15 minutos.'), 429);
      const f = await req.formData().catch(() => null), u = String(f?.get('usuario') || '').trim(), s = String(f?.get('senha') || '');
      const ok = !!env.USUARIO && !!env.SENHA_HASH && !!env.CHAVE_SESSAO && igual(u.toLowerCase(), String(env.USUARIO).toLowerCase()) & (await senhaConfere(s, env.SENHA_HASH));
      if (!ok) { await env.KV.put(chave, String(n + 1), { expirationTtl: 900 }); return html(paginaLogin('Login ou senha não conferem.'), 401); }
      if (n) await env.KV.delete(chave);
      const exp = Date.now() + DIAS30;
      return vai('/', { 'Set-Cookie': `sessao=${exp}.${await hmac(env.CHAVE_SESSAO, 'sessao:' + exp)}; Path=/; Max-Age=${DIAS30 / 1000}; HttpOnly; Secure; SameSite=Lax` });
    }
    if (p === '/sair' && req.method === 'POST') return vai('/login', { 'Set-Cookie': 'sessao=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' });

    // ---------- daqui para baixo so com sessao (ou o token do script local, so na API) ----------
    const logado = await sessaoValida(req, env);
    const token = p.startsWith('/api/') && !!env.TOKEN_API && igual(req.headers.get('Authorization') || '', 'Bearer ' + env.TOKEN_API);
    if (!logado && !token) return p.startsWith('/api/') ? json({ erro: 'Entre de novo.' }, 401) : vai('/login');
    if (req.method === 'POST' && logado && !token) {       // pedido que muda algo tem de vir da propria pagina
      const o = req.headers.get('Origin'); if (!o || new URL(o).host !== url.host) return json({ erro: 'Origem não aceita.' }, 403);
    }

    // ---------- ligar uma conta: ida ao site da rede e volta ----------
    const lig = /^\/conectar\/(instagram|youtube|tiktok)$/.exec(p);
    if (lig && req.method === 'GET' && logado) {
      const prov = PROVEDOR[lig[1]], slug = url.searchParams.get('perfil') || '', d = await dados(env);
      if (!d.perfis.some(x => x.slug === slug)) return vai('/#contas');
      if (!prov.pronto(env)) return vai('/#contas?erro=' + encodeURIComponent('Falta cadastrar o app desta rede.'));
      const st = crypto.randomUUID().replace(/-/g, ''); await env.KV.put('oauth:' + st, JSON.stringify({ slug, rede: lig[1] }), { expirationTtl: 900 });
      return Response.redirect(prov.autorizar(env, st, `${origem}/oauth/${lig[1]}`), 302);
    }
    const vol = /^\/oauth\/(instagram|youtube|tiktok)$/.exec(p);
    if (vol && req.method === 'GET' && logado) {
      const st = url.searchParams.get('state') || '', guard = await env.KV.get('oauth:' + st, 'json'), cod = url.searchParams.get('code');
      if (!guard || guard.rede !== vol[1] || !cod) return vai('/#contas?erro=' + encodeURIComponent(url.searchParams.get('error_description') || url.searchParams.get('error') || 'A ligação não foi concluída.'));
      await env.KV.delete('oauth:' + st);
      try {
        const rede = vol[1], c = await PROVEDOR[rede].troca(env, cod, `${origem}/oauth/${rede}`), C = await ler(env, 'contas', {}), tok = await cifra(env, c.token);
        const liga = (slug, x) => { C[`${slug}:${rede}`] = { slug, rede, nome: x.nome, id: x.id, token: tok, refresh: null, expira: c.expira, conectado_em: new Date().toISOString(), auto: true, modo: rede === 'tiktok' ? 'rascunho' : null, ia: false }; };
        if (!c.contas) {                                    // YouTube e TikTok: uma conta por autorizacao
          liga(guard.slug, c); if (c.refresh) C[`${guard.slug}:${rede}`].refresh = await cifra(env, c.refresh);
          await env.KV.put('contas', JSON.stringify(C)); await anota(env, { tipo: 'conta', rede, msg: `Conta ${c.nome} ligada a ${guard.slug}.` });
          return vai('/#contas?ok=' + encodeURIComponent(c.nome));
        }
        // Instagram: uma autorizacao pode trazer varias contas. Liga sozinho as que tem o mesmo nome da arroba de um perfil
        const d = await dados(env), limpo = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, ''), ligadas = []; let alvo = null;
        for (const x of c.contas) {
          const pf = d.perfis.find(q => limpo(q.arroba) === limpo(x.nome) || limpo(q.slug) === limpo(x.nome));
          if (pf) { liga(pf.slug, x); ligadas.push(x.nome); if (pf.slug === guard.slug) alvo = x; }
        }
        const resto = c.contas.filter(x => !ligadas.includes(x.nome));
        if (!alvo && resto.length === 1) { alvo = resto[0]; liga(guard.slug, alvo); ligadas.push(alvo.nome); }
        if (ligadas.length) { await env.KV.put('contas', JSON.stringify(C)); await anota(env, { tipo: 'conta', rede, msg: `Contas ligadas: ${ligadas.join(', ')}.` }); }
        if (!alvo && resto.length > 1) {                    // nenhuma bate com o nome do perfil: voce escolhe
          await env.KV.put('escolha:' + st, JSON.stringify({ slug: guard.slug, rede, token: tok, expira: c.expira, contas: resto }), { expirationTtl: 900 });
          return html(paginaEscolha(st, (d.perfis.find(q => q.slug === guard.slug) || {}).nome || guard.slug, resto));
        }
        return vai(alvo || ligadas.length ? '/#contas?ok=' + encodeURIComponent(ligadas.join(', ')) : '/#contas?erro=' + encodeURIComponent('A autorização não trouxe conta para este perfil.'));
      } catch (x) { await anota(env, { tipo: 'erro', rede: vol[1], msg: 'Ligação falhou: ' + String(x.message || x).slice(0, 300) }); return vai('/#contas?erro=' + encodeURIComponent(String(x.message || x).slice(0, 200))); }
    }

    if (p === '/oauth/instagram/escolher' && req.method === 'POST' && logado) {   // resposta da tela de escolha de conta
      const f = await req.formData().catch(() => null), st = String(f?.get('st') || ''), pend = await env.KV.get('escolha:' + st, 'json'), x = pend && pend.contas.find(q => q.id === String(f.get('id')));
      if (!x) return vai('/#contas?erro=' + encodeURIComponent('A escolha expirou. Ligue a conta de novo.'));
      const C = await ler(env, 'contas', {});
      C[`${pend.slug}:${pend.rede}`] = { slug: pend.slug, rede: pend.rede, nome: x.nome, id: x.id, token: pend.token, refresh: null, expira: pend.expira, conectado_em: new Date().toISOString(), auto: true, modo: null, ia: false };
      await Promise.all([env.KV.put('contas', JSON.stringify(C)), env.KV.delete('escolha:' + st), anota(env, { tipo: 'conta', rede: pend.rede, msg: `Conta ${x.nome} ligada a ${pend.slug}.` })]);
      return vai('/#contas?ok=' + encodeURIComponent(x.nome));
    }

    if (req.method === 'GET') {
      if (p === '/') return asset(env, req, '/app.html', 'private, no-store');
      if (p === '/app.css' || p === '/app.js') return asset(env, req, p, 'private, no-cache');
      if (p.startsWith('/m/')) return asset(env, req, p, 'private, max-age=86400');
      if (p === '/api/dados' || p === '/api/estado') return naFila(env, { tipo: 'ler', p });   // le no mesmo lugar onde o estado e gravado: sem isso a tela podia mostrar o estado de um minuto atras
    }
    if (req.method === 'POST') {
      const corpo = await req.json().catch(() => null); if (!corpo || typeof corpo !== 'object') return json({ erro: 'Pedido sem conteúdo.' }, 400);
      return naFila(env, { tipo: 'pedido', origem, p, corpo });   // um de cada vez, na fila unica
    }
    return json({ erro: 'não existe' }, 404);
  },
};
