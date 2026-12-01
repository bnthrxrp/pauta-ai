// As tres redes. Cada uma sabe: se o app dela esta cadastrado (pronto), mandar voce autorizar (autorizar), trocar o codigo
// por token (troca), renovar o token (renova) e dar um passo da publicacao (passo), que devolve
//   { estado: 'enviando', etapa }   ainda processando: o robo volta depois com a mesma etapa
//   { estado: 'no_ar', link }       publicado
//   { estado: 'rascunho' }          entregue na caixa de entrada do app; falta voce publicar por la
// Documentacao lida em 11/11/2026: Instagram API com login unificado (content publishing), YouTube Data API videos.insert,
// TikTok Content Posting API (direct post e upload para a caixa de entrada).
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export const contaDaRede = rede => ({ reels: 'instagram', shorts: 'youtube', youtube: 'youtube', tiktok: 'tiktok' }[rede]);

// ---------- cofre: os tokens das contas ficam cifrados no KV ----------
async function chaveCofre(env) {
  if (!env.CHAVE_COFRE) throw new Error('Falta a chave do cofre no servidor.');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(env.CHAVE_COFRE)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function cifra(env, texto) { const iv = crypto.getRandomValues(new Uint8Array(12)); return b64(iv) + '.' + b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await chaveCofre(env), enc.encode(texto))); }
export async function decifra(env, guardado) { const [iv, ct] = String(guardado).split('.'); return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(iv) }, await chaveCofre(env), ub64(ct))); }

// ---------- pedido a uma rede: devolve o JSON ou joga o erro com a mensagem dela ----------
async function pede(url, opcoes = {}, nome = 'A rede') {
  const r = await fetch(url, opcoes), txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { /* nao veio JSON */ }
  const e = j && j.error, cod = e && typeof e === 'object' ? e.code : null;
  const falhou = !r.ok || (e && typeof e === 'string') || (e && typeof e === 'object' && cod !== 'ok' && (e.message || cod));
  if (falhou) {
    const msg = (e && typeof e === 'object' ? (e.message || e.error_user_msg || cod) : null) || (j && (j.error_description || j.error_message || (typeof e === 'string' ? e : null))) || txt.slice(0, 200) || `resposta ${r.status}`;
    throw new Error(`${nome} respondeu: ${msg}`);
  }
  return j || {};
}
const form = o => new URLSearchParams(o);
const legenda = post => [post.legenda, post.hashtags].filter(Boolean).join('\n\n');
// o video em pedacos: um so quando cabe num arquivo do painel; varios (partes de 20 MiB) quando e grande
async function pedaco(env, post, i) {
  const r = await env.ASSETS.fetch(new Request(`https://painel/m/${post.id}.${post.partes ? 'parte' + i : 'mp4'}`));
  if (!r.ok) throw new Error('O arquivo do vídeo não está no painel (ainda não enviado).');
  return r.arrayBuffer();
}
async function video(env, post) {
  if (post.partes) throw new Error('Este vídeo é grande demais para esta rede pelo painel. Suba à mão.');
  return pedaco(env, post, 0);
}

/* token em dia: renova quando esta para vencer e grava a conta de volta */
export async function tokenValido(env, conta, grava) {
  const prov = PROVEDOR[conta.rede], falta = conta.expira ? Date.parse(conta.expira) - Date.now() : Infinity;
  if (falta < prov.margem) {
    const n = await prov.renova(env, conta);
    conta.token = await cifra(env, n.token); if (n.refresh) conta.refresh = await cifra(env, n.refresh); conta.expira = n.expira; await grava();
    return n.token;
  }
  return decifra(env, conta.token);
}
const emSegundos = s => new Date(Date.now() + (+s || 3600) * 1000).toISOString();

// ============================== Buffer: Reels, TikTok e Shorts por uma conta do Buffer por perfil ==============================
// Documentacao lida em 12/11/2026 (developers.buffer.com). GraphQL em api.buffer.com, chave pessoal no cabecalho Authorization.
// Nao existe envio de arquivo: o Buffer busca o video num endereco publico (o /pub/ assinado do painel). O Buffer so publica Shorts
// no YouTube, entao o video longo continua saindo direto pelo canal. Plano gratis: 3 canais, 150 pedidos por 15 minutos e 600 por dia,
// por conta. A chave de cada perfil e um segredo do servidor: BUFFER_<SLUG>. O post sai com shareNow na hora marcada, quem agenda e o robo.
export const chaveBuffer = (env, slug) => env['BUFFER_' + String(slug).toUpperCase()] || null;
const REDE_BUFFER = { instagram: 'instagram', tiktok: 'tiktok', youtube: 'youtube' };
async function buffer(env, chave, query, variables = {}) {
  const r = await fetch(env.BUFFER_API || 'https://api.buffer.com', { method: 'POST', headers: { Authorization: 'Bearer ' + chave, 'Content-Type': 'application/json', 'User-Agent': 'painel-postagem' }, body: JSON.stringify({ query, variables }) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { /* nao veio JSON */ }
  const e = j && j.errors && j.errors[0], cod = e && e.extensions && e.extensions.code;
  if (r.status === 429 || cod === 'RATE_LIMIT_EXCEEDED') { const x = new Error('O Buffer segurou os pedidos por limite de uso. Tente de novo em alguns minutos.'); x.limite = true; throw x; }
  if (r.status === 401 || cod === 'UNAUTHENTICATED') throw new Error('O Buffer não autorizou a chave deste perfil. Cadastre a chave de novo.');
  if (e || !j || !j.data) throw new Error('O Buffer respondeu: ' + ((e && e.message) || txt.slice(0, 200) || `resposta ${r.status}`));
  return j.data;
}
export const BUFFER = {
  /* os canais da conta do Buffer: [{ id, rede (instagram, tiktok, youtube ou null quando o painel nao usa), servico, nome, parado }] */
  async canais(env, chave) {
    const a = await buffer(env, chave, 'query { account { organizations { id name } } }'), out = [];
    for (const o of a.account.organizations) {
      const c = await buffer(env, chave, 'query($org: OrganizationId!) { channels(input: { organizationId: $org }) { id name displayName service isDisconnected isLocked } }', { org: o.id });
      for (const x of c.channels) out.push({ id: x.id, servico: x.service, rede: REDE_BUFFER[x.service] || null, nome: x.displayName || x.name, parado: x.isDisconnected ? 'desligado no Buffer' : x.isLocked ? 'travado no Buffer' : null });
    }
    return out;
  },
  /* o post como o Buffer recebe: texto, canal, video e o que cada rede pede a mais */
  entrada(post, conta, url) {
    const limpa = s => String(s || '').replace(/[<>]/g, '').trim(), ia = conta.ia ? { isAiGenerated: true } : {};
    const meta = conta.rede === 'instagram' ? { instagram: { type: 'reel', shouldShareToFeed: true, ...ia } }
      : conta.rede === 'youtube' ? { youtube: { title: limpa(post.titulo_video || post.titulo).slice(0, 100), categoryId: '27', privacy: 'public', madeForKids: false, ...ia } }
      : conta.ia ? { tiktok: ia } : null;
    const texto = conta.rede === 'youtube' ? limpa(legenda(post)).slice(0, 4900) : legenda(post).slice(0, 2100);   // Instagram conta quebra de linha em dobro: 2100 deixa folga dos 2200
    return { channelId: conta.id, text: texto, schedulingType: 'automatic', mode: 'shareNow', assets: [{ video: { url } }], ...(meta ? { metadata: meta } : {}) };
  },
  /* os posts ja enviados desta conta do Buffer, com os numeros que o Buffer puxou de cada rede (ele atualiza uma vez por dia).
     Documentacao lida em 12/11/2026 (guides/post-metrics): so funciona com chave pessoal, que e o caso aqui */
  async metricas(env, chave) {
    const a = await buffer(env, chave, 'query { account { organizations { id } } }'), out = [];
    for (const o of a.account.organizations) {
      let after = null;
      for (let pg = 0; pg < 3; pg++) {                      // ate 150 posts por conta
        const d = await buffer(env, chave, 'query($org: OrganizationId!, $after: String) { posts(first: 50, after: $after, input: { organizationId: $org, filter: { status: [sent] }, sort: [{ field: createdAt, direction: desc }] }) { edges { node { id channelService externalLink sentAt metricsUpdatedAt metrics { type value } } } pageInfo { hasNextPage endCursor } } }', { org: o.id, after });
        for (const e of d.posts.edges) out.push(e.node);
        if (!d.posts.pageInfo.hasNextPage) break; after = d.posts.pageInfo.endCursor;
      }
    }
    return out;
  },
  /* agenda no Buffer para a hora marcada: o post aparece no calendario do Buffer e sai por la. Devolve { post } ou { limite } quando o plano nao deixa agendar mais */
  async agenda({ env, post, conta, tok, quando, urlVideo }) {
    const input = { ...this.entrada(post, conta, await urlVideo()), mode: 'customScheduled', dueAt: new Date(quando).toISOString() };
    const d = await buffer(env, tok, 'mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }', { input });
    const r = d.createPost || {};
    if (r.__typename === 'LimitReachedError') return { limite: true };
    if (!r.post) throw new Error('O Buffer não aceitou o agendamento: ' + (r.message || r.__typename || 'sem motivo informado'));
    return { post: r.post.id };
  },
  /* tira do Buffer um post agendado. Se ele ja nao existe la, tudo bem */
  async apaga({ env, tok, id }) {
    try { const x = await buffer(env, tok, 'mutation($id: PostId!) { deletePost(input: { id: $id }) { __typename ... on DeletePostSuccess { id } } }', { id }); if ((x.deletePost || {}).__typename === 'DeletePostSuccess') return; }
    catch (x) { if (x.limite || /autorizou/.test(x.message)) throw x; }
    let p = null; try { p = (await buffer(env, tok, 'query($id: PostId!) { post(input: { id: $id }) { id status } }', { id })).post; } catch (x) { if (x.limite || /autorizou/.test(x.message)) throw x; }
    if (p && p.status !== 'sent') throw new Error('O Buffer não deixou apagar o post agendado. Apague por lá e tente de novo.');
  },
  /* ensaio sem publicar: cria o mesmo post como rascunho no Buffer, ve se ele aceitou e pegou o video, e apaga o rascunho */
  async ensaio({ env, post, conta, tok, urlVideo }) {
    const input = { ...this.entrada(post, conta, await urlVideo()), mode: 'addToQueue', saveToDraft: true };
    const d = await buffer(env, tok, 'mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id status assets { mimeType source } } } ... on MutationError { message } } }', { input });
    const r = d.createPost || {};
    if (!r.post) return { ok: false, msg: 'O Buffer não aceitou o post: ' + (r.message || r.__typename || 'sem motivo informado') };
    let apagado = false, sobra = '';
    try { const x = await buffer(env, tok, 'mutation($id: PostId!) { deletePost(input: { id: $id }) { __typename ... on DeletePostSuccess { id } } }', { id: r.post.id }); apagado = (x.deletePost || {}).__typename === 'DeletePostSuccess'; if (!apagado) sobra = (x.deletePost || {}).__typename || ''; }
    catch (x) { sobra = String(x.message || x).slice(0, 160); }
    const a = (r.post.assets || [])[0];
    return { ok: r.post.status === 'draft', status: r.post.status, video: a ? { tipo: a.mimeType, no_buffer: !/\/pub\//.test(a.source || '') } : null, apagado, sobra };
  },
  async passo({ env, post, conta, tok, etapa, urlVideo }) {
    if (!etapa || !etapa.post) {                           // 1: cria o post no Buffer para sair agora; o Buffer busca o video no endereco assinado
      const input = this.entrada(post, conta, await urlVideo());
      const d = await buffer(env, tok, 'mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }', { input });
      const r = d.createPost || {};
      if (!r.post) throw new Error('O Buffer não aceitou o post: ' + (r.message || r.__typename || 'sem motivo informado'));
      return { estado: 'enviando', etapa: { post: r.post.id, desde: Date.now() } };
    }
    let d;                                                 // 2: pergunta ao Buffer se ja saiu
    try { d = await buffer(env, tok, 'query($id: PostId!) { post(input: { id: $id }) { id status externalLink error { message } } }', { id: etapa.post }); }
    catch (x) { if (x.limite) return { estado: 'enviando', etapa }; throw x; }
    const p = d.post || {};
    if (p.status === 'sent') return { estado: 'no_ar', link: p.externalLink || '', nota: 'No ar pelo Buffer.' };
    if (p.status === 'error') throw new Error('O Buffer não publicou: ' + ((p.error && p.error.message) || 'sem motivo informado'));
    if (p.status === 'draft' || p.status === 'needs_approval') throw new Error('O post ficou como rascunho no Buffer. Publique por lá ou apague e tente de novo.');
    if (Date.now() - etapa.desde > 45 * 60000) throw new Error('O Buffer não terminou de publicar em 45 minutos. Confira no Buffer antes de tentar de novo, para não sair duas vezes.');
    return { estado: 'enviando', etapa };
  },
};

export const PROVEDOR = {
  // ============================== Instagram (Reels), pelo login unificado da Meta ==============================
  // Documentacao lida em 11/11/2026 (Instagram API with Unified Login). O app usa o ID e a chave do app da Meta e uma configuracao
  // de login (config_id). Quem autoriza e a conta do Facebook dona do portfolio empresarial; o token e de usuario de sistema, vale
  // para todas as contas do Instagram marcadas na autorizacao e por padrao nao vence. As chamadas vao para graph.facebook.com.
  instagram: {
    margem: 0,
    pronto: env => !!(env.IG_APP_ID && env.IG_APP_SECRET && env.IG_CONFIG_ID),
    autorizar: (env, state, volta) => 'https://www.facebook.com/v27.0/dialog/oauth?' + form({ client_id: env.IG_APP_ID, config_id: env.IG_CONFIG_ID, redirect_uri: volta, response_type: 'code', state }),
    async troca(env, code, volta) {
      const base = 'https://graph.facebook.com/v27.0', cred = { client_id: env.IG_APP_ID, client_secret: env.IG_APP_SECRET, code }; let t;
      try { t = await pede(`${base}/oauth/access_token?` + form({ ...cred, redirect_uri: volta }), {}, 'A Meta'); }
      catch (x) { t = await pede(`${base}/oauth/access_token?` + form(cred), {}, 'A Meta'); }      // a documentacao mostra a troca sem redirect_uri
      const c = await pede(`${base}/me/assigned_instagram_accounts?` + form({ fields: 'id,username', limit: '100', access_token: t.access_token }), {}, 'A Meta');
      const contas = (c.data || []).map(x => ({ id: String(x.id), nome: '@' + (x.username || x.id) }));
      if (!contas.length) throw new Error('A Meta não devolveu nenhuma conta do Instagram. Na autorização, marque as contas dos perfis. Elas precisam ser profissionais e estar no mesmo portfólio empresarial do app.');
      return { token: t.access_token, expira: t.expires_in ? emSegundos(t.expires_in) : null, contas };
    },
    async renova() { throw new Error('O acesso ao Instagram venceu. Ligue a conta de novo na aba Contas.'); },
    async passo({ post, conta, tok, etapa, urlVideo }) {
      const base = 'https://graph.facebook.com/v27.0';
      if (!etapa || !etapa.container) {                     // 1: a Meta busca o video no endereco assinado
        const r = await pede(`${base}/${conta.id}/media`, { method: 'POST', body: form({ media_type: 'REELS', video_url: await urlVideo(), caption: legenda(post).slice(0, 2200), share_to_feed: 'true', access_token: tok }) }, 'O Instagram');
        return { estado: 'enviando', etapa: { container: r.id, desde: Date.now() } };
      }
      const s = await pede(`${base}/${etapa.container}?` + form({ fields: 'status_code,status', access_token: tok }), {}, 'O Instagram');
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('O Instagram recusou o vídeo: ' + (s.status || s.status_code));
      if (s.status_code !== 'FINISHED') { if (Date.now() - etapa.desde > 30 * 60000) throw new Error('O Instagram não terminou de processar o vídeo em 30 minutos.'); return { estado: 'enviando', etapa }; }
      const pub = await pede(`${base}/${conta.id}/media_publish`, { method: 'POST', body: form({ creation_id: etapa.container, access_token: tok }) }, 'O Instagram');   // 2: publica
      const m = await pede(`${base}/${pub.id}?` + form({ fields: 'permalink', access_token: tok }), {}, 'O Instagram').catch(() => ({}));
      return { estado: 'no_ar', link: m.permalink || '' };
    },
  },

  // ============================== YouTube (Shorts e video longo) ==============================
  youtube: {
    margem: 10 * 60000,
    pronto: env => !!(env.YT_CLIENT_ID && env.YT_CLIENT_SECRET),
    autorizar: (env, state, volta) => 'https://accounts.google.com/o/oauth2/v2/auth?' + form({ client_id: env.YT_CLIENT_ID, redirect_uri: volta, response_type: 'code', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
      scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly' }),
    async troca(env, code, volta) {
      const t = await pede('https://oauth2.googleapis.com/token', { method: 'POST', body: form({ code, client_id: env.YT_CLIENT_ID, client_secret: env.YT_CLIENT_SECRET, redirect_uri: volta, grant_type: 'authorization_code' }) }, 'O Google');
      if (!t.refresh_token) throw new Error('O Google não devolveu a permissão permanente. Remova o acesso do app na sua conta Google e ligue de novo.');
      const c = await pede('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: 'Bearer ' + t.access_token } }, 'O YouTube'), canal = (c.items || [])[0];
      if (!canal) throw new Error('Esta conta Google não tem canal no YouTube.');
      return { token: t.access_token, refresh: t.refresh_token, expira: emSegundos(t.expires_in), id: canal.id, nome: canal.snippet.customUrl || canal.snippet.title };
    },
    async renova(env, conta) {
      const t = await pede('https://oauth2.googleapis.com/token', { method: 'POST', body: form({ client_id: env.YT_CLIENT_ID, client_secret: env.YT_CLIENT_SECRET, refresh_token: await decifra(env, conta.refresh), grant_type: 'refresh_token' }) }, 'O Google');
      return { token: t.access_token, expira: emSegundos(t.expires_in) };
    },
    /* sobe o arquivo do video com os dados e o status pedidos e devolve o video criado */
    async envia({ env, post, conta, tok, status }) {
      const limpa = s => String(s || '').replace(/[<>]/g, '').trim(), primeiro = await pedaco(env, post, 0), tam = post.partes || [primeiro.byteLength], total = tam.reduce((x, y) => x + y, 0);
      const meta = { snippet: { title: limpa(post.titulo_video || post.titulo).slice(0, 100), description: limpa(legenda(post)).slice(0, 4900), categoryId: post.longo ? '24' : '27', defaultLanguage: env.IDIOMA || 'pt-BR', defaultAudioLanguage: env.IDIOMA || 'pt-BR' },
        status: { selfDeclaredMadeForKids: false, ...(conta.ia ? { containsSyntheticMedia: true } : {}), ...status } };
      const ini = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', { method: 'POST',
        headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(total), 'X-Upload-Content-Type': 'video/mp4' }, body: JSON.stringify(meta) });
      if (!ini.ok) { const j = await ini.json().catch(() => ({})); throw new Error('O YouTube respondeu: ' + ((j.error && j.error.message) || `resposta ${ini.status}`)); }
      // envio em sequencia: cada parte vai com a faixa de bytes dela; o YouTube responde 308 ate a ultima, que devolve o video
      let v = null, pos = 0;
      for (let i = 0; i < tam.length; i++) {
        const buf = i ? await pedaco(env, post, i) : primeiro, cab = { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${pos}-${pos + buf.byteLength - 1}/${total}` }; pos += buf.byteLength;
        if (i < tam.length - 1) { const r = await fetch(ini.headers.get('Location'), { method: 'PUT', headers: cab, body: buf, redirect: 'manual' }); if (r.status !== 308) { const j = await r.json().catch(() => ({})); throw new Error('O YouTube respondeu: ' + ((j.error && j.error.message) || `resposta ${r.status} no meio do envio`)); } }
        else v = await pede(ini.headers.get('Location'), { method: 'PUT', headers: cab, body: buf }, 'O YouTube');
      }
      if (!v.id) throw new Error('O YouTube recebeu o arquivo e não devolveu o vídeo.');
      return v;
    },
    link: (post, id) => post.longo ? `https://youtu.be/${id}` : `https://www.youtube.com/shorts/${id}`,
    async existe(tok, id) { const j = await pede('https://www.googleapis.com/youtube/v3/videos?' + form({ part: 'id', id }), { headers: { Authorization: 'Bearer ' + tok } }, 'O YouTube'); return (j.items || []).length > 0; },
    /* poe a miniatura do episodio (o canal precisa ter a verificacao por telefone do YouTube para aceitar miniatura propria) */
    async miniatura(env, post, tok, id) {
      const img = await env.ASSETS.fetch(new Request(`https://painel/m/${post.id}.png`)); if (!img.ok) throw new Error('a miniatura não está no painel');
      const r = await fetch('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?' + form({ videoId: id, uploadType: 'media' }), { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'image/png' }, body: await img.arrayBuffer() });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || `resposta ${r.status}`); }
    },
    /* como estao no YouTube os videos pedidos: { id: { privacyStatus, publishAt } } (uma consulta para ate 50) */
    async situacao(tok, ids) {
      const j = await pede('https://www.googleapis.com/youtube/v3/videos?' + form({ part: 'status', id: ids.slice(0, 50).join(','), maxResults: '50' }), { headers: { Authorization: 'Bearer ' + tok } }, 'O YouTube');
      return Object.fromEntries((j.items || []).map(x => [x.id, x.status || {}]));
    },
    /* sobe ja, privado e com hora para ficar publico: aparece no YouTube Studio como programado e o proprio YouTube publica.
       Documentacao lida em 12/11/2026: desde 2/11/2026 video enviado por app nao auditado nao fica mais preso como privado */
    async agenda({ env, post, conta, tok, quando }) {
      const v = await this.envia({ env, post, conta, tok, status: { privacyStatus: 'private', publishAt: new Date(quando).toISOString() } }); let nota = '';
      let mini = !post.longo;
      if (post.longo) { try { await this.miniatura(env, post, tok, v.id); mini = true; } catch (x) { nota = ' A miniatura não entrou (' + String(x.message || x).slice(0, 120) + '). O painel tenta de novo sozinho.'; } }
      const j = await pede('https://www.googleapis.com/youtube/v3/videos?' + form({ part: 'status', id: v.id }), { headers: { Authorization: 'Bearer ' + tok } }, 'O YouTube').catch(() => ({})), st = ((j.items || [])[0] || {}).status || v.status || {};
      return { video: v.id, publishAt: st.publishAt || null, privacidade: st.privacyStatus || null, miniatura: mini, nota };
    },
    async passo({ env, post, conta, tok, etapa }) {
      if (etapa && etapa.video) {                           // agendado no proprio YouTube: passada a hora, ve se ja ficou publico
        const j = await pede('https://www.googleapis.com/youtube/v3/videos?' + form({ part: 'status', id: etapa.video }), { headers: { Authorization: 'Bearer ' + tok } }, 'O YouTube'), st = ((j.items || [])[0] || {}).status;
        if (!st) throw new Error('O vídeo agendado não está mais no YouTube. Foi apagado por lá?');
        if (st.privacyStatus === 'public') return { estado: 'no_ar', link: this.link(post, etapa.video), nota: 'No ar pelo agendamento do YouTube.' };
        if (Date.now() - etapa.desde > 45 * 60000) throw new Error('O YouTube não deixou público o vídeo agendado em 45 minutos. Confira no YouTube Studio.');
        return { estado: 'enviando', etapa };
      }
      const v = await this.envia({ env, post, conta, tok, status: { privacyStatus: 'public' } }), priv = v.status && v.status.privacyStatus;
      return { estado: 'no_ar', link: this.link(post, v.id), nota: priv && priv !== 'public' ? `O YouTube deixou o vídeo como ${priv}. Confira no YouTube Studio.` : '' };
    },
  },

  // ============================== TikTok ==============================
  tiktok: {
    margem: 10 * 60000,
    pronto: env => !!(env.TT_CLIENT_KEY && env.TT_CLIENT_SECRET),
    autorizar: (env, state, volta) => 'https://www.tiktok.com/v2/auth/authorize/?' + form({ client_key: env.TT_CLIENT_KEY, scope: 'user.info.basic,video.upload,video.publish', response_type: 'code', redirect_uri: volta, state }),
    async troca(env, code, volta) {
      const t = await pede('https://open.tiktokapis.com/v2/oauth/token/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_key: env.TT_CLIENT_KEY, client_secret: env.TT_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: volta }) }, 'O TikTok');
      if (!t.access_token) throw new Error('O TikTok não devolveu o acesso: ' + (t.error_description || 'sem detalhe'));
      const u = await pede('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', { headers: { Authorization: 'Bearer ' + t.access_token } }, 'O TikTok').catch(() => ({}));
      return { token: t.access_token, refresh: t.refresh_token, expira: emSegundos(t.expires_in), id: t.open_id, nome: (u.data && u.data.user && u.data.user.display_name) || 'conta do TikTok' };
    },
    async renova(env, conta) {
      const t = await pede('https://open.tiktokapis.com/v2/oauth/token/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_key: env.TT_CLIENT_KEY, client_secret: env.TT_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: await decifra(env, conta.refresh) }) }, 'O TikTok');
      if (!t.access_token) throw new Error('O TikTok não renovou o acesso. Ligue a conta de novo.');
      return { token: t.access_token, refresh: t.refresh_token, expira: emSegundos(t.expires_in) };
    },
    async passo({ env, post, conta, tok, etapa }) {
      const H = { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json; charset=UTF-8' }, B = 'https://open.tiktokapis.com/v2/post/publish';
      if (!etapa || !etapa.publish_id) {
        const buf = await video(env, post), n = buf.byteLength, fonte = { source: 'FILE_UPLOAD', video_size: n, chunk_size: n, total_chunk_count: 1 }; let ini, nova;
        if (conta.modo === 'direto') {                      // publica direto. App nao auditado pelo TikTok so consegue postar como privado
          const ci = await pede(B + '/creator_info/query/', { method: 'POST', headers: H }, 'O TikTok'), ops = (ci.data && ci.data.privacy_level_options) || [];
          const priv = ops.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : ops[0] || 'SELF_ONLY';
          ini = await pede(B + '/video/init/', { method: 'POST', headers: H, body: JSON.stringify({ post_info: { title: legenda(post).slice(0, 2200), privacy_level: priv, disable_duet: false, disable_comment: false, disable_stitch: false, ...(conta.ia ? { is_aigc: true } : {}) }, source_info: fonte }) }, 'O TikTok');
          nova = { publish_id: ini.data.publish_id, privacidade: priv, desde: Date.now() };
        } else {                                            // rascunho: vai para a caixa de entrada do app e voce publica por la
          ini = await pede(B + '/inbox/video/init/', { method: 'POST', headers: H, body: JSON.stringify({ source_info: fonte }) }, 'O TikTok');
          nova = { publish_id: ini.data.publish_id, rascunho: true, desde: Date.now() };
        }
        const up = await fetch(ini.data.upload_url, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes 0-${n - 1}/${n}` }, body: buf });
        if (!up.ok) throw new Error(`O TikTok recusou o arquivo do vídeo (resposta ${up.status}).`);
        return { estado: 'enviando', etapa: nova };
      }
      const s = await pede(B + '/status/fetch/', { method: 'POST', headers: H, body: JSON.stringify({ publish_id: etapa.publish_id }) }, 'O TikTok'), st = s.data && s.data.status;
      if (st === 'FAILED') throw new Error('O TikTok não publicou: ' + (s.data.fail_reason || 'sem motivo informado'));
      if (st === 'SEND_TO_USER_INBOX') return { estado: 'rascunho' };
      if (st === 'PUBLISH_COMPLETE') {
        const id = (s.data.publicaly_available_post_id || [])[0];
        return { estado: 'no_ar', link: id ? `https://www.tiktok.com/@/video/${id}` : '', nota: etapa.privacidade && etapa.privacidade !== 'PUBLIC_TO_EVERYONE' ? 'Saiu como privado: o app do TikTok ainda não passou pela auditoria deles.' : '' };
      }
      if (Date.now() - etapa.desde > 30 * 60000) throw new Error('O TikTok não terminou de processar o vídeo em 30 minutos.');
      return { estado: 'enviando', etapa };
    },
  },
};
