'use strict';
/* Agenda de postagem. Seis telas no hash: semana (grade perfil x dia), mes, fila, contas, numeros e atividade.
   O estado mora no servidor; a pagina busca de novo a cada minuto e avisa o que mudou. Tudo em JS puro, sem biblioteca. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sem = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const REDE = { tiktok: 'TikTok', reels: 'Instagram Reels', shorts: 'YouTube Shorts', youtube: 'YouTube' };
const NO = { tiktok: 'TikTok', reels: 'Instagram', shorts: 'YouTube', youtube: 'YouTube' };          // "foi ao ar no ..."
const SIGLA = { tiktok: 'TK', reels: 'IG', shorts: 'YT', youtube: 'YT' };
const CONTA = { reels: 'instagram', shorts: 'youtube', youtube: 'youtube', tiktok: 'tiktok' };
const APP = { instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok' };
const FASES = ['pronto', 'aprovado', 'fila', 'agendado', 'enviando', 'erro', 'no_ar'];
const FASE = { pronto: 'Esperando seu ok', aprovado: 'Falta agendar', fila: 'Na fila do robô', agendado: 'Agendado', enviando: 'Enviando', erro: 'Com erro', no_ar: 'No ar' };
const PASSO = { a_fazer: 'A fazer', agendado: 'Agendado', no_ar: 'No ar' };
const STATUS = { a_fazer: 'A fazer', agendado: 'Agendado', enviando: 'Enviando', rascunho: 'Rascunho no app', no_ar: 'No ar', erro: 'Com erro' };
const METR = { views: 'Views', curtidas: 'Curtidas', comentarios: 'Comentários', compartilhamentos: 'Compartilhamentos' };
const ABAS = ['semana', 'perfis', 'mes', 'fila', 'contas', 'numeros', 'atividade'];
const DIA = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'], DIAL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SITE = location.origin, HORA = 3600e3, MIN = 60e3;
let FUSO = 3 * 3600e3, FUSO_TXT = '-03:00';   // vem do servidor em /api/dados (var FUSO do Worker); FUSO e quanto tirar do UTC para a hora local
const acertaFuso = f => { const m = /^([+-])(\d{2}):(\d{2})$/.exec(f || ''); if (m) { FUSO_TXT = f; FUSO = (m[1] === '-' ? 1 : -1) * (+m[2] * HORA + +m[3] * MIN); } };
const TITULO = { semana: 'Semana', perfis: 'Perfis', mes: 'Mês', fila: 'O que vem por aí', contas: 'Contas ligadas', numeros: 'Números', atividade: 'Atividade' };
try { if (localStorage.getItem('tema') === 'claro') document.documentElement.dataset.tema = 'claro'; } catch { /* sem armazenamento: fica o tema escuro */ }
const estreito = matchMedia('(max-width: 860px)'), calmo = matchMedia('(prefers-reduced-motion: reduce)');

let D = null, desvio = 0, aba = 'semana', seg = null, mesAtual = null, diaMes = null, diaAg = null;
let filtro = 'todos', faseF = 'todas', busca = '', modoSel = false, aberto = null, voltaFoco = null;
const sel = new Set(), confirma = {}, mudou = new Map();
let ordem = { col: 'views', dir: -1 }, arrastando = null, ultimaBusca = 0, retornoContas = null;

// ---------- datas: o calendario usa Date local so para contar dias; horas sao do fuso do painel ----------
const agora = () => Date.now() + desvio;
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dia = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const segunda = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
const mais = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const maisIso = (s, n) => iso(mais(dia(s), n));
const hojeSP = () => new Date(agora() - FUSO).toISOString().slice(0, 10);
const horaSP = t => new Date(t - FUSO).toISOString().slice(11, 16);
const isoSP = t => new Date(t - FUSO).toISOString().slice(0, 10);
const dm = s => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const diaLongo = s => { const d = dia(s); return `${DIAL[d.getDay()]}, ${d.getDate()} de ${MES[d.getMonth()]}`; };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
function relativo(t) {
  const ms = agora() - t, m = Math.round(ms / MIN);
  if (m < 1) return 'agora há pouco'; if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60); if (h < 24 && isoSP(t) === hojeSP()) return `há ${h} h`;
  if (isoSP(t) === maisIso(hojeSP(), -1)) return `ontem às ${horaSP(t)}`;
  return `${dm(isoSP(t))} às ${horaSP(t)}`;
}
function falta(ms, curto) {
  if (ms <= 0) return 'agora';
  const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / HORA), m = Math.floor(ms % HORA / MIN), s = Math.floor(ms % MIN / 1000);
  if (curto) return d ? `em ${plural(d, 'dia', 'dias')}${h ? ` e ${h} h` : ''}` : h ? `em ${h} h${m ? ` e ${m} min` : ''}` : `em ${Math.max(1, m)} min`;
  return d ? `${d} d ${h} h ${String(m).padStart(2, '0')} min` : h ? `${h} h ${String(m).padStart(2, '0')} min ${String(s).padStart(2, '0')} s` : `${m} min ${String(s).padStart(2, '0')} s`;
}
const num = n => (+n || 0).toLocaleString('pt-BR');
const numCurto = n => n >= 1e6 ? (n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi' : n >= 1e4 ? (n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : num(n);

// ---------- o que se sabe de cada post ----------
const perfil = slug => D.perfis.find(p => p.slug === slug) || { slug, nome: slug, cor: '#131A26' };
const post = id => D.posts.find(p => p.id === id);
const nomePost = p => `${perfil(p.slug).nome} ${p.n}`;
const contaDe = (slug, rede) => D.contas.find(c => c.chave === `${slug}:${CONTA[rede] || rede}`);
function est(p) {
  const e = D.estado[p.id] || {};
  return { aprovado: !!e.aprovado, redes: e.redes || {}, links: e.links || {}, erros: e.erros || {}, etapas: e.etapas || {}, metricas: e.metricas || {}, data: e.data || p.data, hora: e.hora || p.hora, obs: e.obs || '' };
}
const st = (p, r) => est(p).redes[r] || 'a_fazer';
const quando = p => { const e = est(p); return Date.parse(`${e.data}T${e.hora}:00${FUSO_TXT}`); };
const robotPega = (p, r) => { const c = contaDe(p.slug, r); return !!(c && c.auto && p.video); };
function fase(p) {
  const e = est(p), s = p.redes.map(r => e.redes[r] || 'a_fazer');
  if (!e.aprovado) return 'pronto';
  if (s.includes('erro')) return 'erro';
  if (s.includes('enviando')) return 'enviando';
  if (s.every(x => x === 'no_ar')) return 'no_ar';
  const resta = p.redes.filter(r => ['a_fazer', 'rascunho'].includes(st(p, r)));
  if (!resta.length) return 'agendado';
  if (resta.every(r => st(p, r) === 'a_fazer' && robotPega(p, r))) return 'fila';
  return 'aprovado';
}
const porHora = (a, b) => quando(a) - quando(b);
const somaMetr = p => { const m = est(p).metricas, t = { views: 0, curtidas: 0, comentarios: 0, compartilhamentos: 0 }; for (const r of p.redes) for (const k in t) t[k] += +(m[r]?.[k] || 0); return t; };
const temMetr = p => p.redes.some(r => { const m = est(p).metricas[r]; return m && Object.keys(METR).some(k => m[k] != null); });

function confere(p, comFase = true) {
  if (filtro !== 'todos' && p.slug !== filtro) return false;
  if (busca && !sem(`${p.titulo} ${perfil(p.slug).nome} ${p.n}`).includes(busca)) return false;
  return !comFase || faseF === 'todas' || fase(p) === faseF;
}
const daSemana = (comFase = true) => { const a = iso(seg), b = iso(mais(seg, 6)); return D.posts.filter(p => est(p).data >= a && est(p).data <= b && confere(p, comFase)).sort(porHora); };

// ---------- falar com o servidor ----------
function avisa(msg, { erro = false, desfazer = null, tempo } = {}) {
  const a = $('#aviso'), b = $('#desfazer'); $('#aviso-txt').textContent = msg; a.className = 'aviso' + (erro ? ' erro' : ''); a.hidden = false;
  b.hidden = !desfazer; avisa.desfazer = desfazer;
  clearTimeout(avisa.t); avisa.t = setTimeout(() => { a.hidden = true; avisa.desfazer = null; }, tempo || (desfazer ? 7000 : erro ? 6000 : 2200));
}
async function manda(caminho, corpo) {
  const r = await fetch(caminho, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  if (r.status === 401) { location.href = '/login'; throw new Error('Entre de novo.'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.erro || 'O servidor não respondeu.');
  if (j.estado) Object.assign(D.estado, j.estado);
  if (j.contas) D.contas = j.contas;
  return j;
}
const marca = ids => { const t = Date.now(); for (const id of ids) mudou.set(id, t); };
async function muda(id, mud, msg = 'Salvo', desfazer) {
  try { await manda('/api/post/' + encodeURIComponent(id), mud); marca([id]); avisa(msg, { desfazer }); }
  catch (e) { avisa('Não salvou. ' + e.message, { erro: true }); }
  desenha();
}
async function aprovar(ids, sim, comDesfazer = true) {
  if (!ids.length) return;
  try {
    await manda('/api/aprovar', { ids, aprovado: sim }); marca(ids);
    const msg = sim ? (ids.length === 1 ? 'Aprovado' : `${ids.length} aprovados`) : (ids.length === 1 ? 'Aprovação retirada' : `Aprovação retirada de ${ids.length}`);
    avisa(msg, { desfazer: comDesfazer ? () => aprovar(ids, !sim, false) : null });
  } catch (e) { avisa((sim ? 'Não aprovou. ' : 'Não tirou a aprovação. ') + e.message, { erro: true }); }
  desenha();
}
/* mudar o dia de varios: guarda o antes para o Desfazer */
async function desfazMover(antes) { try { for (const [id, d] of antes) await manda('/api/post/' + encodeURIComponent(id), { data: d }); marca(antes.map(a => a[0])); avisa('Dia de volta'); } catch (e) { avisa('Não desfez. ' + e.message, { erro: true }); } desenha(); }
async function moverPara(ids, fn, msg) {
  const antes = ids.map(id => [id, est(post(id)).data]);
  try { for (const [id, d] of antes) { const n = fn(d); if (n !== d) await manda('/api/post/' + encodeURIComponent(id), { data: n }); } }
  catch (e) { avisa('Não mudou o dia. ' + e.message, { erro: true }); desenha(); return; }
  marca(ids); avisa(msg, { desfazer: () => desfazMover(antes) }); desenha();
}

// ---------- busca periodica: sem perder o que esta aberto, e contando o que mudou ----------
async function carrega(vivo = false) {
  const r = await fetch('/api/dados', { cache: 'no-store' });
  if (r.status === 401) { location.href = '/login'; return; }
  if (!r.ok) throw new Error('resposta ' + r.status);
  const novo = await r.json(); novo.contas ||= []; novo.log ||= []; novo.apps ||= {}; novo.buffer ||= {}; novo.historico ||= {}; novo.estado ||= {}; novo.ciclo ||= {}; novo.regua ||= { flop: 300, pico: 2000, vingou: 1000, estouro: 10000, estouros: 2, prova: 14, congela: 30, teto: 7 };
  if (novo.agora) desvio = Date.parse(novo.agora) - Date.now();
  acertaFuso(novo.fuso);
  const velho = D; D = novo; ultimaBusca = Date.now();
  if (vivo && velho) { const msgs = diferencas(velho, novo); if (msgs.length) avisa(msgs.length > 2 ? `${msgs.slice(0, 2).join('. ')}. E mais ${msgs.length - 2}.` : msgs.join('. ') + '.', { tempo: 6000 }); }
}
function diferencas(v, n) {
  const msgs = [], ids = [];
  for (const p of n.posts) for (const r of p.redes) {
    const a = v.estado[p.id]?.redes?.[r] || 'a_fazer', b = n.estado[p.id]?.redes?.[r] || 'a_fazer'; if (a === b) continue;
    ids.push(p.id); const nome = nomePost(p);
    if (b === 'no_ar') msgs.push(`${nome} foi ao ar no ${NO[r]}`);
    else if (b === 'rascunho') msgs.push(`${nome} chegou como rascunho no TikTok`);
    else if (b === 'erro') msgs.push(`${nome} deu erro no ${NO[r]}`);
    else if (b === 'enviando') msgs.push(`O robô começou a enviar ${nome} para o ${NO[r]}`);
  }
  for (const p of n.posts) { const a = v.estado[p.id] || {}, b = n.estado[p.id] || {}; if ((a.data || p.data) !== (b.data || p.data) || (a.hora || p.hora) !== (b.hora || p.hora) || !!a.aprovado !== !!b.aprovado) ids.push(p.id); }
  const desde = v.log[0]?.quando || '';
  for (const l of n.log) { if (l.quando <= desde) break; if (!l.id && l.tipo !== 'publicado') msgs.push(l.msg.replace(/\.$/, '')); }
  marca(ids); return msgs;
}
async function vivo() {
  if (document.hidden || arrastando || !D) return;
  try { await carrega(true); desenha(true); } catch { $('#robo').textContent = 'Sem conexão com o servidor agora. Tento de novo em um minuto.'; }
}
setInterval(vivo, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - ultimaBusca > 60e3) vivo(); });

// ---------- pedacos que se repetem ----------
const chip = f => `<span class="fase ${f}">${FASE[f]}</span>`;
const siglas = p => `<span class="siglas">${p.redes.map(r => `<i class="${st(p, r)}" title="${esc(REDE[r] + ': ' + STATUS[st(p, r)])}">${SIGLA[r]}</i>`).join('')}</span>`;
const capa = p => `<img src="/m/${esc(p.id)}.jpg" alt="" loading="lazy">`;
const brilha = id => mudou.has(id) && Date.now() - mudou.get(id) < 2500 ? ' mudou' : '';
const diaSem = s => DIA[(dia(s).getDay() + 6) % 7];
const linhasDe = () => D.perfis.filter(pf => filtro === 'todos' ? D.posts.some(p => p.slug === pf.slug) : pf.slug === filtro);
const botaoPerfil = (pf, r) => `<button class="perfil" data-f="${esc(pf.slug)}" aria-pressed="${filtro === pf.slug}" style="--cor:${esc(pf.cor)};grid-row:${r}" title="${filtro === pf.slug ? 'Mostrar todos os perfis' : 'Mostrar só este perfil'}"><b>${esc(pf.nome)}</b><small>${esc(pf.arroba || '')}</small></button>`;

// ---------- semana: a grade de programacao. Perfis nas linhas, dias nas colunas, estoque na ultima coluna. Cabe sempre na altura da janela ----------
function cartao(p) {
  const e = est(p), f = fase(p), pf = perfil(p.slug), marcado = sel.has(p.id);
  return `<button class="post ${f}${p.longo ? ' longo' : ''}${brilha(p.id)}" data-id="${esc(p.id)}"${modoSel ? ` aria-pressed="${marcado}"` : ''}${!estreito.matches && !modoSel ? ' draggable="true"' : ''}
    aria-label="${esc(`${pf.nome} ${p.n}, ${p.titulo}, ${e.hora}, ${FASE[f]}`)}">
    <span class="capa">${capa(p)}<span class="hora">${esc(e.hora)}</span>${f === 'pronto' ? '<span class="aviso-ok" aria-hidden="true">?</span>' : f === 'erro' ? '<span class="aviso-ok" aria-hidden="true">!</span>' : ''}<span class="pontos" aria-hidden="true">${p.redes.map(r => `<i class="${st(p, r)}"></i>`).join('')}</span>${modoSel ? '<span class="marca" aria-hidden="true"></span>' : ''}</span>
    <span class="rotulo"><b>${esc(p.titulo)}</b><span class="linha">${chip(f)}${siglas(p)}</span></span></button>`;
}
const fracDoDia = () => { const t = agora() - FUSO; return ((t % 864e5) + 864e5) % 864e5 / 864e5; };
/* no celular a semana nao e grade: e uma agenda. Os sete dias numa fita em cima, os perfis em fichas, e a lista do dia escolhido  */
function linhaAgenda(p) {
  const e = est(p), f = fase(p), pf = perfil(p.slug), marcado = sel.has(p.id);
  return `<li class="ag-linha ${f}${brilha(p.id)}" style="--cor:${esc(pf.cor)}"><button class="ag-item${p.longo ? ' longo' : ''}" data-id="${esc(p.id)}"${modoSel ? ` aria-pressed="${marcado}"` : ''} aria-label="${esc(`${e.hora}, ${pf.nome} ${p.n}, ${p.titulo}, ${FASE[f]}`)}">
    <span class="ag-hora">${esc(e.hora)}</span><span class="ag-capa">${capa(p)}</span><span class="ag-txt"><small><i></i>${esc(pf.nome)} ${p.n}</small><b>${esc(p.titulo)}</b><span class="linha">${chip(f)}${siglas(p)}</span></span>${modoSel ? '<span class="ag-marca" aria-hidden="true"></span>' : ''}</button>${f === 'pronto' && !modoSel ? `<button class="botao curto cheio" data-aprova="${esc(p.id)}">Aprovar</button>` : ''}</li>`;
}
function desenhaAgenda(g) {
  const P = daSemana(), hoje = hojeSP(), dias = [...Array(7)].map((_, i) => iso(mais(seg, i))), filtrado = filtro !== 'todos' || faseF !== 'todas' || busca;
  if (!dias.includes(diaAg)) diaAg = dias.includes(hoje) ? hoje : (dias.find(d => P.some(p => est(p).data === d)) || dias[0]);
  const doDia = d => P.filter(p => est(p).data === d), L = doDia(diaAg).sort(porHora);
  const sinal = d => { const x = doDia(d); return x.some(p => fase(p) === 'erro') ? ' erro' : x.some(p => fase(p) === 'pronto') ? ' pronto' : ''; };
  g.className = 'grade agenda' + (modoSel ? ' sel' : ''); g.removeAttribute('style');
  let h = `<div class="ag-dias" role="group" aria-label="Dia da semana">${dias.map((d, i) => { const n = doDia(d).length; return `<button class="ag-dia${d === hoje ? ' hoje' : ''}" data-agdia="${d}" aria-pressed="${d === diaAg}" aria-label="${esc(diaLongo(d))}: ${plural(n, 'post', 'posts')}"><small>${DIA[i]}</small><b>${dia(d).getDate()}</b><i class="ag-n${sinal(d)}">${n || '·'}</i></button>`; }).join('')}</div>`;
  h += `<div class="filtros ag-perfis" role="group" aria-label="Perfil"><button data-f="todos" aria-pressed="${filtro === 'todos'}">Todos</button>${D.perfis.filter(pf => D.posts.some(p => p.slug === pf.slug)).map(pf => `<button data-f="${esc(pf.slug)}" aria-pressed="${filtro === pf.slug}"><i style="background:${esc(pf.cor)}"></i>${esc(pf.nome)}</button>`).join('')}</div>`;
  h += `<h2 class="ag-cab"><span>${diaAg === hoje ? 'Hoje, ' : diaAg === maisIso(hoje, 1) ? 'Amanhã, ' : ''}${esc(diaLongo(diaAg))}</span><small>${plural(L.length, 'post', 'posts')}</small></h2>`;
  h += L.length ? `<ol class="ag-lista">${L.map(linhaAgenda).join('')}</ol>` : `<div class="vazio grande"><p>${filtrado ? 'Nada neste dia com esse filtro.' : 'Nenhum post neste dia.'}</p>${filtrado ? '<button class="botao curto" data-acao="limpar">Limpar filtros</button>' : ''}</div>`;
  g.innerHTML = h;
}
function desenhaGrade() {
  if (estreito.matches) return desenhaAgenda($('#grade'));
  $('#grade').classList.remove('agenda');
  const P = daSemana(), hoje = hojeSP(), dias = [...Array(7)].map((_, i) => mais(seg, i)), g = $('#grade'), filtrado = filtro !== 'todos' || faseF !== 'todas' || busca;
  const linhas = linhasDe(), porId = Object.fromEntries(D.posts.map(p => [p.id, p]));
  g.classList.toggle('sel', modoSel); g.classList.toggle('zoom', linhas.length === 1); g.style.setProperty('--n', Math.max(1, linhas.length));
  let h = '<div class="canto" style="grid-row:1">Perfil</div>' + dias.map((d, i) => { const eHoje = iso(d) === hoje; return `<div class="dia${eHoje ? ' hoje' : ''}" style="grid-row:1;grid-column:${i + 2}${eHoje ? `;--p:${fracDoDia().toFixed(4)}` : ''}"><b>${d.getDate()}</b>${DIA[i]}${eHoje ? `<span class="agora">agora ${horaSP(agora())}</span>` : ''}</div>`; }).join('') + '<div class="canto fim" style="grid-row:1;grid-column:9">Estoque</div>';
  h += linhas.map((pf, k) => botaoPerfil(pf, k + 2) +
    dias.map((d, i) => `<div class="casa${iso(d) === hoje ? ' hoje' : ''}" data-dia="${iso(d)}" style="grid-row:${k + 2};grid-column:${i + 2}">${P.filter(p => p.slug === pf.slug && est(p).data === iso(d)).map(cartao).join('')}</div>`).join('') +
    `<div class="est" style="grid-row:${k + 2};grid-column:9" role="group" aria-label="Estoque de ${esc(pf.nome)}">${(D.estoque[pf.slug] || []).map(q => { const p = porId[q.id]; return p ? `<button class="q ${fase(p)}${brilha(p.id)}" data-id="${esc(p.id)}" title="${p.n}. ${esc(p.titulo)}: ${FASE[fase(p)]}" aria-label="${esc(pf.nome)} ${p.n}: ${FASE[fase(p)]}"></button>` : `<i class="q ${q.situacao}" title="${q.n}. ${q.situacao === 'pendente' ? 'Falta checagem' : 'Sem vídeo'}"></i>`; }).join('')}</div>`).join('');
  if (!P.length) h += `<div class="vazio"><p>${filtrado ? 'Nada nesta semana com esse filtro.' : 'Nenhum post marcado nesta semana. Use as setas para ver as outras.'}</p>${filtrado ? '<button class="botao curto" data-acao="limpar">Limpar filtros</button>' : ''}</div>`;
  g.innerHTML = h;
}
function desenhaResumo() {
  const P = daSemana(false), c = Object.fromEntries(FASES.map(f => [f, 0])); P.forEach(p => c[fase(p)]++);
  const fim = mais(seg, 6); $('#rotulo').textContent = seg.getMonth() === fim.getMonth() ? `${seg.getDate()} a ${fim.getDate()} de ${MES[fim.getMonth()]}` : `${seg.getDate()} de ${MES[seg.getMonth()].slice(0, 3)} a ${fim.getDate()} de ${MES[fim.getMonth()].slice(0, 3)}`;
  $('#hoje').hidden = iso(seg) === iso(segunda(dia(hojeSP())));
  const fr = { pronto: n => `${n} esperando seu ok`, aprovado: n => `${n} para agendar`, fila: n => `${n} na fila do robô`, agendado: n => `${n} agendado${n > 1 ? 's' : ''}`, enviando: n => `${n} enviando`, erro: n => `${n} com erro`, no_ar: n => `${n} no ar` };
  const curto = { pronto: 'esperando ok', aprovado: 'para agendar', fila: 'na fila', agendado: 'agendados', enviando: 'enviando', erro: 'com erro', no_ar: 'no ar' };
  $('#frase').textContent = P.length ? `${plural(P.length, 'post', 'posts')} nesta semana: ${FASES.filter(f => c[f]).map(f => fr[f](c[f])).join(', ')}.` : 'Semana sem posts.';
  $('#fita').innerHTML = FASES.map(f => c[f] ? `<button class="f-${f}" data-fase="${f}" aria-pressed="${faseF === f}" aria-label="${FASE[f]}: ${c[f]}. Mostrar só estes"><i></i><b>${c[f]}</b>${curto[f]}</button>` : '').join('');
  const b = $('#aprovar'); b.hidden = !c.pronto; b.textContent = c.pronto === 1 ? 'Aprovar o post da semana' : `Aprovar os ${c.pronto} da semana`;
}
function desenhaFerramentas() {
  const b = $('#selecionar'); b.setAttribute('aria-pressed', modoSel); b.textContent = modoSel ? 'Parar de selecionar' : 'Selecionar vários';
  const bar = $('#barra-sel'); bar.hidden = !modoSel; document.body.classList.toggle('com-barra', modoSel);
  $('#sel-conta').textContent = sel.size ? plural(sel.size, 'selecionado', 'selecionados') : 'Toque nos posts para selecionar';
  $$('#barra-sel [data-lote]').forEach(x => { if (!['sair', 'todos'].includes(x.dataset.lote)) x.disabled = !sel.size; });
}

// ---------- o que esta vivo: proximo post, o robo e a hora de agora na grade ----------
function proximo() { const t = agora(); return D.posts.filter(p => fase(p) !== 'no_ar' && quando(p) > t).sort(porHora)[0]; }
function textoRobo() {
  const auto = D.contas.filter(c => c.auto);
  if (!D.contas.length) return { alerta: true, txt: 'Nenhuma conta ligada, então nada sai sozinho. Agende à mão ou ligue as contas.', link: true };
  if (!auto.length) return { alerta: true, txt: 'Publicar sozinho está desligado em todas as contas. Nada sai sozinho.', link: true };
  if (!D.robo?.rodou) return { alerta: true, txt: 'O robô ainda não rodou nenhuma vez.' };
  const t = Date.parse(D.robo.rodou), velho = agora() - t > 75 * MIN;   // o robo roda de hora em hora: so avisa quando passou uma rodada inteira
  return { alerta: velho, txt: velho ? `O robô não confere desde ${relativo(t).replace(/^há /, 'há ')}. Algo travou no servidor.` : `Robô conferiu ${relativo(t)}${D.robo.enviou ? `, enviou ${D.robo.enviou}` : ''}. Publica sozinho em ${plural(auto.length, 'conta', 'contas')}.` };
}
function tique() {
  const th = $('.topo').offsetHeight; if (th !== tique.th) { tique.th = th; document.documentElement.style.setProperty('--topo-h', th + 'px'); }
  if (!D) return;
  const r = textoRobo();
  for (const el of [$('#robo'), $('#robo2')]) { el.classList.toggle('alerta', r.alerta); el.innerHTML = esc(r.txt) + (r.link ? ' <a href="#contas">Ver contas</a>' : ''); }
  const dh = $('#grade .dia.hoje'); if (dh) { dh.style.setProperty('--p', fracDoDia().toFixed(4)); const a = $('.agora', dh), txt = 'agora ' + horaSP(agora()); if (a && a.textContent !== txt) a.textContent = txt; }
  const p = proximo(), b = $('#prox');
  if (!p) { b.hidden = true; return; }
  b.hidden = false; b.dataset.id = p.id; b.style.setProperty('--cor', perfil(p.slug).cor);
  const e = est(p), txt = `Próximo em ${falta(quando(p) - agora())}`, sub = `${nomePost(p)}, ${diaSem(e.data)} ${dia(e.data).getDate()} às ${e.hora}`;
  if (b.dataset.txt !== txt + sub) { b.dataset.txt = txt + sub; b.innerHTML = `<span class="conta-reg">${esc(txt)}</span><small>${esc(sub)} ${chip(fase(p))}</small>`; b.setAttribute('aria-label', `${txt}. ${sub}. Abrir`); }
}
setInterval(tique, 1000);

// ---------- mes: a mesma grade com um mes de colunas. Cada marca e um post, na cor da fase ----------
function desenhaMes() {
  const m = mesAtual, hoje = hojeSP(), nd = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate(), g = $('#mes'), linhas = linhasDe();
  $('#rotulo-mes').textContent = `${MES[m.getMonth()]} de ${m.getFullYear()}`;
  $('#mes-hoje').hidden = hoje.slice(0, 7) === iso(m).slice(0, 7);
  const dias = [...Array(nd)].map((_, i) => iso(new Date(m.getFullYear(), m.getMonth(), i + 1))), P = D.posts.filter(p => confere(p) && dias.includes(est(p).data));
  const cls = s => `${[6, 0].includes(dia(s).getDay()) ? ' fds' : ''}${s === hoje ? ' hoje' : ''}`;
  g.style.setProperty('--d', nd); g.style.setProperty('--n', Math.max(1, linhas.length));
  const T = estreito.matches, pos = (r, c) => T ? `grid-row:${c};grid-column:${r}` : `grid-row:${r};grid-column:${c}`;      // no celular a grade deita: dias nas linhas, perfis nas colunas
  const cabPerfil = (pf, k) => T ? `<button class="perfil" data-f="${esc(pf.slug)}" aria-pressed="${filtro === pf.slug}" style="--cor:${esc(pf.cor)};grid-row:1;grid-column:${k + 2}"><b>${esc(pf.nome)}</b></button>` : botaoPerfil(pf, k + 2);
  g.innerHTML = '<div class="canto" style="grid-row:1;grid-column:1"></div>' + dias.map((s, i) => `<div class="mdia${cls(s)}" style="${pos(1, i + 2)}" title="${esc(diaLongo(s))}"><b>${+s.slice(8)}</b>${diaSem(s)}</div>`).join('') +
    linhas.map((pf, k) => cabPerfil(pf, k) + dias.map((s, i) => `<div class="mcasa${cls(s)}${s < hoje ? ' passou' : ''}" style="${pos(k + 2, i + 2)}">${P.filter(p => p.slug === pf.slug && est(p).data === s).sort(porHora).map(p => `<button class="marcam ${fase(p)}${brilha(p.id)}" data-id="${esc(p.id)}" title="${esc(`${est(p).hora} · ${nomePost(p)}: ${p.titulo}. ${FASE[fase(p)]}`)}" aria-label="${esc(`${diaLongo(s)}, ${est(p).hora}, ${nomePost(p)}, ${p.titulo}, ${FASE[fase(p)]}`)}">${esc(est(p).hora)}</button>`).join('')}</div>`).join('')).join('');
  $('#legenda').innerHTML = FASES.map(f => `<li><i class="q ${f}"></i>${FASE[f]}</li>`).join('');
  if (estreito.matches && g.dataset.mes !== iso(m)) { g.dataset.mes = iso(m); const alvo = $('.mdia.hoje', g); if (alvo) requestAnimationFrame(() => window.scrollTo({ top: Math.max(0, alvo.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topo-h')) || 100) - 60) })); }   // no celular a pagina desce ate hoje
  if (!estreito.matches) delete g.dataset.mes;
}

// ---------- fila: uma tira de cartoes, do mais proximo ao mais distante, que corre para o lado ----------
function linhaPost(p) {
  const e = est(p), f = fase(p), pf = perfil(p.slug), ms = quando(p) - agora();
  return `<div class="item${p.longo ? ' longo' : ''}${brilha(p.id)}" style="--cor:${esc(pf.cor)}">
    <button class="item-abre" data-id="${esc(p.id)}"><span class="mini-capa">${capa(p)}</span>
      <span class="item-txt"><small>${esc(pf.nome)} ${p.n} · ${esc(e.hora)}</small><b>${esc(p.titulo)}</b><span class="linha">${chip(f)}${siglas(p)}</span></span></button>
    <span class="item-fim"><span class="em${ms < 0 && !['no_ar', 'enviando', 'agendado'].includes(f) ? ' atraso' : ''}">${ms < 0 ? ({ no_ar: 'Já foi', enviando: 'Enviando agora', agendado: 'Agendado' }[f] || 'Passou da hora') : falta(ms, true)}</span>${f === 'pronto' ? `<button class="botao curto cheio" data-aprova="${esc(p.id)}">Aprovar</button>` : ''}</span></div>`;
}
function desenhaFila() {
  const hoje = hojeSP(), P = D.posts.filter(p => fase(p) !== 'no_ar').sort(porHora);
  const atras = P.filter(p => quando(p) < agora() - 10 * MIN && !['agendado', 'enviando'].includes(fase(p))), vem = P.filter(p => !atras.includes(p));
  const pronto = P.filter(p => fase(p) === 'pronto').length, erro = P.filter(p => fase(p) === 'erro').length;
  $('#fila-nota').textContent = P.length ? `${plural(vem.length, 'post', 'posts')} pela frente${pronto ? `, ${pronto} esperando seu ok` : ''}${erro ? `, ${erro} com erro` : ''}. ${estreito.matches ? '' : ' A tira segue para a direita.'}` : '';
  const grupos = {}; vem.forEach(p => (grupos[est(p).data] ||= []).push(p));
  let h = atras.length ? `<section class="grupo atrasados"><h3><b>Passou da hora</b> e não foi ao ar</h3>${atras.map(linhaPost).join('')}</section>` : '';
  h += Object.keys(grupos).sort().map(s => `<section class="grupo"><h3>${s === hoje ? '<b>Hoje</b> · ' : s === maisIso(hoje, 1) ? '<b>Amanhã</b> · ' : ''}${esc(diaLongo(s))}</h3>${grupos[s].map(linhaPost).join('')}</section>`).join('');
  $('#fila').innerHTML = h || '<div class="vazio grande" style="flex:1"><p><b>Nada pela frente.</b></p><p>Tudo o que estava no estoque já foi ao ar.</p></div>';
}

// ---------- contas ----------
const NOTA = {
  instagram: 'O Instagram só deixa publicar por app em conta profissional (comercial ou criador de conteúdo).',
  youtube: 'Shorts e vídeos longos saem pelo mesmo canal.',
  tiktok: 'Enquanto o app não passar pela auditoria do TikTok, a publicação direta sai privada. O rascunho vai para a caixa de entrada e você publica pelo app.',
};
function desenhaContas() {
  const ligadas = D.contas.length, auto = D.contas.filter(c => c.auto).length, total = D.perfis.length * 3;
  $('#contas-nota').textContent = ligadas ? `${ligadas} de ${total} contas ligadas, ${auto} publicando sozinhas. O robô confere de hora em hora e publica o que já foi aprovado quando chega a hora.` : 'Nenhuma conta ligada ainda. Ligue as contas e o robô publica sozinho, na hora marcada, tudo o que você aprovou.';
  const v = $('#contas-volta');
  if (retornoContas) { v.hidden = false; v.className = 'faixa' + (retornoContas.erro ? ' erro' : ' ok'); v.innerHTML = `<span>${esc(retornoContas.erro ? 'A conta não foi ligada. ' + retornoContas.erro : `Pronto, ${retornoContas.ok} está ligada.`)}</span><button class="texto" data-acao="fecha-volta">Fechar</button>`; } else v.hidden = true;
  const faltam = Object.keys(APP).filter(r => !D.apps[r] && !D.contas.some(c => c.rede === r && c.via === 'buffer'));
  $('#contas-apps').innerHTML = faltam.map(r => `<div class="faixa app"><div><b>Falta cadastrar o app do ${APP[r]} no servidor.</b> Sem ele não dá para ligar contas do ${APP[r]}. No computador, na pasta do projeto, rode:</div>
    <div class="cmd"><code>python3 painel.py app ${r}</code><button class="botao curto" data-copia="python3 painel.py app ${r}">Copiar</button></div>
    <div>Endereço de retorno para registrar no app do ${APP[r]}:</div><div class="cmd"><code>${SITE}/oauth/${r}</code><button class="botao curto" data-copia="${SITE}/oauth/${r}">Copiar</button></div></div>`).join('') + faixaBuffer();
  const longos = new Set(D.posts.filter(p => !p.video).map(p => p.slug));
  $('#contas').style.setProperty('--n', Math.max(1, D.perfis.length)); $('#contas-lado').hidden = !retornoContas && !faltam.length && !faixaBuffer();
  $('#contas').innerHTML = `<div class="contas-cab"><span></span>${Object.keys(APP).map(r => `<div><b>${APP[r]}</b><small>${esc(NOTA[r])}</small></div>`).join('')}</div>` +
    D.perfis.map(pf => `<div class="contas-linha" style="--cor:${esc(pf.cor)}"><div class="contas-perfil" style="--cor:${esc(pf.cor)}"><i></i><b>${esc(pf.nome)}</b><small>${esc(pf.arroba || '')}</small>${D.buffer[pf.slug] ? `<button class="texto" data-buffer="${esc(pf.slug)}">Buscar canais do Buffer</button>` : ''}</div>${Object.keys(APP).map(r => casaConta(pf, r, longos.has(pf.slug))).join('')}</div>`).join('');
}
function faixaBuffer() {
  const curtos = D.perfis.filter(pf => !D.posts.some(p => p.slug === pf.slug && p.longo)), sem = curtos.filter(pf => !D.buffer[pf.slug]);
  if (!sem.length) return '';
  return `<div class="faixa"><div><b>Buffer: ${curtos.length - sem.length} de ${curtos.length} perfis com chave.</b> Pelo Buffer saem Reels, TikTok e Shorts, sem app de cada rede. Falta a chave de: ${sem.map(pf => esc(pf.nome)).join(', ')}. No computador, na pasta do projeto, rode um por perfil:</div>
    ${sem.map(pf => `<div class="cmd"><code>python3 painel.py buffer ${esc(pf.slug)}</code><button class="botao curto" data-copia="python3 painel.py buffer ${esc(pf.slug)}">Copiar</button></div>`).join('')}</div>`;
}
async function buscaBuffer(slug) {
  try {
    const j = await manda('/api/buffer', { slug }), n = j.ligadas.length;
    avisa(n ? `Buffer: ${j.ligadas.map(x => x.nome).join(', ')}` + (j.fora.length ? `. Ficou de fora: ${j.fora.length}` : '') : 'O Buffer não tem canal de Instagram, TikTok ou YouTube nesta conta. ' + (j.fora[0] || ''), { erro: !n, tempo: 6000 });
  } catch (e) { avisa('Não deu para buscar os canais. ' + e.message, { erro: true }); }
  desenha();
}
function casaConta(pf, r, temLongo) {
  const c = D.contas.find(x => x.chave === `${pf.slug}:${r}`), rot = `<span class="so-celular">${APP[r]}</span>`;
  const extra = r === 'youtube' && temLongo ? '<p class="nota aviso-longo">O vídeo longo deste perfil tem mais de 25 MB e não cabe no painel, então não sai sozinho. Suba pelo YouTube Studio.</p>' : '';
  if (!c && !D.apps[r]) return `<div class="casa-conta sem-app">${rot}<p class="nota">${D.buffer[pf.slug] ? `Sem canal do ${APP[r]} na conta do Buffer deste perfil. Ligue o canal no Buffer e toque em Buscar canais do Buffer.` : `Falta cadastrar o app do ${APP[r]}.`}</p></div>`;
  if (!c) return `<div class="casa-conta">${rot}<a class="botao curto" href="/conectar/${r}?perfil=${encodeURIComponent(pf.slug)}">Ligar conta</a>${extra}</div>`;
  const ch = esc(c.chave), exp = c.expira ? Date.parse(c.expira) : null, venceu = exp && exp < agora();
  const pelo = c.via === 'buffer', cmdB = `python3 painel.py buffer ${pf.slug}`;
  const validade = pelo ? '<p class="nota">O que você aprova já fica agendado no Buffer e sai por lá, público, na hora marcada. O plano grátis guarda 10 agendados por canal.</p>' : r === 'instagram' ? (venceu ? '<p class="dica erro">O acesso venceu. Ligue a conta de novo.</p>' : exp ? `<p class="nota">Acesso vale até ${dm(isoSP(exp))}/${isoSP(exp).slice(0, 4)}. O robô renova sozinho ao publicar na última semana.</p>` : '')
    : '<p class="nota">O acesso renova sozinho a cada publicação.</p>';
  const desl = confirma['desl:' + c.chave];
  return `<div class="casa-conta ligada${c.erro ? ' com-erro' : ''}">${rot}
    <div class="conta-nome"><b>${esc(c.nome)}</b><small>${pelo ? 'Pelo Buffer, desde' : 'Ligada desde'} ${c.conectado_em ? dm(isoSP(Date.parse(c.conectado_em))) : '?'}</small></div>
    <button class="chave" role="switch" aria-checked="${!!c.auto}" data-conta="${ch}" data-op="auto"><span class="trilho"></span>Publicar sozinho</button>
    ${r === 'tiktok' && !pelo ? `<div class="dois" role="group" aria-label="Como mandar para o TikTok"><button data-conta="${ch}" data-op="modo" data-valor="rascunho" aria-pressed="${c.modo !== 'direto'}">Mandar como rascunho</button><button data-conta="${ch}" data-op="modo" data-valor="direto" aria-pressed="${c.modo === 'direto'}">Publicar direto</button></div>
      <p class="nota">${c.modo === 'direto' ? 'Sai privado até o app passar pela auditoria do TikTok.' : 'Vai para a caixa de entrada do TikTok. Você publica pelo app.'}</p>` : ''}
    <button class="chave" role="switch" aria-checked="${!!c.ia}" data-conta="${ch}" data-op="ia"><span class="trilho"></span>Feito com IA</button>
    ${validade}${c.erro ? `<p class="dica erro">Último erro: ${esc(c.erro)}</p>${pelo ? `<div class="cmd"><code>${esc(cmdB)}</code><button class="botao curto" data-copia="${esc(cmdB)}">Copiar</button></div>` : `<a class="botao curto" href="/conectar/${r}?perfil=${encodeURIComponent(pf.slug)}">Ligar de novo</a>`}` : ''}${pelo ? '' : extra}
    ${desl ? `<div class="confirma"><span>Desligar ${esc(c.nome)}? O robô para de publicar neste perfil.</span><button class="botao curto perigo" data-conta="${ch}" data-op="desligar-sim">Desligar</button><button class="botao curto" data-conta="${ch}" data-op="desligar-nao">Manter</button></div>`
      : `<button class="texto" data-conta="${ch}" data-op="desligar">Desligar conta</button>`}</div>`;
}
async function mexeConta(chave, op, valor) {
  if (op === 'desligar') { confirma['desl:' + chave] = true; desenha(); return $(`[data-op="desligar-nao"][data-conta="${CSS.escape(chave)}"]`)?.focus(); }
  if (op === 'desligar-nao') { delete confirma['desl:' + chave]; desenha(); return; }
  const c = D.contas.find(x => x.chave === chave); if (!c) return;
  const corpo = op === 'desligar-sim' ? { chave, desligar: true } : op === 'modo' ? { chave, modo: valor } : { chave, [op]: !c[op] };
  try {
    await manda('/api/conta', corpo); delete confirma['desl:' + chave];
    avisa(op === 'desligar-sim' ? `${c.nome} desligada` : op === 'modo' ? (valor === 'direto' ? 'Vai publicar direto' : 'Vai como rascunho') : op === 'auto' ? (corpo.auto ? 'Publica sozinho' : 'Não publica mais sozinho') : (corpo.ia ? 'Marca como feito com IA' : 'Não marca mais como IA'));
  } catch (e) { avisa('Não mudou. ' + e.message, { erro: true }); }
  desenha();
}

// ---------- numeros ----------
// Os numeros chegam sozinhos do Buffer (ele busca em cada rede uma vez por dia); onde nao ha Buffer, valem os anotados a mao.
const CAMPOS = ['views', 'curtidas', 'comentarios', 'compartilhamentos', 'salvos', 'alcance'];
const GRUPO = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube' };
let nPerfil = 'todos', nRede = 'todas', grafPts = [];
const pct = v => v == null ? '–' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
function metrDe(p, grupo = 'todas') {
  /* soma os numeros do post nas redes do filtro. eng = interacoes (curtidas, comentarios, compartilhamentos, salvos) por 100 views */
  const m = est(p).metricas, t = Object.fromEntries(CAMPOS.map(k => [k, 0])); let tem = false, auto = false, em = 0;
  for (const r of p.redes) {
    const x = m[r]; if (!x || (grupo !== 'todas' && CONTA[r] !== grupo)) continue;
    if (CAMPOS.some(k => x[k] != null)) tem = true;
    for (const k of CAMPOS) t[k] += +(x[k] || 0);
    if (x.fonte === 'buffer') auto = true; if (x.em) em = Math.max(em, Date.parse(x.em) || 0);
  }
  t.inter = t.curtidas + t.comentarios + t.compartilhamentos + t.salvos; t.eng = t.views ? t.inter / t.views * 100 : null;
  return { ...t, tem, auto, em };
}
const junta = L => { const t = Object.fromEntries(CAMPOS.concat('inter').map(k => [k, L.reduce((s, x) => s + x[k], 0)])); t.eng = t.views ? t.inter / t.views * 100 : null; t.n = L.length; return t; };
function serieViews(qPerfil = nPerfil, qRede = nRede) {
  /* views somadas por dia, das fotos diarias que o servidor guarda, no filtro pedido (o da tela Numeros, ou um perfil so) */
  const dias = Object.keys(D.historico || {}).sort().filter(dia => qPerfil === 'todos' || (D.historico[dia] || {})[qPerfil]);
  return dias.map(dia => {
    let v = 0; for (const [slug, R] of Object.entries(D.historico[dia] || {})) { if (qPerfil !== 'todos' && slug !== qPerfil) continue; for (const [r, x] of Object.entries(R)) if (qRede === 'todas' || CONTA[r] === qRede) v += +x.views || 0; }
    return { dia, v };
  });
}
let geo = null, nPag = 0;
function grafico(pts, W, H) {
  /* linha unica (o titulo diz o que e): 2px, area a 10%, grade fina, valor so na ponta. A leitura por dia fica na mira e na tabela. Desenhado no tamanho exato do quadro */
  const ml = 46, mr = 62, mt = 14, mb = 26, max = Math.max(1, ...pts.map(p => p.v)), pot = 10 ** Math.floor(Math.log10(max)), topo = [1, 2, 2.5, 5, 10].map(k => k * pot).find(k => k >= max) || max;
  const t0 = Date.parse(pts[0].dia), t1 = Date.parse(pts.at(-1).dia), x = p => ml + (t1 === t0 ? 0 : (Date.parse(p.dia) - t0) / (t1 - t0)) * (W - ml - mr), y = v => mt + (1 - v / topo) * (H - mt - mb);
  geo = { W, x, y, mt, y0: y(0) };
  const linha = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' '), fimP = pts.at(-1), rot = [...new Set([0, Math.floor((pts.length - 1) / 2), pts.length - 1])];
  return `<svg id="graf-views" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="Views somadas por dia, de ${dm(pts[0].dia)} a ${dm(fimP.dia)}. Último dia: ${num(fimP.v)} views. Use as setas para ler dia a dia.">
    ${[0, .5, 1].map(k => `<line class="grade-l" x1="${ml}" x2="${W - mr}" y1="${y(topo * k)}" y2="${y(topo * k)}"/><text class="eixo" x="${ml - 8}" y="${y(topo * k) + 4}" text-anchor="end">${numCurto(topo * k)}</text>`).join('')}
    ${rot.map(i => `<text class="eixo" x="${x(pts[i])}" y="${H - 7}" text-anchor="middle">${dm(pts[i].dia)}</text>`).join('')}
    <path class="area" d="${linha} L${x(fimP).toFixed(1)} ${y(0)} L${x(pts[0]).toFixed(1)} ${y(0)} Z"/><path class="linha-d" d="${linha}"/>
    <line class="mira" id="graf-mira" y1="${mt}" y2="${y(0)}" hidden/><circle class="ponta" id="graf-ponto" cx="${x(fimP)}" cy="${y(fimP.v)}" r="4.5"/>
    <text class="valor" x="${x(fimP) + 10}" y="${y(fimP.v) + 4}">${numCurto(fimP.v)}</text>
  </svg><div class="graf-dica" id="graf-dica" hidden><b></b><span></span></div>
  <details class="ver-tabela"><summary>Ver como tabela</summary><table class="tabela"><thead><tr><th scope="col">Dia</th><th scope="col">Views somadas</th><th scope="col">No dia</th></tr></thead><tbody>${pts.map((p, i) => `<tr><th scope="row">${dm(p.dia)}</th><td>${num(p.v)}</td><td>${i ? (p.v - pts[i - 1].v >= 0 ? '+' : '') + num(p.v - pts[i - 1].v) : '–'}</td></tr>`).join('')}</tbody></table></details>`;
}
function ligaGrafico() {
  const svg = $('#graf-views'); if (!svg || !grafPts.length || !geo) return;
  const pts = grafPts, { W, x, y } = geo, mira = $('#graf-mira'), ponto = $('#graf-ponto'), dica = $('#graf-dica'); let i = pts.length - 1;
  const mostra = k => {
    i = Math.max(0, Math.min(pts.length - 1, k)); const p = pts[i], cx = x(p), caixa = svg.getBoundingClientRect(), k2 = caixa.width / W;
    mira.setAttribute('x1', cx); mira.setAttribute('x2', cx); mira.hidden = false; ponto.setAttribute('cx', cx); ponto.setAttribute('cy', y(p.v));
    dica.querySelector('b').textContent = `${num(p.v)} views`; dica.querySelector('span').textContent = `${dm(p.dia)}${i ? `, ${p.v - pts[i - 1].v >= 0 ? '+' : ''}${num(p.v - pts[i - 1].v)} no dia` : ''}`;
    dica.hidden = false; dica.style.left = `${Math.min(caixa.width - 150, Math.max(0, cx * k2 - 70))}px`; dica.style.top = `${Math.max(0, y(p.v) * k2 - 56)}px`;
  };
  const some = () => { mira.hidden = true; dica.hidden = true; const p = pts.at(-1); ponto.setAttribute('cx', x(p)); ponto.setAttribute('cy', y(p.v)); };
  svg.onpointermove = ev => { const caixa = svg.getBoundingClientRect(), px = (ev.clientX - caixa.left) / caixa.width * W; let k = 0, d = Infinity; pts.forEach((p, j) => { const dd = Math.abs(x(p) - px); if (dd < d) { d = dd; k = j; } }); mostra(k); };
  svg.onpointerleave = some; svg.onblur = some; svg.onfocus = () => mostra(pts.length - 1);
  svg.onkeydown = ev => { if (ev.key === 'ArrowLeft') { ev.preventDefault(); ev.stopPropagation(); mostra(i - 1); } else if (ev.key === 'ArrowRight') { ev.preventDefault(); ev.stopPropagation(); mostra(i + 1); } };
}
async function buscaMetricas() {
  const b = $('[data-acao="metricas"]'); if (b) { b.disabled = true; b.textContent = 'Buscando…'; }
  try {
    const j = await manda('/api/metricas', {}); D.historico = j.historico || D.historico; D.coleta = { coletado: j.coletado, perfis: j.perfis };
    const err = Object.values(j.perfis || {}).filter(x => x.erro).length;
    avisa(err ? `Números atualizados, mas ${plural(err, 'perfil não respondeu', 'perfis não responderam')}.` : `Números atualizados: ${plural(j.posts_com_numeros, 'post em rede', 'posts em redes')} com números do Buffer.`, { erro: !!err });
  } catch (e) { avisa('Não deu para buscar os números. ' + e.message, { erro: true }); }
  desenha();
}
function desenhaNumeros() {
  /* um quadro so, do tamanho da janela: totais em cima; embaixo o grafico, as medidas por rede e por perfil, e a tabela de posts em paginas */
  $('#perfis').innerHTML = '';
  const alvo = $('#numeros'), comBuffer = Object.values(D.buffer || {}).some(Boolean), col = D.coleta;
  const perfisNoAr = D.perfis.filter(pf => D.posts.some(p => p.slug === pf.slug && p.redes.some(r => st(p, r) === 'no_ar')));
  if (nPerfil !== 'todos' && !perfisNoAr.some(pf => pf.slug === nPerfil)) nPerfil = 'todos';
  const noAr = D.posts.filter(p => p.redes.some(r => st(p, r) === 'no_ar') && (nPerfil === 'todos' || p.slug === nPerfil));
  const L = noAr.map(p => ({ p, ...metrDe(p, nRede) })).filter(x => x.tem), semNum = noAr.filter(p => !metrDe(p).tem);
  const errosCol = col ? Object.entries(col.perfis || {}).filter(([, x]) => x.erro) : [];
  $('#numeros-barra').innerHTML = `<div class="filtros" role="group" aria-label="Perfil"><button data-nperfil="todos" aria-pressed="${nPerfil === 'todos'}">Todos</button>${perfisNoAr.map(pf => `<button data-nperfil="${esc(pf.slug)}" aria-pressed="${nPerfil === pf.slug}"><i style="background:${esc(pf.cor)}"></i>${esc(pf.nome)}</button>`).join('')}</div>
    <div class="filtros" role="group" aria-label="Rede"><button data-nrede="todas" aria-pressed="${nRede === 'todas'}">Todas as redes</button>${Object.keys(GRUPO).map(g => `<button data-nrede="${g}" aria-pressed="${nRede === g}">${GRUPO[g]}</button>`).join('')}</div>
    <span class="folga"></span><p class="nota" title="O Buffer busca os números em cada rede uma vez por dia: um post novo pode levar até 24 horas para aparecer. O painel busca sozinho a cada 3 horas.">${comBuffer ? (col ? `Do Buffer. Última busca ${esc(relativo(Date.parse(col.coletado)))}.` : 'Do Buffer. Ainda sem busca.') : 'Números anotados à mão em cada post.'}${errosCol.length ? ` <b class="aviso-num">Sem resposta em: ${errosCol.map(([x]) => esc(perfil(x).nome)).join(', ')}.</b>` : ''}</p>${comBuffer ? '<button class="botao curto" data-acao="metricas">Atualizar agora</button>' : ''}`;
  if (!L.length) {
    grafPts = [];
    alvo.innerHTML = `<div class="vazio grande" style="grid-row:1 / -1"><p><b>${noAr.length ? 'Ainda sem números para este filtro.' : 'Nenhum post no ar ainda.'}</b></p><p>${noAr.length ? (comBuffer ? `${plural(noAr.length, 'post já foi', 'posts já foram')} ao ar. O Buffer ainda não trouxe os números; eles aparecem aqui sozinhos.` : `${plural(noAr.length, 'post já foi', 'posts já foram')} ao ar. Abra um deles e preencha os números de cada rede.`) : 'Quando o primeiro post sair, os números aparecem aqui.'}</p></div>`; return;
  }
  const T = junta(L), maxV = Math.max(1, ...L.map(x => x.views));
  const kpi = (rot, v, sub = '') => `<div class="kpi"><small>${rot}</small><strong>${v}</strong>${sub ? `<span class="nota">${sub}</span>` : ''}</div>`;
  const porRede = Object.keys(GRUPO).map(g => ({ g, ...junta(noAr.map(p => metrDe(p, g)).filter(x => x.tem)) })).filter(x => x.n && (nRede === 'todas' || x.g === nRede));
  const porPerfil = perfisNoAr.map(pf => ({ pf, ...junta(D.posts.filter(p => p.slug === pf.slug).map(p => metrDe(p, nRede)).filter(x => x.tem)) })).filter(x => x.n && (nPerfil === 'todos' || x.pf.slug === nPerfil));
  const maxR = Math.max(1, ...porRede.map(x => x.views)), maxP = Math.max(1, ...porPerfil.map(x => x.views));
  const medida = (nome, cor, x, max) => `<div class="medida"><span class="nome"><i${cor ? ` style="--cor:${esc(cor)}"` : ''}></i>${esc(nome)}</span><b class="n">${numCurto(x.views)}</b><span class="trilho-b"><span style="width:${(x.views / max * 100).toFixed(1)}%"></span></span><span class="nota">${plural(x.n, 'post', 'posts')} · engajamento ${pct(x.eng)} · ${num(x.curtidas)} curtidas · ${num(x.comentarios)} coment.</span></div>`;
  grafPts = serieViews();
  const c = ordem.col === 'post' || ordem.col === 'data' || CAMPOS.includes(ordem.col) || ordem.col === 'eng' ? ordem.col : 'views', dir = ordem.dir, val = (x, k) => k === 'eng' ? (x.eng ?? -1) : x[k];
  const linhas = [...L].sort((a, b) => c === 'post' ? dir * nomePost(a.p).localeCompare(nomePost(b.p), 'pt-BR', { numeric: true }) : c === 'data' ? dir * (quando(a.p) - quando(b.p)) : dir * (val(a, c) - val(b, c)));
  const th = (k, t, tit) => `<th scope="col"${tit ? ` title="${tit}"` : ''} aria-sort="${c === k ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-ordem="${k}">${t}${c === k ? (dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
  alvo.innerHTML = `
    <div class="kpis">${kpi('Views', numCurto(T.views), `em ${plural(T.n, 'post', 'posts')}`)}${kpi('Curtidas', numCurto(T.curtidas))}${kpi('Comentários', numCurto(T.comentarios))}${kpi('Compartilhamentos', numCurto(T.compartilhamentos))}${kpi('Salvos', numCurto(T.salvos))}${kpi('Engajamento', pct(T.eng), 'interações a cada 100 views')}</div>
    <div class="num-quadro">
      <section class="painel"><header><h3>Views somadas, dia a dia</h3><span class="nota">uma foto por dia</span></header><div class="graf" id="graf-caixa"></div></section>
      <section class="painel"><header><h3>Por rede e por perfil</h3><span class="nota">views</span></header><div class="medidas">${porRede.map(x => medida(GRUPO[x.g], null, x, maxR)).join('')}${porRede.length && porPerfil.length ? '<div class="sep"></div>' : ''}${porPerfil.map(x => medida(x.pf.nome, x.pf.cor, x, maxP)).join('')}</div></section>
      <section class="painel"><header><h3>Posts com números</h3><span class="pager" id="num-pager"></span></header><div id="num-tabela" style="min-height:0;overflow:hidden"></div></section>
    </div>`;
  // o grafico e a tabela sao medidos depois de o quadro existir: assim cabem exatos, sem rolagem
  const cg = $('#graf-caixa'), rg = cg.getBoundingClientRect();
  cg.innerHTML = grafPts.length >= 2 ? grafico(grafPts, Math.max(260, Math.round(rg.width)), Math.max(140, Math.round(rg.height))) : `<p class="graf-espera" style="height:100%">O gráfico aparece quando houver dois dias de números guardados.${grafPts.length ? ` A primeira foto é de ${dm(grafPts[0].dia)}.` : ''}</p>`;
  const ct = $('#num-tabela'), porPag = Math.max(3, Math.floor((ct.getBoundingClientRect().height - 28) / 34)), pags = Math.max(1, Math.ceil(linhas.length / porPag)); nPag = Math.min(nPag, pags - 1);
  ct.innerHTML = `<table class="tabela"><thead><tr>${th('post', 'Post')}${th('views', 'Views')}${th('curtidas', 'Curt.', 'Curtidas')}${th('comentarios', 'Com.', 'Comentários')}${th('compartilhamentos', 'Comp.', 'Compartilhamentos')}${th('salvos', 'Salvos')}${th('alcance', 'Alc.', 'Alcance')}${th('eng', 'Eng.', 'Engajamento: curtidas, comentários, compartilhamentos e salvos a cada 100 views')}</tr></thead>
    <tbody>${linhas.slice(nPag * porPag, (nPag + 1) * porPag).map(x => `<tr><th scope="row"><button class="texto" data-id="${esc(x.p.id)}" title="${esc(x.p.titulo)}"><i style="background:${esc(perfil(x.p.slug).cor)}"></i>${esc(nomePost(x.p))}</button></th><td class="barra-c" style="--w:${(x.views / maxV).toFixed(3)}">${num(x.views)}</td><td>${num(x.curtidas)}</td><td>${num(x.comentarios)}</td><td>${num(x.compartilhamentos)}</td><td>${num(x.salvos)}</td><td>${x.alcance ? num(x.alcance) : '–'}</td><td>${pct(x.eng)}</td></tr>`).join('')}</tbody></table>`;
  $('#num-pager').innerHTML = `${semNum.length ? `<span title="${esc(semNum.map(nomePost).join(', '))}">${plural(semNum.length, 'no ar sem números', 'no ar sem números')}</span>` : ''}${pags > 1 ? `<button class="redondo" data-npag="-1" aria-label="Página anterior" ${nPag ? '' : 'disabled'}>‹</button>${nPag + 1} de ${pags}<button class="redondo" data-npag="1" aria-label="Página seguinte" ${nPag < pags - 1 ? '' : 'disabled'}>›</button>` : ''}`;
  ligaGrafico();
}

// ---------- perfis: o ciclo de cada perfil (prova de 14 dias, julgamento no domingo, veredito) ----------
/* A regra (12/11/2026): todo perfil curto passa por uma prova. No domingo em que completa 14 dias ele e julgado pela melhor rede:
   flop (congela), morno (mais 14 dias, uma vez so) ou vingou. As datas saem dos posts; o veredito e a regua vem do servidor. */
const CICLO = { antes: 'Ainda não estreou', prova: 'Em prova', julgar: 'Julgar agora', vingou: 'Vingou', morno: 'Morno, em nova prova', flop: 'Congelado' };
const ZONA = { flop: 'Flop', morno: 'Morno', vingou: 'Vingou' }, ORDEM_ZONA = { vingou: 2, morno: 1, flop: 0 };
let perfilAberto = null;
const mediana = L => { if (!L.length) return null; const s = [...L].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const domingoDesde = s => { const d = dia(s); d.setDate(d.getDate() + (7 - d.getDay()) % 7); return iso(d); };      // o proprio dia, se ja for domingo
const diasEntre = (a, b) => Math.round((dia(b) - dia(a)) / 864e5);
const diaCurto = s => `${diaSem(s)} ${dm(s)}`;
const foto = (pf, cls = 'foto') => pf.foto ? `<img class="${cls}" src="/m/perfil-${esc(pf.slug)}.jpg" alt="">` : `<span class="${cls} sem-foto" aria-hidden="true">${esc(pf.nome.slice(0, 1))}</span>`;
function cicloDe(slug) {
  const R = D.regua, P = D.posts.filter(p => p.slug === slug).sort(porHora), hoje = hojeSP(), longo = P.some(p => p.longo), v = (D.ciclo || {})[slug] || null;
  const noAr = P.filter(p => p.redes.some(r => st(p, r) === 'no_ar')), fila = P.filter(p => fase(p) !== 'no_ar'), c = { slug, longo, v, total: P.length, noAr: noAr.length, fila: fila.length, hoje };
  c.prox = fila.find(p => quando(p) > agora()) || null; c.acaba = fila.length ? est(fila.at(-1)).data : null;
  if (!P.length) return { ...c, estado: 'antes', nasc: null, julga: null };
  c.nasc = est(noAr[0] || P[0]).data;
  const base = longo ? est(P.find(p => p.n === 10) || P.at(-1)).data : domingoDesde(maisIso(c.nasc, R.prova));
  c.julga = v?.veredito === 'morno' ? maisIso(base, R.prova) : base;
  c.estado = !noAr.length ? 'antes' : v?.veredito === 'vingou' ? 'vingou' : v?.veredito === 'flop' ? 'flop' : hoje >= c.julga ? 'julgar' : v?.veredito === 'morno' ? 'morno' : 'prova';
  c.dias = Math.max(1, diasEntre(c.nasc, c.julga)); c.diaN = Math.min(c.dias, Math.max(1, diasEntre(c.nasc, hoje) + 1)); c.faltam = diasEntre(hoje, c.julga); c.vida = Math.max(0, diasEntre(c.nasc, hoje)) + 1;
  if (c.estado === 'flop') { c.congelou = isoSP(Date.parse(v.em)); c.apaga = maisIso(c.congelou, R.congela); c.faltaApagar = diasEntre(hoje, c.apaga); }
  if (v) c.vereditoEm = isoSP(Date.parse(v.em));
  return c;
}
function reguaDe(c) {
  /* por rede: a mediana de views por video nos 7 dias antes do julgamento (enquanto essa janela tem menos de 3 videos com numeros, vale tudo ate agora) */
  const R = D.regua, P = D.posts.filter(p => p.slug === c.slug), G = [...new Set(P.flatMap(p => p.redes.map(r => CONTA[r])))];
  const jIni = c.julga ? maisIso(c.julga, -7) : '', aIni = c.julga ? maisIso(c.julga, -14) : '';
  return G.map(g => {
    const L = P.map(p => ({ d: est(p).data, ...metrDe(p, g) })).filter(x => x.tem), jan = L.filter(x => x.d >= jIni && x.d < c.julga), ant = L.filter(x => x.d >= aIni && x.d < jIni), parcial = jan.length < 3;
    const med = mediana((parcial ? L : jan).map(x => x.views)), medA = parcial ? null : mediana(ant.map(x => x.views)), pico = Math.max(0, ...L.map(x => x.views)), estouros = L.filter(x => x.views >= R.estouro).length;
    const cresceu = med != null && medA != null && med > medA;
    const zona = med == null || c.longo ? null : med >= R.vingou || estouros >= R.estouros ? 'vingou' : med < R.flop && pico <= R.pico && !cresceu ? 'flop' : 'morno';
    return { ...junta(L), g, n: L.length, med, medA, pico, estouros, cresceu, zona, parcial };
  });
}
const melhorRede = G => [...G].filter(x => x.med != null).sort((a, b) => (ORDEM_ZONA[b.zona] ?? -1) - (ORDEM_ZONA[a.zona] ?? -1) || b.med - a.med)[0] || null;
const posRegua = v => { const R = D.regua; return v < R.flop ? v / R.flop / 3 : v < R.vingou ? 1 / 3 + (v - R.flop) / (R.vingou - R.flop) / 3 : 2 / 3 + Math.min(1, (v - R.vingou) / (R.estouro - R.vingou)) / 3; };
const rotRegua = curto => curto ? `<div class="regua-cortes" aria-hidden="true"><b style="left:33.33%">${numCurto(D.regua.flop)}</b><b style="left:66.67%">${numCurto(D.regua.vingou)}</b></div>`
  : `<div class="regua-rot" aria-hidden="true"><span>Flop</span><b>${numCurto(D.regua.flop)}</b><span>Morno</span><b>${numCurto(D.regua.vingou)}</b><span>Vingou</span></div>`;
function barraRegua(m, rotulos = true) {
  /* tres zonas do mesmo tamanho (flop, morno, vingou) e uma agulha na mediana. A cor nunca vai sozinha: cada zona tem o nome escrito */
  const tem = m && m.med != null;
  return `<div class="regua" role="img" aria-label="${tem ? `Mediana de ${num(Math.round(m.med))} views por vídeo${m.zona ? `, na zona ${ZONA[m.zona].toLowerCase()}` : ''}` : 'Sem números ainda'}"><span class="zonas"><i class="z-flop"></i><i class="z-morno"></i><i class="z-vingou"></i></span>${tem ? `<span class="agulha" style="left:${(posRegua(m.med) * 100).toFixed(1)}%"></span>` : ''}</div>${rotulos ? rotRegua(rotulos === 'curto') : ''}`;
}
function textoRegua(c, G) {
  const m = melhorRede(G);
  if (c.longo) return 'Vídeo longo fica fora da régua dos curtos. O julgamento é depois do décimo episódio.';
  if (!m) return 'Ainda sem números. O Buffer traz os primeiros até um dia depois de cada post.';
  return `Pela régua, hoje seria ${ZONA[m.zona].toLowerCase()}: mediana de ${num(Math.round(m.med))} views por vídeo no ${GRUPO[m.g]}, ${m.parcial ? 'contando tudo até agora' : 'nos 7 dias antes do julgamento'}.`;
}
function validade(c) {
  /* o numero grande e a frase da validade, conforme o estado do ciclo */
  const d = c.julga ? diaCurto(c.julga) : '';
  if (c.estado === 'antes') return { n: c.prox ? dm(est(c.prox).data) : '–', t: c.prox ? 'estreia marcada' : 'sem vídeo no calendário', s: '' };
  if (c.estado === 'vingou') return { n: c.vida, t: c.vida === 1 ? 'dia no ar' : 'dias no ar', s: `passou na prova em ${dm(c.vereditoEm)}` };
  if (c.estado === 'flop') return { n: Math.max(0, c.faltaApagar), t: c.faltaApagar > 0 ? (c.faltaApagar === 1 ? 'dia até poder apagar' : 'dias até poder apagar') : 'já pode ser apagado', s: `congelado em ${dm(c.congelou)}` };
  if (c.estado === 'julgar') return { n: c.faltam === 0 ? 'Hoje' : -c.faltam, t: c.faltam === 0 ? 'é o julgamento' : (c.faltam === -1 ? 'dia de atraso no julgamento' : 'dias de atraso no julgamento'), s: `era para ${d}` };
  return { n: c.faltam, t: c.faltam === 1 ? 'dia para o julgamento' : 'dias para o julgamento', s: `${d}${c.estado === 'morno' ? ', segunda e última prova' : ''}` };
}
const prazo = c => c.nasc && c.julga ? `<div class="prazo" role="img" aria-label="Dia ${c.diaN} de ${c.dias} da prova"><i style="width:${(c.diaN / c.dias * 100).toFixed(1)}%"></i></div><p class="prazo-rot"><span>${c.estado === 'antes' ? 'estreia' : 'nasceu'} ${dm(c.nasc)}</span><b>dia ${c.diaN} de ${c.dias}</b><span>${c.longo ? 'ep. 10 em' : 'julga'} ${dm(c.julga)}</span></p>` : '';
function viewsPorDia(slug) {
  /* views novas em cada dia: a diferenca entre as fotos diarias que o servidor guarda */
  const dias = Object.keys(D.historico || {}).sort(), soma = d => Object.values((D.historico[d] || {})[slug] || {}).reduce((s, x) => s + (+x.views || 0), 0);
  return dias.slice(1).map((d, i) => ({ dia: d, v: Math.max(0, soma(d) - soma(dias[i])) })).slice(-14);
}
function fagulha(slug) {
  const L = viewsPorDia(slug); if (!L.length) return '<p class="fagulha-espera">Views por dia aparecem a partir do segundo dia de números.</p>';
  const max = Math.max(1, ...L.map(x => x.v));
  return `<div class="fagulha" role="img" aria-label="Views novas por dia, de ${dm(L[0].dia)} a ${dm(L.at(-1).dia)}. No último dia: ${num(L.at(-1).v)}.">${L.map(x => `<i style="height:${Math.max(3, x.v / max * 100).toFixed(1)}%" title="${dm(x.dia)}: ${num(x.v)} views novas"></i>`).join('')}</div><p class="fagulha-rot"><span>views por dia</span><b>${numCurto(L.at(-1).v)} em ${dm(L.at(-1).dia)}</b></p>`;
}
function totaisDe(slug) {
  const P = D.posts.filter(p => p.slug === slug), T = junta(P.map(p => metrDe(p)).filter(x => x.tem)), tempo = []; let seg = 0, temSeg = false;
  for (const p of P) for (const m of Object.values(est(p).metricas)) { if (m.seguidores != null) { temSeg = true; seg += +m.seguidores || 0; } if (+m.tempo_medio > 0) tempo.push(+m.tempo_medio); }
  return { ...T, seg: temSeg ? seg : null, tempo: tempo.length ? tempo.reduce((a, b) => a + b, 0) / tempo.length : null };
}
const estoqueTxt = c => !c.fila ? 'Sem vídeo na fila' : `${c.fila} na fila, até ${diaCurto(c.acaba)}`;
const estoqueCurto = c => c.estado !== 'flop' && (!c.fila || diasEntre(c.hoje, c.acaba) <= 2);
function capasDe(slug) {
  /* as tres capas mais recentes no ar; sem nenhuma no ar, as tres proximas */
  const P = D.posts.filter(p => p.slug === slug).sort(porHora), ar = P.filter(p => p.redes.some(r => st(p, r) === 'no_ar')), L = ar.length ? ar.slice(-3) : P.slice(0, 3);
  return L.map(p => `<span class="cp-capa${ar.length ? '' : ' espera'}">${capa(p)}<i>${p.n}</i></span>`).join('');
}
function cartaoPerfil(pf) {
  const c = cicloDe(pf.slug), G = reguaDe(c), m = melhorRede(G), T = totaisDe(pf.slug), v = validade(c);
  const dado = (rot, val) => `<span class="cp-dado"><small>${rot}</small><b>${val}</b></span>`;
  return `<a class="cartao-p c-${c.estado}" href="#perfis/${esc(pf.slug)}" style="--cor:${esc(pf.cor)}" aria-label="${esc(`${pf.nome}. ${CICLO[c.estado]}. ${v.n} ${v.t}. Abrir o detalhamento`)}">
    <span class="cp-cab">${foto(pf)}<span class="cp-nome"><b>${esc(pf.nome)}</b><small>${esc(pf.arroba || '')}</small></span></span>
    <span class="fase c-${c.estado}">${CICLO[c.estado]}</span>
    <span class="cp-validade"><strong>${v.n}</strong><span>${v.t}${v.s ? `<small>${esc(v.s)}</small>` : ''}</span></span>
    <span class="cp-prazo">${prazo(c)}</span>
    <span class="cp-regua"><span class="cp-regua-cab"><small>Mediana por vídeo</small><b>${m ? num(Math.round(m.med)) : '–'}</b></span>${c.longo ? '' : barraRegua(m, 'curto')}<small class="nota" title="Vale a melhor rede do perfil">${m ? `${GRUPO[m.g]}${m.zona ? ` · ${ZONA[m.zona].toLowerCase()}${m.parcial ? ' até agora' : ''}` : ''}` : c.longo ? 'fora da régua dos curtos' : 'sem números ainda'}</small></span>
    <span class="cp-dados">${dado('Views', T.n ? numCurto(T.views) : '–')}${dado('Engajamento', pct(T.n ? T.eng : null))}${dado('No ar', `${c.noAr} de ${c.total}`)}${dado(T.seg != null ? 'Seguidores' : 'Melhor vídeo', T.seg != null ? '+' + numCurto(T.seg) : (m ? numCurto(Math.max(...G.map(x => x.pico))) : '–'))}</span>
    <span class="cp-fagulha">${fagulha(pf.slug)}</span>
    <span class="cp-capas" aria-hidden="true">${capasDe(pf.slug)}</span>
    <span class="cp-pe${estoqueCurto(c) ? ' curto' : ''}"><b>${esc(estoqueTxt(c))}</b><small>${c.prox ? `próximo ${diaCurto(est(c.prox).data)} às ${esc(est(c.prox).hora)}` : 'nada agendado'}</small></span></a>`;
}
function desenhaPerfis() {
  const alvo = $('#perfis'), barra = $('#perfis-barra'); $('#numeros').innerHTML = ''; grafPts = [];
  const L = D.perfis.map(pf => ({ pf, c: cicloDe(pf.slug) })), julgar = L.filter(x => x.c.estado === 'julgar');
  if (perfilAberto) return desenhaPerfil(alvo, barra);
  const R = D.regua, vivos = L.filter(x => x.c.estado !== 'flop'), curtos = vivos.filter(x => !x.c.longo && x.c.total).length;
  const prox = L.filter(x => ['prova', 'morno'].includes(x.c.estado)).sort((a, b) => a.c.julga.localeCompare(b.c.julga))[0];
  barra.innerHTML = `<p class="nota resumo-p"><b>${curtos} de ${R.teto}</b> perfis curtos ativos${julgar.length ? ` · <b class="alerta-p">${plural(julgar.length, 'perfil para julgar', 'perfis para julgar')}</b>` : ''}${prox ? ` · próximo julgamento <b>${diaCurto(prox.c.julga)}</b>, ${prox.c.faltam === 0 ? 'hoje' : `em ${plural(prox.c.faltam, 'dia', 'dias')}`}` : ''}</p><span class="folga"></span>
    <p class="nota" title="Vale a melhor rede do perfil, na mediana de views por vídeo dos 7 dias antes do julgamento. Flop também exige nenhum vídeo acima de ${num(R.pico)} e não ter crescido sobre a semana anterior. Vingou também vale com ${R.estouros} vídeos acima de ${num(R.estouro)}.">Régua: flop abaixo de ${num(R.flop)} views por vídeo · vingou com ${num(R.vingou)} ou mais</p>`;
  alvo.className = 'perfis-tira rolaX'; alvo.removeAttribute('style');
  alvo.innerHTML = [...julgar, ...vivos.filter(x => x.c.estado !== 'julgar'), ...L.filter(x => x.c.estado === 'flop')].map(x => cartaoPerfil(x.pf)).join('') || '<div class="vazio grande"><p><b>Nenhum perfil ainda.</b></p></div>';
}
function videoPerfil(p, maxV) {
  const e = est(p), f = fase(p), x = metrDe(p), ar = p.redes.some(r => st(p, r) === 'no_ar');
  return `<button class="vid ${f}${p.longo ? ' longo' : ''}${brilha(p.id)}" data-id="${esc(p.id)}" title="${esc(p.titulo)}" aria-label="${esc(`${nomePost(p)}, ${p.titulo}, ${diaLongo(e.data)} às ${e.hora}, ${FASE[f]}${x.tem ? `, ${num(x.views)} views` : ''}`)}">
    <span class="vid-capa">${capa(p)}<i class="vid-n">${p.n}</i></span>
    <span class="vid-txt">${x.tem ? `<b>${numCurto(x.views)}</b><small>views · ${pct(x.eng)} eng.</small>` : ar ? '<b>–</b><small>sem números ainda</small>' : `<b class="vid-quando">${dm(e.data)}</b><small>${esc(e.hora)} · ${FASE[f].toLowerCase()}</small>`}</span>
    <span class="vid-barra"><i style="width:${x.tem ? Math.max(2, x.views / maxV * 100).toFixed(1) : 0}%"></i></span></button>`;
}
function desenhaPerfil(alvo, barra) {
  const pf = perfil(perfilAberto), c = cicloDe(pf.slug), G = reguaDe(c), m = melhorRede(G), T = totaisDe(pf.slug), v = validade(c), R = D.regua, vd = c.v?.veredito || null;
  const P = D.posts.filter(p => p.slug === pf.slug).sort(porHora), maxV = Math.max(1, ...P.map(p => metrDe(p).views));
  const bv = (k, rot, tit) => `<button data-veredito="${k}" class="v-${k}" aria-pressed="${vd === k}" title="${tit}"${k === 'morno' && vd === 'morno' && c.estado === 'julgar' ? ' disabled' : ''}>${rot}</button>`;
  barra.innerHTML = `<a class="pilula" href="#perfis">‹ Todos os perfis</a><div class="filtros rolaX" role="group" aria-label="Trocar de perfil">${D.perfis.map(x => `<a href="#perfis/${esc(x.slug)}"${x.slug === pf.slug ? ' aria-current="true"' : ''}><i style="background:${esc(x.cor)}"></i>${esc(x.nome)}</a>`).join('')}</div><span class="folga"></span>
    ${c.longo || c.estado === 'antes' ? '' : `<span class="nota fixo">Veredito</span><div class="tres veredito" role="group" aria-label="Veredito do perfil">${bv('vingou', 'Vingou', 'Passou na prova: segue e ganha kit completo')}${bv('morno', 'Morno', `Mais ${R.prova} dias de prova com formato trocado. Só vale uma vez`)}${bv('flop', 'Flop', `Para de produzir e congela. Apagar só depois de ${R.congela} dias parado`)}</div>`}`;
  const kpi = (rot, val, sub = '') => `<div class="kpi"><small>${rot}</small><strong>${val}</strong>${sub ? `<span class="nota">${sub}</span>` : ''}</div>`;
  const fato = (dt, dd, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><dt>${dt}</dt><dd>${dd}</dd></div>`;
  const contas = [...new Set(P.flatMap(p => p.redes))].map(r => { const k = contaDe(pf.slug, r); return `<span class="conta-p${k ? '' : ' falta'}" title="${esc(REDE[r])}: ${k ? esc(k.nome) : 'conta não ligada'}">${NO[r]}${k ? '' : ' não ligada'}</span>`; }).join('');
  const linhaRede = x => `<div class="rede-r"><div class="rede-r-cab"><b>${GRUPO[x.g]}</b>${x.zona ? `<span class="fase c-${x.zona}">${ZONA[x.zona]}${x.parcial ? ' até agora' : ''}</span>` : ''}<span class="n">${x.med != null ? num(Math.round(x.med)) : '–'}<small> mediana</small></span></div>
      ${c.longo ? '' : barraRegua(x, false)}<p class="nota" title="${x.n ? `${plural(x.n, 'vídeo', 'vídeos')} com números. Melhor vídeo: ${num(x.pico)} views. Total: ${num(x.views)} views. Engajamento: ${pct(x.eng)}` : ''}">${x.n ? `${plural(x.n, 'vídeo', 'vídeos')} · melhor ${numCurto(x.pico)} · total ${numCurto(x.views)} · eng. ${pct(x.eng)}${x.medA != null ? ` · antes ${numCurto(Math.round(x.medA))}` : ''}` : 'sem números ainda'}</p></div>`;
  alvo.className = `pd c-${c.estado}`; alvo.style.setProperty('--cor', pf.cor);
  alvo.innerHTML = `
    <section class="painel pd-ciclo"><div class="pd-quem">${foto(pf, 'foto grande')}<div><h2>${esc(pf.nome)}</h2><small>${esc(pf.arroba || '')}</small><span class="fase c-${c.estado}">${CICLO[c.estado]}</span></div></div>
      <div class="pd-corpo"><div class="cp-validade grande"><strong>${v.n}</strong><span>${v.t}${v.s ? `<small>${esc(v.s)}</small>` : ''}</span></div><div class="cp-prazo">${prazo(c)}</div>
<p class="leitura">${esc(textoRegua(c, G))}${c.longo || c.estado === 'antes' ? '' : ' <span class="nota">O veredito é só um registro: não mexe nos posts agendados.</span>'}</p>
      <dl class="fatos">${fato(c.estado === 'antes' ? 'Estreia' : 'Nasceu', c.nasc ? diaLongo(c.nasc) : '–')}${fato(c.longo ? 'Julgamento' : 'Validade', c.julga ? `${diaLongo(c.julga)}${c.estado === 'morno' ? ' (segunda prova)' : ''}` : '–')}${c.estado === 'flop' ? fato('Apagar', `só a partir de ${dm(c.apaga)}, com o seu ok`) : ''}${fato('Vídeos', `${c.noAr} no ar de ${c.total}`)}${fato('Estoque', esc(estoqueTxt(c)), estoqueCurto(c) ? 'curto' : '')}${fato('Próximo', c.prox ? `${diaCurto(est(c.prox).data)} às ${esc(est(c.prox).hora)}, vídeo ${c.prox.n}` : 'nada agendado')}${fato('Contas', contas || '–')}</dl></div></section>
    <div class="kpis pd-kpis">${kpi('Views', T.n ? numCurto(T.views) : '–', T.n ? `em ${plural(T.n, 'vídeo', 'vídeos')}` : 'sem números ainda')}${kpi('Mediana', m ? numCurto(Math.round(m.med)) : '–', m ? `views por vídeo no ${GRUPO[m.g]}` : 'views por vídeo')}${kpi('Engajamento', pct(T.n ? T.eng : null), 'interações a cada 100 views')}${kpi('Curtidas', T.n ? numCurto(T.curtidas) : '–', T.n ? `${num(T.comentarios)} coment. · ${num(T.compartilhamentos)} compart.` : '')}${kpi(T.seg != null ? 'Seguidores ganhos' : 'Salvos', T.n ? (T.seg != null ? '+' + numCurto(T.seg) : numCurto(T.salvos)) : '–', T.seg != null ? 'vindos dos vídeos' : '')}${kpi('Tempo médio', T.tempo != null ? `${T.tempo.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : '–', T.tempo != null ? 'assistido por vídeo' : 'a rede ainda não informou')}</div>
    <section class="painel pd-graf"><header><h3>Views somadas, dia a dia</h3><span class="nota">uma foto por dia</span></header><div class="graf" id="graf-caixa"></div></section>
    <section class="painel pd-regua"><header><h3>${c.longo ? 'Por rede' : 'Régua por rede'}</h3><span class="nota">mediana de views por vídeo</span></header><div class="redes-r">${G.map(linhaRede).join('') || '<p class="graf-espera">Nenhuma rede neste perfil.</p>'}${c.longo || !G.length ? '' : rotRegua()}</div></section>
    <section class="painel pd-vids"><header><h3>Vídeos</h3><span class="nota">${plural(P.length, 'vídeo', 'vídeos')}, do primeiro ao último · a barra compara as views</span></header><div class="vids rolaX" id="pd-vids">${P.map(p => videoPerfil(p, maxV)).join('') || '<p class="graf-espera">Nenhum vídeo no calendário.</p>'}</div></section>`;
  // o grafico e a tira de videos sao medidos depois de o quadro existir, para caberem exatos
  grafPts = serieViews(pf.slug, 'todas'); const cg = $('#graf-caixa'), rg = cg.getBoundingClientRect();
  cg.innerHTML = grafPts.length >= 2 ? grafico(grafPts, Math.max(260, Math.round(rg.width)), Math.max(120, Math.round(rg.height))) : `<p class="graf-espera" style="height:100%">O gráfico aparece quando houver dois dias de números guardados.${grafPts.length ? ` A primeira foto é de ${dm(grafPts[0].dia)}.` : ''}</p>`;
  const tv = $('#pd-vids'), nl = 1, h = (tv.clientHeight - (nl - 1) * 8) / nl - 48;      // no celular os videos vao em duas linhas
  const vw = Math.max(54, Math.round(h * (c.longo ? 16 / 9 : 9 / 16))); tv.style.setProperty('--vw', `${vw}px`); tv.classList.toggle('justo', vw < 86);
  $('#perfis-barra [aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (desenhaPerfil.de !== pf.slug) { desenhaPerfil.de = pf.slug; const a = $('.vid:not(.no_ar)', tv); if (a) tv.scrollLeft = Math.max(0, a.getBoundingClientRect().left - tv.getBoundingClientRect().left + tv.scrollLeft + 2 * a.offsetWidth + 8 - tv.clientWidth); }      // corre so o bastante para mostrar os dois proximos else tv.scrollLeft = desenhaPerfil.rola || 0;
  tv.onscroll = () => { desenhaPerfil.rola = tv.scrollLeft; };
  ligaGrafico();
}
async function veredita(slug, v) {
  const antes = (D.ciclo || {})[slug] || null, novo = antes?.veredito === v ? null : v, poe = j => { D.ciclo = j.ciclo; D.regua = j.regua; };
  try {
    poe(await manda('/api/ciclo', { slug, veredito: novo }));
    avisa(novo ? `${perfil(slug).nome}: ${ZONA[novo].toLowerCase()} registrado` : 'Veredito retirado', { desfazer: async () => { try { poe(await manda('/api/ciclo', { slug, veredito: antes ? antes.veredito : null, em: antes?.em })); avisa('Desfeito'); } catch (e) { avisa('Não desfez. ' + e.message, { erro: true }); } desenha(); } });
  } catch (e) { avisa('Não deu para registrar o veredito. ' + e.message, { erro: true }); }
  desenha();
}

// ---------- atividade ----------
const TIPO = { publicado: 'No ar', rascunho: 'Rascunho', erro: 'Erro', conta: 'Conta', perfil: 'Perfil' };
function desenhaAtividade() {
  const L = D.log;
  $('#atividade').innerHTML = L.length ? L.map(l => { const p = l.id && post(l.id); const t = Date.parse(l.quando);
    return `<li class="ev ${esc(l.tipo)}"><time datetime="${esc(l.quando)}" title="${dm(isoSP(t))} às ${horaSP(t)}">${esc(relativo(t))}</time><span class="tipo t-${esc(l.tipo)}">${TIPO[l.tipo] || esc(l.tipo)}</span>
      <span class="ev-txt">${p ? `<button class="texto" data-id="${esc(p.id)}">${esc(nomePost(p))}</button>${l.rede ? ` no ${NO[l.rede] || APP[l.rede] || esc(l.rede)}` : ''}: ` : l.rede && APP[l.rede] ? `${APP[l.rede]}: ` : ''}${esc(l.msg)}${l.link ? ` <a href="${esc(l.link)}" target="_blank" rel="noopener noreferrer">Ver post</a>` : ''}</span></li>`; }).join('')
    : '<li class="vazio"><p>Nada por aqui ainda. Quando o robô publicar, der erro ou uma conta for ligada, aparece aqui.</p></li>';
}

// ---------- gaveta de um post ----------
function blocoRede(p, r) {
  const e = est(p), s = st(p, r), c = contaDe(p.slug, r), k = `${p.id}:${r}`, quandoTxt = `${dm(e.data)} às ${e.hora}`, ms = quando(p) - agora();
  const tres = `<div class="tres" role="group" aria-label="Marcar ${REDE[r]} à mão">${Object.keys(PASSO).map(x => `<button class="${x}" data-rede="${r}" data-passo="${x}" aria-pressed="${s === x}" ${e.aprovado ? '' : 'disabled'}>${PASSO[x]}</button>`).join('')}</div>`;
  const pub = (rot = 'Publicar agora') => confirma['pub:' + k] ? `<button class="botao cheio" data-publicar="${r}">Toque de novo para publicar no ${NO[r]}</button>` : `<button class="botao" data-publicar="${r}" ${e.aprovado && p.video ? '' : 'disabled'}>${rot}</button>`;
  const mao = aberto => `<details class="mao"${aberto ? ' open' : ''}><summary>Marcar à mão</summary>${tres}</details>`;
  let corpo = '';
  if (s === 'enviando') corpo = `<p class="explica">O robô está publicando agora. Leva alguns minutos; a página avisa quando terminar.</p>`;
  else if (s === 'erro') corpo = `<p class="msg-erro">${esc(e.erros[r] || 'A rede recusou sem dizer o motivo.')}</p>${c ? pub('Tentar de novo') : ''}${mao(!c)}`;
  else if (s === 'rascunho') corpo = `<p class="explica">Está na caixa de entrada do TikTok. Abra o app, confira e publique por lá. Depois toque em Já publiquei.</p><button class="botao cheio" data-rede="${r}" data-passo="no_ar">Já publiquei</button>`;
  else if (s === 'no_ar') {
    const m = e.metricas[r] || {};
    corpo = `<div class="campo"><label for="lk-${r}">Endereço do post</label><div class="com-botao"><input id="lk-${r}" type="url" inputmode="url" placeholder="https://…" data-link="${r}" value="${esc(e.links[r] || '')}">${e.links[r] ? `<a class="botao curto" href="${esc(e.links[r])}" target="_blank" rel="noopener noreferrer">Abrir</a>` : ''}</div></div>
      ${m.fonte === 'buffer' ? `<dl class="numeros-rede">${[['views', 'Views'], ['curtidas', 'Curtidas'], ['comentarios', 'Comentários'], ['compartilhamentos', 'Compartilhamentos'], ['salvos', 'Salvos'], ['alcance', 'Alcance'], ['tempo_medio', 'Tempo médio (s)']].filter(([k]) => m[k] != null).map(([k, t]) => `<div><dt>${t}</dt><dd>${num(m[k])}</dd></div>`).join('')}</dl><p class="nota">Do Buffer, atualizado ${esc(relativo(Date.parse(m.em)))}.</p>`
        : `<div class="metricas">${Object.keys(METR).map(x => `<label>${METR[x]}<input type="number" min="0" step="1" inputmode="numeric" data-metr="${r}" data-campo="${x}" value="${m[x] ?? ''}" placeholder="0"></label>`).join('')}</div>${m.em ? `<p class="nota">Números anotados ${esc(relativo(Date.parse(m.em)))}.</p>` : `<p class="nota">${c && c.via === 'buffer' ? 'O Buffer ainda não trouxe os números deste post. Eles aparecem aqui sozinhos.' : ''}</p>`}`}${mao(false)}`;
  } else if (c) {
    let txt;
    if (!p.video) txt = 'Este vídeo não está no painel (passa de 25 MB), então o robô não consegue enviar. Suba à mão e marque abaixo.';
    else if (!c.auto) txt = `A conta ${c.nome} está ligada, mas publicar sozinho está desligado. Publique agora ou agende à mão.`;
    else if (s === 'agendado') txt = ((e.etapas || {})[r] || {}).video ? `Agendado no próprio YouTube para ${quandoTxt}. Aparece no YouTube Studio como programado e o YouTube publica sozinho. Para mudar o dia ou a hora, mude por lá.` : ((e.etapas || {})[r] || {}).post ? `Agendado no Buffer para ${quandoTxt}. Aparece no calendário do Buffer. Se você mudar o dia ou a hora aqui, o robô troca lá.` : `Você marcou como agendado à mão. O robô não mexe nesta rede.`;
    else if (!e.aprovado) txt = `Depois do seu ok, o robô publica em ${quandoTxt}.`;
    else if (ms < -6 * HORA) txt = 'Passou mais de 6 horas da hora marcada, então o robô não publica mais sozinho. Publique agora ou escolha outro dia.';
    else if (ms <= 0) txt = 'Já passou da hora. O robô publica na próxima conferida, em até 1 hora.';
    else if (!c.via && c.rede === 'youtube' && ms > 10 * 60000) txt = `O robô sobe o vídeo para o YouTube na próxima conferida, em até 1 hora, já programado para ${quandoTxt}.`;
    else if (c.via === 'buffer' && ms > 10 * 60000) txt = `O robô agenda no Buffer na próxima conferida, em até 1 hora, para sair em ${quandoTxt}.`;
    else txt = `O robô publica em ${quandoTxt}${c.via === 'buffer' ? ', pelo Buffer' : r === 'tiktok' ? (c.modo === 'direto' ? ', direto (sai privado até a auditoria do TikTok)' : ', como rascunho na caixa de entrada do TikTok') : ''}.`;
    corpo = `<p class="explica${c.auto && p.video && s === 'a_fazer' ? ' robo-vai' : ''}">${esc(txt)}</p>${s === 'a_fazer' ? pub() : ''}${mao(s !== 'a_fazer' || !c.auto || !p.video)}`;
  } else corpo = `${tres}<p class="nota">Sem conta ligada: agende no app da rede e marque aqui. <a href="#contas">Ligar a conta</a> para o robô publicar sozinho.</p>`;
  return `<div class="rede" data-bloco="${r}"><div class="rede-cab"><b>${REDE[r]}</b><span class="st st-${s}">${STATUS[s]}</span>${c ? `<small>${esc(c.nome)}</small>` : ''}</div>${corpo}</div>`;
}
function desenhaGaveta(vivo) {
  const g = $('#gaveta'), p = aberto && post(aberto); $('#veu').hidden = g.hidden = !p; document.body.classList.toggle('travado', !!p);
  if (!p) { delete g.dataset.id; return; }
  const ativo = document.activeElement;
  if (vivo && g.contains(ativo) && /^(INPUT|TEXTAREA|SELECT)$/.test(ativo.tagName)) return;     // nao atrapalha quem esta digitando
  const e = est(p), f = fase(p), pf = perfil(p.slug), nomeArq = `${pf.nome} ${String(p.n).padStart(2, '0')} - ${p.titulo}`.replace(/[\\/:*?"<>|]/g, '');
  const texto = (p.legenda + '\n\n' + p.hashtags).trim(), mesmo = g.dataset.id === p.id, vid = mesmo ? $('video', g) : null;
  const lista = [...D.posts].sort(porHora), i = lista.indexOf(p);
  g.style.setProperty('--cor', pf.cor); g.dataset.id = p.id; g.setAttribute('aria-label', `${nomePost(p)}: ${p.titulo}`); g.classList.toggle('longo', !!p.longo);
  const mesaAntes = $('.mesa', g), rolaX = mesmo && mesaAntes ? mesaAntes.scrollLeft : 0, rolaY = mesmo && mesaAntes ? mesaAntes.scrollTop : 0;
  const campoTitulo = p.titulo_video ? `<div class="campo"><h3>Título do vídeo</h3><div class="bloco curto">${esc(p.titulo_video)}</div><button class="botao curto" data-copia="${esc(p.titulo_video)}">Copiar título</button></div>` : '';
  const campoObs = `<div class="campo cresce"><label for="c-obs">Anotações</label><textarea id="c-obs" placeholder="Algo para lembrar sobre este post">${esc(e.obs)}</textarea></div>`;
  g.innerHTML = `
    <div class="cab"><small>${esc(pf.nome)} ${p.n} ${chip(f)}</small><h2>${esc(p.titulo)}</h2>
      <div class="cab-botoes"><button class="redondo" data-vai="-1" aria-label="Post anterior" ${i > 0 ? '' : 'disabled'}>‹</button><button class="redondo" data-vai="1" aria-label="Post seguinte" ${i < lista.length - 1 ? '' : 'disabled'}>›</button><button class="fechar redondo" aria-label="Fechar">×</button></div></div>
    <div class="mesa rolaX">
      <div class="${p.longo ? 'coluna' : 'tela'}"><div class="video-lugar"></div>${p.longo ? campoTitulo : ''}</div>
      <div class="coluna">
        <button class="botao ${e.aprovado ? '' : 'cheio'}" data-acao="aprovar">${e.aprovado ? 'Tirar aprovação' : 'Aprovar este vídeo'}</button>
        <div class="par"><div class="campo"><label for="c-data">Dia</label><input id="c-data" type="date" value="${esc(e.data)}"></div><div class="campo"><label for="c-hora">Hora</label><input id="c-hora" type="time" value="${esc(e.hora)}"></div></div>
        <div class="par">${p.video ? `<a class="botao curto" href="/m/${esc(p.id)}.mp4" download="${esc(nomeArq)}.mp4">Baixar vídeo</a>` : `<span class="nota">Vídeo fora do painel.</span>`}<a class="botao curto" href="/m/${esc(p.id)}.png" download="${esc(nomeArq)} capa.png">Baixar ${p.longo ? 'miniatura' : 'capa'}</a></div>
        ${campoObs}
      </div>
      <div class="coluna redes"><h3>Onde postar</h3>${e.aprovado ? '' : '<p class="dica">Aprove o vídeo para liberar as redes.</p>'}${p.redes.map(r => blocoRede(p, r)).join('')}</div>
      <div class="coluna">
        ${p.longo ? '' : campoTitulo}
        <div class="campo cresce"><h3>${p.longo ? 'Descrição' : 'Legenda'} com hashtags</h3><div class="bloco">${esc(texto)}</div><button class="botao curto" data-copia="${esc(texto)}">Copiar ${p.longo ? 'descrição' : 'legenda'}</button></div>
        <div class="campo cresce"><h3>Comentário para fixar depois que for ao ar</h3><div class="bloco">${esc(p.fixado)}</div><button class="botao curto" data-copia="${esc(p.fixado)}">Copiar comentário</button></div>
      </div>
    </div>`;
  const lugar = $('.video-lugar', g);
  if (vid) lugar.replaceWith(vid);
  else if (p.video) { const v = document.createElement('video'); Object.assign(v, { controls: true, preload: 'metadata', poster: `/m/${p.id}.jpg`, src: `/m/${p.id}.mp4` }); v.setAttribute('playsinline', ''); lugar.replaceWith(v); }
  else { const im = document.createElement('img'); im.className = 'mini'; im.src = `/m/${p.id}.jpg`; im.alt = ''; lugar.replaceWith(im); }
  const ms = $('.mesa', g); ms.scrollLeft = rolaX; ms.scrollTop = rolaY;
}
function abre(id, origem) { voltaFoco = origem || document.activeElement; aberto = id; desenhaGaveta(); $('#gaveta .fechar')?.focus({ preventScroll: true }); }
function fecha() { $('#gaveta video')?.pause(); aberto = null; desenhaGaveta(); const v = voltaFoco; voltaFoco = null; if (v && document.contains(v)) v.focus({ preventScroll: true }); }
function anda(passo) { const lista = [...D.posts].sort(porHora), i = lista.findIndex(p => p.id === aberto), n = lista[i + passo]; if (n) { $('#gaveta video')?.pause(); aberto = n.id; desenhaGaveta(); } }
async function publicar(r) {
  const p = post(aberto), k = `${p.id}:${r}`;
  if (!confirma['pub:' + k]) { confirma['pub:' + k] = true; desenhaGaveta(); $(`#gaveta [data-publicar="${r}"]`)?.focus(); setTimeout(() => { if (confirma['pub:' + k]) { delete confirma['pub:' + k]; desenhaGaveta(true); } }, 6000); return; }
  delete confirma['pub:' + k];
  const b = $(`#gaveta [data-publicar="${r}"]`); if (b) { b.disabled = true; b.textContent = `Publicando no ${NO[r]}…`; }
  avisa(`Mandando para o ${NO[r]}. Pode levar até meio minuto.`, { tempo: 30000 });
  try {
    await manda('/api/publicar', { id: p.id, rede: r }); marca([p.id]); const s = st(p, r);
    if (s === 'no_ar') avisa(`${nomePost(p)} foi ao ar no ${NO[r]}`);
    else if (s === 'rascunho') avisa('Chegou na caixa de entrada do TikTok. Publique pelo app.', { tempo: 5000 });
    else if (s === 'enviando') avisa(`O ${NO[r]} está processando. O robô confere de novo em até 1 hora.`, { tempo: 5000 });
    else if (s === 'erro') avisa(`Não publicou. ${est(p).erros[r] || ''}`, { erro: true, tempo: 8000 });
  } catch (e) { avisa('Não publicou. ' + e.message, { erro: true }); }
  desenha();
}

// ---------- telas ----------
function desenha(vivo = false) {
  if (!D) return;
  const ativo = document.activeElement, chave = seletor(ativo), valor = ativo && 'value' in ativo && /^(INPUT|TEXTAREA)$/.test(ativo.tagName) ? ativo.value : null;
  $$('.abas a').forEach(a => a.dataset.aba === aba ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  ABAS.forEach(v => { $('#v-' + v).hidden = v !== aba; });
  const erros = D.posts.filter(p => fase(p) === 'erro').length, contaErr = D.contas.filter(c => c.erro).length;
  const sf = $('#selo-fila'); sf.hidden = !erros; sf.textContent = erros; sf.title = plural(erros, 'post com erro', 'posts com erro');
  const nj = D.perfis.filter(pf => cicloDe(pf.slug).estado === 'julgar').length, sp = $('#selo-perfis'); sp.hidden = !nj; sp.textContent = nj; sp.title = plural(nj, 'perfil para julgar', 'perfis para julgar');
  const sc = $('#selo-contas'); sc.hidden = !contaErr; sc.textContent = contaErr; sc.title = plural(contaErr, 'conta com erro', 'contas com erro');
  const tit = aba === 'perfis' && perfilAberto ? perfil(perfilAberto).nome : TITULO[aba];
  $('#titulo').textContent = tit; document.title = `${tit} · Agenda de postagem`;
  if (aba === 'semana') { desenhaResumo(); desenhaFerramentas(); desenhaGrade(); }
  else { $('#frase').textContent = ''; }
  if (aba !== 'semana') { $('#barra-sel').hidden = true; document.body.classList.remove('com-barra'); }
  if (aba === 'perfis') desenhaPerfis();
  if (aba === 'mes') desenhaMes();
  if (aba === 'fila') desenhaFila();
  if (aba === 'contas') desenhaContas();
  if (aba === 'numeros') desenhaNumeros();
  if (aba === 'atividade') desenhaAtividade();
  desenhaGaveta(vivo); tique();
  if (chave && ativo !== document.activeElement && !document.contains(ativo)) { const n = $(chave); if (n) { n.focus({ preventScroll: true }); if (valor != null && 'value' in n && n.value !== valor) n.value = valor; } }
}
function seletor(el) {
  if (!el || el === document.body) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  const d = [...el.attributes].filter(a => a.name.startsWith('data-') && a.name !== 'data-txt').map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  return d ? el.tagName.toLowerCase() + d : null;
}
function rota() {
  const [caminho, q] = location.hash.slice(1).split('?'), [nome, sub] = caminho.split('/'), novo = ABAS.includes(nome) ? nome : 'semana';
  perfilAberto = novo === 'perfis' && sub && D.perfis.some(p => p.slug === sub) ? sub : null;
  if (nome === 'contas' && q) {
    const sp = new URLSearchParams(q); retornoContas = sp.get('erro') ? { erro: sp.get('erro') } : sp.get('ok') ? { ok: sp.get('ok') } : null;
    if (retornoContas) avisa(retornoContas.erro ? 'A conta não foi ligada.' : `${retornoContas.ok} ligada`, { erro: !!retornoContas.erro });
    history.replaceState(null, '', '#contas');
  }
  const trocou = novo !== aba; aba = novo;
  if (trocou && modoSel) { modoSel = false; sel.clear(); }
  desenha();
  if (trocou) { window.scrollTo(0, 0); }
}
window.addEventListener('hashchange', rota);
const vaiAba = nome => { if (location.hash.split('?')[0] !== '#' + nome) location.hash = nome; };

// ---------- gestos ----------
document.addEventListener('click', async ev => {
  const t = ev.target.closest('button, a, #veu'); if (!t) return;
  if (t.matches('a[href^="#"]')) return;                                  // a rota cuida
  if (t.id === 'antes') { seg = mais(seg, -7); return desenha(); }
  if (t.id === 'depois') { seg = mais(seg, 7); return desenha(); }
  if (t.id === 'hoje') { seg = segunda(dia(hojeSP())); return desenha(); }
  if (t.id === 'mes-antes' || t.id === 'mes-depois') { mesAtual = new Date(mesAtual.getFullYear(), mesAtual.getMonth() + (t.id === 'mes-antes' ? -1 : 1), 1); diaMes = null; return desenha(); }
  if (t.id === 'mes-hoje') { const h = dia(hojeSP()); mesAtual = new Date(h.getFullYear(), h.getMonth(), 1); diaMes = null; return desenha(); }
  if (t.dataset.diames) { diaMes = t.dataset.diames; return desenha(); }
  if (t.dataset.agdia) { diaAg = t.dataset.agdia; return desenha(); }
  if (t.id === 'aprovar') return aprovar(daSemana(false).filter(p => fase(p) === 'pronto').map(p => p.id), true);   // os que o botao conta: da semana na tela, ainda sem ok
  if (t.id === 'abre-ajuda') return ajuda(true);
  if (t.dataset.fecha === 'ajuda') return ajuda(false);
  if (t.id === 'desfazer') { const f = avisa.desfazer; $('#aviso').hidden = true; avisa.desfazer = null; if (f) await f(); return; }
  if (t.dataset.f) { filtro = filtro === t.dataset.f ? 'todos' : t.dataset.f; return desenha(); }                    // tocar no nome do perfil mostra so ele; tocar de novo volta todos
  if (t.id === 'tema' || t.dataset.acao === 'tema') { const claro = document.documentElement.dataset.tema !== 'claro'; if (claro) document.documentElement.dataset.tema = 'claro'; else delete document.documentElement.dataset.tema; try { localStorage.setItem('tema', claro ? 'claro' : 'escuro'); } catch { /* sem armazenamento */ } $('meta[name="theme-color"]').content = claro ? '#E3E7ED' : '#0F1115'; return desenha(); }
  if (t.dataset.npag) { nPag = Math.max(0, nPag + +t.dataset.npag); return desenha(); }
  if (t.dataset.fase) { faseF = faseF === t.dataset.fase ? 'todas' : t.dataset.fase; return desenha(); }
  if (t.id === 'selecionar') return alternaSel();
  if (t.dataset.lote) return lote(t.dataset.lote);
  if (t.dataset.acao === 'limpar') { filtro = 'todos'; faseF = 'todas'; busca = ''; $('#busca').value = ''; return desenha(); }
  if (t.dataset.acao === 'fecha-volta') { retornoContas = null; return desenha(); }
  if (t.dataset.ordem) { const k = t.dataset.ordem; ordem = { col: k, dir: ordem.col === k ? -ordem.dir : (k === 'post' || k === 'data' ? 1 : -1) }; return desenha(); }
  if (t.dataset.aprova) return aprovar([t.dataset.aprova], true);
  if (t.dataset.buffer) return buscaBuffer(t.dataset.buffer);
  if (t.dataset.veredito && perfilAberto) return veredita(perfilAberto, t.dataset.veredito);
  if (t.dataset.acao === 'metricas') return buscaMetricas();
  if (t.dataset.nperfil) { nPerfil = t.dataset.nperfil; return desenha(); }
  if (t.dataset.nrede) { nRede = t.dataset.nrede; return desenha(); }
  if (t.dataset.conta) return mexeConta(t.dataset.conta, t.dataset.op, t.dataset.valor);
  if ((t.classList.contains('post') || t.classList.contains('ag-item')) && modoSel) { const id = t.dataset.id; sel.has(id) ? sel.delete(id) : sel.add(id); return desenha(); }
  if (t.dataset.id && !t.closest('#gaveta')) return abre(t.dataset.id, t);
  if (t.dataset.id && t.closest('#gaveta')) { aberto = t.dataset.id; return desenhaGaveta(); }
  if (t.id === 'veu' || t.classList.contains('fechar') && t.closest('#gaveta')) return fecha();
  if (t.dataset.vai) return anda(+t.dataset.vai);
  if (t.dataset.acao === 'aprovar') { const p = post(aberto), sim = !est(p).aprovado; return aprovar([p.id], sim); }
  if (t.dataset.publicar) return publicar(t.dataset.publicar);
  if (t.dataset.rede) { const r = t.dataset.rede, antes = st(post(aberto), r), id = aberto; if (antes === t.dataset.passo) return;
    return muda(id, { redes: { [r]: t.dataset.passo } }, `${REDE[r]}: ${(t.dataset.passo === 'no_ar' ? 'no ar' : PASSO[t.dataset.passo].toLowerCase())}`, ['a_fazer', 'agendado', 'no_ar'].includes(antes) ? () => muda(id, { redes: { [r]: antes } }, 'Desfeito') : null); }
  if (t.dataset.copia != null) {
    try { await navigator.clipboard.writeText(t.dataset.copia); const antes = t.textContent; t.textContent = 'Copiado'; t.classList.add('feito'); setTimeout(() => { t.textContent = antes; t.classList.remove('feito'); }, 1500); }
    catch { avisa('O navegador não deixou copiar. Selecione o texto e copie à mão.', { erro: true }); }
  }
});
document.addEventListener('change', ev => {
  const t = ev.target;
  if (!aberto || !t.closest('#gaveta')) return;
  const id = aberto, e = est(post(id));
  if (t.id === 'c-data' && t.value) { const a = e.data; return muda(id, { data: t.value }, `Foi para ${dm(t.value)}`, () => muda(id, { data: a }, 'Dia de volta')); }
  if (t.id === 'c-hora' && t.value) { const a = e.hora; return muda(id, { hora: t.value }, `Hora: ${t.value}`, () => muda(id, { hora: a }, 'Hora de volta')); }
  if (t.id === 'c-obs') return muda(id, { obs: t.value }, 'Anotação salva');
  if (t.dataset.link) { if (t.value && !/^https:\/\/\S+$/.test(t.value)) return avisa('O endereço precisa começar com https://', { erro: true }); return muda(id, { links: { [t.dataset.link]: t.value } }, 'Endereço salvo'); }
  if (t.dataset.metr) {
    const r = t.dataset.metr, m = {}; $$(`#gaveta [data-metr="${r}"]`).forEach(x => { if (x.value !== '') m[x.dataset.campo] = Math.max(0, Math.round(+x.value)); });
    return muda(id, { metricas: { [r]: m } }, 'Números salvos');
  }
});
let tBusca;
$('#busca').addEventListener('input', ev => { clearTimeout(tBusca); tBusca = setTimeout(() => { busca = sem(ev.target.value.trim()); desenha(); }, 120); });

// ---------- a roda do mouse corre para o lado onde a tela corre para o lado; e o pe mostra o post sob o ponteiro ----------
document.addEventListener('wheel', ev => {
  const el = ev.target.closest?.('.rolaX'); if (!el || ev.ctrlKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY) || el.scrollWidth <= el.clientWidth + 1) return;
  const sobe = ev.target.closest?.('.coluna.redes, .ver-tabela[open], textarea'); if (sobe && sobe.scrollHeight > sobe.clientHeight + 1) return;      // dentro de um bloco que rola por conta propria
  el.scrollLeft += ev.deltaY; ev.preventDefault();
}, { passive: false });
function inspeciona(id) {
  const el = $('#inspetor'), p = id && D && post(id); if (el.dataset.id === (p ? p.id : '')) return; el.dataset.id = p ? p.id : '';
  if (!p) { el.textContent = ''; return; }
  const e = est(p), pf = perfil(p.slug);
  el.innerHTML = `<i style="--cor:${esc(pf.cor)}"></i><b>${esc(nomePost(p))}</b><span>${esc(p.titulo)} · ${diaSem(e.data)} ${dm(e.data)} às ${esc(e.hora)}</span>${chip(fase(p))}${siglas(p)}`;
}
document.addEventListener('pointerover', ev => { const c = ev.target.closest?.('#conteudo [data-id]'); inspeciona(c ? c.dataset.id : null); });
document.addEventListener('focusin', ev => { const c = ev.target.closest?.('#conteudo [data-id]'); inspeciona(c ? c.dataset.id : null); });
let tJanela, largAntes = innerWidth; addEventListener('resize', () => { clearTimeout(tJanela); tJanela = setTimeout(() => { if (estreito.matches && innerWidth === largAntes) return; largAntes = innerWidth; if (aba === 'numeros' || aba === 'perfis') desenha(); }, 160); });

// ---------- selecao de varios ----------
function alternaSel(forca) { modoSel = forca ?? !modoSel; if (!modoSel) sel.clear(); desenha(); }
async function lote(acao) {
  if (acao === 'sair') return alternaSel(false);
  if (acao === 'todos') { const vis = daSemana().map(p => p.id), tudo = vis.every(id => sel.has(id)); vis.forEach(id => tudo ? sel.delete(id) : sel.add(id)); return desenha(); }
  const ids = [...sel]; if (!ids.length) return;
  if (acao === 'aprovar') return aprovar(ids.filter(id => !est(post(id)).aprovado).length ? ids.filter(id => !est(post(id)).aprovado) : ids, true);
  if (acao === 'desaprovar') return aprovar(ids.filter(id => est(post(id)).aprovado), false);
  if (acao === 'adiar') return moverPara(ids, d => maisIso(d, 1), `${plural(ids.length, 'post adiado', 'posts adiados')} 1 dia`);
  if (acao === 'adiantar') return moverPara(ids, d => maisIso(d, -1), `${plural(ids.length, 'post adiantado', 'posts adiantados')} 1 dia`);
}

// ---------- arrastar um cartao para outro dia (no computador) ----------
document.addEventListener('dragstart', ev => { const c = ev.target.closest?.('.post[draggable="true"]'); if (!c) return; arrastando = c.dataset.id; ev.dataTransfer.setData('text/plain', arrastando); ev.dataTransfer.effectAllowed = 'move'; c.classList.add('arrastado'); $('#grade').classList.add('arrastando'); });
document.addEventListener('dragend', () => { arrastando = null; $$('.arrastado').forEach(x => x.classList.remove('arrastado')); $$('.casa.alvo').forEach(x => x.classList.remove('alvo')); $('#grade').classList.remove('arrastando'); });
document.addEventListener('dragover', ev => { const c = ev.target.closest?.('.casa[data-dia]'); if (!c || !arrastando) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; if (!c.classList.contains('alvo')) { $$('.casa.alvo').forEach(x => x.classList.remove('alvo')); c.classList.add('alvo'); } });
document.addEventListener('drop', ev => {
  const c = ev.target.closest?.('.casa[data-dia]'); if (!c || !arrastando) return; ev.preventDefault();
  const id = arrastando, nova = c.dataset.dia; arrastando = null; c.classList.remove('alvo');
  if (est(post(id)).data !== nova) moverPara([id], () => nova, `${nomePost(post(id))} foi para ${DIA[(dia(nova).getDay() + 6) % 7]} ${dia(nova).getDate()}`);
});

// ---------- teclado ----------
function ajuda(mostra) { const a = $('#ajuda'); a.hidden = !mostra; $('#veu').hidden = !mostra && !aberto; if (mostra) $('.fechar', a).focus(); else $('#abre-ajuda').focus(); }
document.addEventListener('keydown', ev => {
  const t = ev.target, digitando = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
  if (ev.key === 'Escape') {
    if (!$('#ajuda').hidden) return ajuda(false);
    if (aberto) return fecha();
    if (aba === 'perfis' && perfilAberto) return vaiAba('perfis');
    if (t.id === 'busca' && t.value) { t.value = ''; busca = ''; return desenha(); }
    if (modoSel) return alternaSel(false);
    return;
  }
  if (ev.key === 'Tab') {                                         // foco preso na gaveta ou na ajuda enquanto abertas
    const caixa = !$('#ajuda').hidden ? $('#ajuda') : aberto ? $('#gaveta') : null; if (!caixa) return;
    const f = $$('button:not([disabled]), a[href], input, textarea, select, video, summary', caixa).filter(x => x.offsetParent !== null || x.tagName === 'VIDEO'); if (!f.length) return;
    if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
    else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
    else if (!caixa.contains(document.activeElement)) { ev.preventDefault(); f[0].focus(); }
    return;
  }
  if (digitando || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.key === '?') { ev.preventDefault(); return ajuda($('#ajuda').hidden); }
  if (!$('#ajuda').hidden) return;
  if (ev.key === '/') { ev.preventDefault(); if (aberto) fecha(); if (aba !== 'semana') { aba = 'semana'; history.pushState(null, '', '#semana'); desenha(); } $('#busca').focus(); return; }
  if (/^[1-7]$/.test(ev.key) && !aberto) return vaiAba(ABAS[+ev.key - 1]);
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    if (t.closest?.('.tres, .dois, video, details')) return;
    const n = ev.key === 'ArrowLeft' ? -1 : 1;
    if (aberto) { ev.preventDefault(); return anda(n); }
    if (aba === 'semana') { seg = mais(seg, 7 * n); return desenha(); }
    if (aba === 'perfis' && perfilAberto) { const i = D.perfis.findIndex(x => x.slug === perfilAberto), x = D.perfis[i + n]; if (x) location.hash = 'perfis/' + x.slug; return; }
    if (aba === 'mes') { mesAtual = new Date(mesAtual.getFullYear(), mesAtual.getMonth() + n, 1); diaMes = null; return desenha(); }
  }
  if (ev.key === 's' && aba === 'semana' && !aberto) return alternaSel();
  if (ev.key === 'a') {
    if (aberto) { const p = post(aberto); if (!est(p).aprovado) aprovar([p.id], true); else avisa('Este já está aprovado'); return; }
    if (modoSel && sel.size) return lote('aprovar');
    const c = t.closest?.('[data-id]'); if (c) { const p = post(c.dataset.id); if (p && !est(p).aprovado) return aprovar([p.id], true); if (p) avisa('Este já está aprovado'); }
  }
});
estreito.addEventListener('change', () => desenha());

// ---------- comeco ----------
(async () => {
  try {
    await carrega();
    const h = hojeSP(), prox = D.posts.filter(p => fase(p) !== 'no_ar' && est(p).data >= iso(segunda(dia(h)))).map(p => est(p).data).sort()[0];
    seg = segunda(dia(prox || h));
    const hm = dia(h); mesAtual = new Date(hm.getFullYear(), hm.getMonth(), 1);
    rota();
  } catch (e) { $('#frase').textContent = 'Não deu para carregar a agenda. Recarregue a página.'; }
})();
