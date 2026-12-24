/* Radar de Intimações — aplicativo (roda só no aparelho de quem usa). */
(function () {
'use strict';
const P = window.Prazos;
const API = 'https://comunicaapi.pje.jus.br/api/v1/comunicacao';
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const DIAS = 30;            // janela de busca no DJEN
const GUARDAR_DIAS = 60;    // quanto tempo uma publicação fica no aparelho
const POR_PAGINA = 50;
const TEMPO_LIMITE = 30000; // ms por consulta
const $ = id => document.getElementById(id);
const campo = (form, nome) => form.querySelector(`[name="${nome}"]`);

/* ---------- armazenamento ---------- */
// Ajustes pequenos no localStorage; publicações no IndexedDB (cabe muito mais).
const store = {
  get(k, d) { try { const v = localStorage.getItem('radar.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('radar.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem('radar.' + k); } catch (e) {} }
};
const banco = {
  db: null,
  abrir() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise(res => {
      try {
        const r = indexedDB.open('radar', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  },
  async get(k) {
    const db = await this.abrir();
    if (!db) return store.get('idb.' + k, undefined);
    return new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); });
  },
  async set(k, v) {
    const db = await this.abrir();
    if (!db) return store.set('idb.' + k, v);
    return new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(true); t.onerror = t.onabort = () => res(false); });
  }
};

let oabs = store.get('oabs', []);          // [{nome, numero, uf}]
let sincronizadas = new Set(store.get('sincronizadas', [])); // OABs que já tiveram a 1ª busca completa
let feriadosExtra = store.get('feriados', []); // [{data, nome}]
let pubs = {};                              // id -> publicação
let lidas = new Set(store.get('lidas', []));
let filtro = 'todas';
let buscando = false;
let ultimoErro = '';

const chaveOab = o => `${o.uf} ${o.numero}`;
const normOab = s => String(s || '').replace(/\D/g, '').replace(/^0+/, '');

/* ---------- datas ---------- */
const pad = n => String(n).padStart(2, '0');
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const br = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
const diaDe = s => { const d = P.parseDia(s); return d ? P.iso(d) : ''; };

/* ---------- prazos ---------- */
const cacheCalculo = new Map();
function calcular(p) {
  const chave = p.id + '|' + isoLocal(new Date()) + '|' + feriadosExtra.length;
  if (cacheCalculo.has(chave)) return cacheCalculo.get(chave);
  let r = null;
  if (!p.cancelada && !/distribui/i.test(p.tipoComunicacao || '')) {
    try {
      const sugestoes = P.sugerir(p);
      const contas = sugestoes.map(s => ({ ...s, conta: P.contar(p.data, s.dias, s.regime, p.tribunal, feriadosExtra) }));
      const principal = contas[0];
      r = { principal, outras: contas.slice(1), restam: principal.conta.restam(isoLocal(new Date())) };
    } catch (e) { r = null; }
  }
  cacheCalculo.set(chave, r);
  return r;
}
function classePrazo(pr) { if (!pr) return 'indef'; if (pr.restam < 0) return 'vencido'; if (pr.restam <= 2) return 'urgente'; if (pr.restam <= 5) return 'atencao'; return 'ok'; }

/* ---------- busca no DJEN ---------- */
function limpa(h) {
  const ta = document.createElement('textarea');
  ta.innerHTML = String(h || '').replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d|\/table)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ');
  return ta.value.replace(/\r/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();
}
const espera = ms => new Promise(r => setTimeout(r, ms));
class ErroDjen extends Error {}

async function pagina(params) {
  let ultimo = null;
  for (let t = 0; t < 4; t++) {
    if (t > 0) await espera(ultimo && ultimo.status === 429 ? 30000 : 1500 * 2 ** t);
    const ctl = new AbortController();
    const relogio = setTimeout(() => ctl.abort(), TEMPO_LIMITE);
    let r;
    try {
      r = await fetch(API + '?' + new URLSearchParams(params), { headers: { Accept: 'application/json' }, signal: ctl.signal, cache: 'no-store' });
    } catch (e) {
      ultimo = new ErroDjen(e.name === 'AbortError' ? 'o DJEN demorou demais para responder' : 'não foi possível falar com o DJEN. Confira a internet. Fora do Brasil ou com VPN ligada, o DJEN não responde');
      continue;
    } finally { clearTimeout(relogio); }
    if (r.status === 429 || r.status >= 500) { ultimo = new ErroDjen(`o DJEN está instável (código ${r.status})`); ultimo.status = r.status; continue; }
    if (r.status === 403) throw new ErroDjen('o DJEN recusou o acesso (código 403). Isso acontece com conexão de fora do Brasil ou com VPN ligada');
    if (!r.ok) throw new ErroDjen(`o DJEN respondeu com o código ${r.status}`);
    try { return await r.json(); } catch (e) { ultimo = new ErroDjen('a resposta do DJEN chegou incompleta'); }
  }
  throw ultimo;
}

function converter(i, o) {
  const id = i.id != null ? String(i.id) : '';
  const data = diaDe(i.data_disponibilizacao) || diaDe(i.datadisponibilizacao);
  if (!id || !data) return null;
  let link = String(i.link || '');
  try { const u = new URL(link); if (u.protocol !== 'https:' && u.protocol !== 'http:') link = ''; } catch (e) { link = ''; }
  return {
    id, data, oabs: [chaveOab(o)], advogado: o.nome || '',
    tribunal: String(i.siglaTribunal || ''), processo: String(i.numeroprocessocommascara || i.numero_processo || ''),
    tipoComunicacao: String(i.tipoComunicacao || ''), tipoDocumento: String(i.tipoDocumento || ''),
    orgao: String(i.nomeOrgao || ''), classe: String(i.nomeClasse || ''), link,
    cancelada: String(i.motivo_cancelamento || ''),
    partes: (i.destinatarios || []).map(d => d && d.nome).filter(Boolean).map(String).slice(0, 6),
    advogados: (i.destinatarioadvogados || []).map(a => a && a.advogado).filter(Boolean).map(a => ({ oab: normOab(a.numero_oab), uf: String(a.uf_oab || '') })),
    texto: limpa(i.texto).slice(0, 8000)
  };
}
// A busca por OAB pode trazer publicações de homônimos; fica a que tem a OAB entre os advogados (ou sem lista).
const daOab = (p, o) => !p.advogados.length || p.advogados.some(a => a.oab === normOab(o.numero) && (!a.uf || a.uf.toUpperCase() === o.uf));

async function buscarOab(o) {
  const fim = new Date(), ini = new Date(fim.getTime() - DIAS * 86400000), out = [];
  const base = { numeroOab: normOab(o.numero), ufOab: o.uf, dataDisponibilizacaoInicio: isoLocal(ini), dataDisponibilizacaoFim: isoLocal(fim), itensPorPagina: POR_PAGINA };
  let lidos = 0, vazias = 0;
  for (let pag = 1; pag <= 60; pag++) {
    const j = await pagina({ ...base, pagina: pag });
    const itens = Array.isArray(j && j.items) ? j.items : [];
    const total = Number(j && j.count) || 0;
    for (const i of itens) { const p = converter(i, o); if (p && daOab(p, o)) out.push(p); }
    lidos += itens.length;
    if (lidos >= total || (!total && itens.length < POR_PAGINA)) return out;
    if (!itens.length) { if (++vazias > 2) throw new ErroDjen(`o DJEN anunciou ${total} publicações e entregou ${lidos}`); pag--; }
    await espera(700); // o DJEN aceita cerca de 20 consultas por minuto
  }
  throw new ErroDjen('publicações demais para uma busca só');
}

async function atualizar(silencioso) {
  if (buscando) return;
  if (!oabs.length) { if (!silencioso) abrirConfig(); return; }
  buscando = true; render(); setStatus('Buscando no DJEN…', true);
  const novas = [], erros = [];
  let algumaOk = false;
  try {
    const antes = new Set(Object.keys(pubs));
    for (const o of oabs) {
      const k = chaveOab(o), primeira = !sincronizadas.has(k);
      try {
        const achadas = await buscarOab(o);
        for (const p of achadas) {
          const velha = pubs[p.id];
          if (velha) { p.oabs = [...new Set([...(velha.oabs || []), ...p.oabs])]; p.vistaEm = velha.vistaEm; }
          else p.vistaEm = new Date().toISOString();
          pubs[p.id] = p;
          if (!antes.has(p.id)) { antes.add(p.id); if (primeira) lidas.add(p.id); else novas.push(p); }
        }
        if (primeira) sincronizadas.add(k);
        algumaOk = true;
      } catch (e) { erros.push(`OAB/${o.uf} ${o.numero}: ${e.message}`); }
    }
    podar();
    await salvar();
    if (algumaOk) store.set('ultima', new Date().toISOString());
    ultimoErro = erros.join(' · ');
    if (novas.length) notificar(novas);
  } catch (e) {
    ultimoErro = 'Erro inesperado: ' + (e && e.message || e);
  } finally {
    buscando = false;
    render();
    setStatus(ultimoErro ? textoUltima() : `${textoUltima()} · ${plural(novas.length, 'nova', 'novas')}`, false);
  }
}
function podar() {
  const corte = isoLocal(new Date(Date.now() - GUARDAR_DIAS * 86400000));
  const ativas = new Set(oabs.map(chaveOab));
  for (const id in pubs) {
    const p = pubs[id];
    p.oabs = (p.oabs || []).filter(k => ativas.has(k));
    if (!p.oabs.length || p.data < corte) delete pubs[id];
  }
  for (const id of [...lidas]) if (!pubs[id]) lidas.delete(id);
  for (const k of [...sincronizadas]) if (!ativas.has(k)) sincronizadas.delete(k);
  cacheCalculo.clear();
}
async function salvar() {
  await banco.set('pubs', pubs);
  store.set('lidas', [...lidas]);
  store.set('sincronizadas', [...sincronizadas]);
}
function setStatus(t, spin) { $('statusTxt').textContent = t; $('dot').classList.toggle('spin', !!spin); }
function textoUltima() {
  const u = store.get('ultima', null);
  if (!u) return oabs.length ? 'Ainda não buscou' : 'Cadastre sua OAB para começar';
  const d = new Date(u);
  return `Última busca: ${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

/* ---------- notificações ---------- */
async function notificar(novas) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const titulo = novas.length === 1 ? 'Nova publicação no DJEN' : `${novas.length} novas publicações no DJEN`;
  const corpo = novas.slice(0, 3).map(p => `${p.tipoDocumento || p.tipoComunicacao || 'Publicação'} · ${p.processo}`).join('\n');
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) await reg.showNotification(titulo, { body: corpo, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'radar-novas' });
    else new Notification(titulo, { body: corpo, icon: 'icon-192.png' });
  } catch (e) {}
}

/* ---------- agenda (.ics) ---------- */
function ics(p, pr) {
  const v = pr.principal.conta.vencimento.replace(/-/g, '');
  const prox = P.iso(new Date(P.parseDia(pr.principal.conta.vencimento).getTime() + 86400000)).replace(/-/g, '');
  const e = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const agora = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const desc = `${pr.principal.titulo}: ${pr.principal.dias} ${P.NOME_REGIME[pr.principal.regime]}. Base: ${pr.principal.fundamento}.\nPrazo provável calculado pelo Radar de Intimações. Confira no processo.\n${p.tribunal} · ${p.orgao}`;
  const linhas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Radar de Intimacoes//PT-BR', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:radar-${p.id}-${v}@radar-intimacoes`, `DTSTAMP:${agora}`, `DTSTART;VALUE=DATE:${v}`, `DTEND;VALUE=DATE:${prox}`,
    `SUMMARY:${e('Prazo provável: ' + pr.principal.titulo + ' · ' + p.processo)}`, `DESCRIPTION:${e(desc)}`,
    'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', `DESCRIPTION:${e('Prazo provável amanhã · ' + p.processo)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'];
  return linhas.join('\r\n') + '\r\n';
}
function baixar(nome, conteudo, tipo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ---------- interface ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
function render() {
  const termo = P.semAcento($('busca').value.trim());
  const ordem = $('ordem').value;
  const todas = Object.values(pubs).map(p => ({ ...p, prazo: calcular(p), nova: !lidas.has(p.id) }));
  const urg = new Set(todas.filter(p => p.prazo && p.prazo.restam >= 0 && p.prazo.restam <= 5).map(p => p.id));
  $('sNovas').textContent = todas.filter(p => p.nova).length;
  $('sUrg').textContent = urg.size;
  $('sPrazo').textContent = todas.filter(p => p.prazo && p.prazo.restam >= 0).length;
  $('sTotal').textContent = todas.length;
  document.querySelectorAll('.stat').forEach(b => { b.classList.toggle('on', b.dataset.f === filtro); b.setAttribute('aria-pressed', b.dataset.f === filtro); });
  let vis = todas.filter(p => filtro === 'novas' ? p.nova : filtro === 'urgentes' ? urg.has(p.id) : filtro === 'prazo' ? (p.prazo && p.prazo.restam >= 0) : true);
  if (termo) vis = vis.filter(p => P.semAcento([p.processo, p.orgao, p.tipoDocumento, p.texto, p.tribunal, p.classe, (p.partes || []).join(' ')].join(' ')).includes(termo));
  const chavePrazo = p => !p.prazo ? '3' : p.prazo.restam < 0 ? '2' + p.prazo.principal.conta.vencimento : '1' + p.prazo.principal.conta.vencimento;
  vis.sort(ordem === 'prazo'
    ? (a, b) => chavePrazo(a).localeCompare(chavePrazo(b)) || b.data.localeCompare(a.data)
    : (a, b) => b.data.localeCompare(a.data) || b.id.localeCompare(a.id));
  const erro = $('erro');
  erro.hidden = !ultimoErro; erro.querySelector('span').textContent = ultimoErro ? 'Não deu para concluir a busca: ' + ultimoErro + '.' : '';
  if (!buscando) setStatus(textoUltima(), false);
  const lista = $('lista');
  if (!oabs.length) {
    lista.innerHTML = `<div class="empty"><p><b>Cadastre sua OAB para começar.</b></p><p>O Radar consulta o DJEN, o diário oficial nacional, e mostra suas intimações com o prazo provável de cada uma. É grátis e seus dados ficam só neste aparelho.</p><button class="btn gold" data-acao="config">Cadastrar OAB</button></div>`;
    return;
  }
  if (!vis.length) {
    lista.innerHTML = `<div class="empty">${buscando && !todas.length ? 'Buscando suas publicações no DJEN…' : todas.length ? 'Nada neste filtro.' : ultimoErro || !store.get('ultima', null) ? 'Ainda não foi possível buscar suas publicações.' : 'Nenhuma publicação encontrada nos últimos 30 dias.'}</div>`;
    return;
  }
  lista.innerHTML = vis.map(cartao).join('');
}
function cartao(p) {
  const pr = p.prazo, cls = classePrazo(pr);
  let prazoHtml;
  if (p.cancelada) prazoHtml = `<div class="prazo indef">Publicação cancelada pelo tribunal: ${esc(p.cancelada)}</div>`;
  else if (!pr) prazoHtml = `<div class="prazo indef">Sem prazo calculado para este tipo de comunicação · leia a publicação</div>`;
  else {
    const c = pr.principal.conta;
    const unidade = pr.principal.regime === P.UTEIS ? ['dia útil', 'dias úteis'] : ['dia', 'dias'];
    const cab = pr.restam < 0 ? 'Prazo provável vencido' : pr.restam === 0 ? 'Prazo provável vence hoje' : `Faltam ${plural(pr.restam, unidade[0], unidade[1])}`;
    const outras = pr.outras.map(o => `${esc(o.titulo)}: ${o.dias} dias, até ${br(o.conta.vencimento)}`).join(' · ');
    prazoHtml = `<div class="prazo ${cls}"><strong>${cab}</strong>
      <span>${esc(pr.principal.titulo)} · ${pr.principal.dias} ${esc(P.NOME_REGIME[pr.principal.regime])} · fim provável ${br(c.vencimento)}</span>
      <span class="why">Publicação: ${br(c.publicacao)} · início da contagem: ${br(c.inicio)} · base: ${esc(pr.principal.fundamento)}</span>
      ${outras ? `<span class="why">Também: ${outras}</span>` : ''}
      <details class="why"><summary>Limites deste cálculo</summary><ul>${c.avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></details></div>`;
  }
  return `<article class="card ${p.nova ? 'unread' : ''}" data-id="${esc(p.id)}">
    <div class="row1"><h3>${esc(p.tipoDocumento || p.tipoComunicacao || 'Publicação')}</h3>${p.nova ? '<span class="chip novo">Nova</span>' : ''}</div>
    <div class="meta"><span class="proc">${esc(p.processo)}</span> · ${esc(p.tribunal)} · ${esc(p.orgao)}</div>
    <div class="chips"><span class="chip">Disponibilizada em ${br(p.data)}</span>${(p.oabs || []).map(k => `<span class="chip">OAB/${esc(k)}</span>`).join('')}${p.classe ? `<span class="chip">${esc(p.classe)}</span>` : ''}</div>
    ${p.partes && p.partes.length ? `<div class="meta">Destinatários: ${esc(p.partes.join(', '))}</div>` : ''}
    ${prazoHtml}
    <div class="texto">${esc(p.texto)}</div>
    <div class="actions">
      <button class="btn" data-act="ler">Ler tudo</button>
      ${p.nova ? '<button class="btn" data-act="lida">Marcar como lida</button>' : ''}
      <button class="btn" data-act="copiar">Copiar nº do processo</button>
      ${pr && pr.restam >= 0 ? '<button class="btn" data-act="agenda">Pôr na agenda</button>' : ''}
      ${p.link ? `<a class="btn" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer">Abrir no tribunal</a>` : ''}
    </div></article>`;
}
function marcarLida(id) { if (lidas.has(id)) return; lidas.add(id); store.set('lidas', [...lidas]); }
async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (e) {
    const t = document.createElement('textarea'); t.value = texto; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (x) {} t.remove(); return ok;
  }
}
$('lista').addEventListener('click', async e => {
  if (e.target.closest('[data-acao="config"]')) return abrirConfig();
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const card = b.closest('.card'), id = card.dataset.id, p = pubs[id]; if (!p) return;
  const act = b.dataset.act;
  if (act === 'ler') {
    const t = card.querySelector('.texto'); t.classList.toggle('open');
    b.textContent = t.classList.contains('open') ? 'Recolher' : 'Ler tudo';
    if (!lidas.has(id)) { marcarLida(id); card.classList.remove('unread'); const c = card.querySelector('.chip.novo'); if (c) c.remove(); const l = card.querySelector('[data-act="lida"]'); if (l) l.remove(); $('sNovas').textContent = Math.max(0, +$('sNovas').textContent - 1); }
  }
  if (act === 'lida') { marcarLida(id); render(); }
  if (act === 'copiar') { const ok = await copiar(p.processo); b.textContent = ok ? 'Copiado' : 'Não deu para copiar'; setTimeout(() => b.textContent = 'Copiar nº do processo', 1500); }
  if (act === 'agenda') { const pr = calcular(p); if (pr) baixar(`prazo-${(p.processo || p.id).replace(/[^\w.-]+/g, '_')}.ics`, ics(p, pr), 'text/calendar'); }
});
$('stats').addEventListener('click', e => { const b = e.target.closest('.stat'); if (b) { filtro = b.dataset.f; render(); } });
$('busca').addEventListener('input', render);
$('ordem').addEventListener('change', render);
$('btnLidas').addEventListener('click', () => { Object.keys(pubs).forEach(id => lidas.add(id)); store.set('lidas', [...lidas]); render(); });
$('btnAtualizar').addEventListener('click', () => atualizar(false));
$('btnTentar').addEventListener('click', () => atualizar(false));

/* ---------- ajustes: OABs e feriados ---------- */
const dlg = $('dlg');
const sel = document.querySelector('#formOab select');
sel.innerHTML = UFS.map(u => `<option ${u === 'SP' ? 'selected' : ''}>${u}</option>`).join('');
let rascunho = [], rascunhoFeriados = [];
function desenharOabs() {
  $('oabList').innerHTML = rascunho.length
    ? rascunho.map((o, i) => `<div class="oab-item"><span><b>OAB/${o.uf} ${esc(o.numero)}</b>${o.nome ? ' · ' + esc(o.nome) : ''}</span><button type="button" data-i="${i}">Remover</button></div>`).join('')
    : '<p class="help">Nenhuma OAB cadastrada ainda.</p>';
  $('ferList').innerHTML = rascunhoFeriados.length
    ? rascunhoFeriados.map((f, i) => `<div class="oab-item"><span><b>${br(f.data)}</b>${f.nome ? ' · ' + esc(f.nome) : ''}</span><button type="button" data-f="${i}">Remover</button></div>`).join('')
    : '';
}
function abrirConfig() {
  rascunho = oabs.map(o => ({ ...o })); rascunhoFeriados = feriadosExtra.map(f => ({ ...f }));
  $('oabErro').hidden = true; $('ferErro').hidden = true;
  $('optAuto').checked = store.get('auto', true);
  desenharOabs();
  if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
}
function fecharConfig() { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
$('btnConfig').addEventListener('click', abrirConfig);
$('oabList').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) { rascunho.splice(+b.dataset.i, 1); desenharOabs(); } });
$('ferList').addEventListener('click', e => { const b = e.target.closest('button[data-f]'); if (b) { rascunhoFeriados.splice(+b.dataset.f, 1); desenharOabs(); } });
function adicionarOab() {
  const f = $('formOab'), numero = normOab(campo(f, 'numero').value), uf = campo(f, 'uf').value, erro = $('oabErro');
  const falha = m => { erro.textContent = m; erro.hidden = false; return false; };
  if (!numero || numero.length > 7) return falha('Digite só os números da OAB (até 7 dígitos).');
  if (!UFS.includes(uf)) return falha('Escolha a UF da OAB.');
  if (rascunho.some(o => o.numero === numero && o.uf === uf)) return falha('Essa OAB já está na lista.');
  erro.hidden = true; rascunho.push({ nome: campo(f, 'nome').value.trim().slice(0, 80), numero, uf });
  campo(f, 'numero').value = ''; campo(f, 'nome').value = ''; desenharOabs(); return true;
}
$('formOab').addEventListener('submit', e => { e.preventDefault(); adicionarOab(); });
document.querySelector('#formOab input[name=numero]').addEventListener('input', () => $('oabErro').hidden = true);
function adicionarFeriado() {
  const f = $('formFer'), data = campo(f, 'data').value, erro = $('ferErro');
  if (!P.parseDia(data)) { erro.textContent = 'Escolha a data do feriado.'; erro.hidden = false; return false; }
  if (rascunhoFeriados.some(x => x.data === data)) { erro.textContent = 'Essa data já está na lista.'; erro.hidden = false; return false; }
  erro.hidden = true; rascunhoFeriados.push({ data, nome: campo(f, 'nome').value.trim().slice(0, 60) }); rascunhoFeriados.sort((a, b) => a.data.localeCompare(b.data));
  campo(f, 'data').value = ''; campo(f, 'nome').value = ''; desenharOabs(); return true;
}
$('formFer').addEventListener('submit', e => { e.preventDefault(); adicionarFeriado(); });
$('btnFechar').addEventListener('click', fecharConfig);
$('btnSalvar').addEventListener('click', async () => {
  const f = $('formOab');
  if (campo(f, 'numero').value.trim() && !adicionarOab()) return;    // número digitado e não adicionado: mostra o erro
  if (campo($('formFer'), 'data').value && !adicionarFeriado()) return;
  const mudouOabs = JSON.stringify(rascunho) !== JSON.stringify(oabs);
  oabs = rascunho.map(o => ({ ...o })); feriadosExtra = rascunhoFeriados.map(x => ({ ...x }));
  store.set('oabs', oabs); store.set('feriados', feriadosExtra); store.set('auto', $('optAuto').checked);
  podar(); await salvar();
  fecharConfig(); render(); pedirNotif();
  if (mudouOabs || !store.get('ultima', null)) atualizar(false);
});

/* ---------- instalação e notificações ---------- */
const instalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let promptInstalar = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptInstalar = e; if (!instalado()) $('instalar').hidden = false; });
window.addEventListener('appinstalled', () => { $('instalar').hidden = true; promptInstalar = null; });
$('btnInstalar').addEventListener('click', async () => {
  if (promptInstalar) { promptInstalar.prompt(); try { await promptInstalar.userChoice; } catch (e) {} promptInstalar = null; $('instalar').hidden = true; }
  else $('dlgInstalar').showModal();
});
$('btnComoInstalar').addEventListener('click', () => $('dlgInstalar').showModal());
$('btnFecharInstalar').addEventListener('click', () => $('dlgInstalar').close());
if (ehIOS() && !instalado() && !store.get('dicaIOS', false)) { $('instalar').hidden = false; }
function pedirNotif() {
  const pode = 'Notification' in window && Notification.permission === 'default' && oabs.length;
  $('avisoNotif').hidden = !pode;
}
$('btnNotif').addEventListener('click', async () => { try { await Notification.requestPermission(); } catch (e) {} $('avisoNotif').hidden = true; });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- início ---------- */
async function iniciar() {
  let salvo = await banco.get('pubs');
  if (!salvo) { // versão anterior guardava tudo no localStorage
    salvo = store.get('pubs', {});
    for (const id in salvo) { const p = salvo[id]; if (!p.oabs) p.oabs = p.oab ? [p.oab] : []; if (!p.advogados) p.advogados = []; delete p.oab; }
    if (Object.keys(salvo).length) { pubs = salvo; await banco.set('pubs', pubs); }
    store.del('pubs');
    if (oabs.length && store.get('ultima', null)) oabs.forEach(o => sincronizadas.add(chaveOab(o)));
  }
  pubs = salvo && typeof salvo === 'object' ? salvo : {};
  for (const id in pubs) { const p = pubs[id]; if (!p || !p.data) delete pubs[id]; else { p.data = diaDe(p.data) || p.data; p.oabs = p.oabs || []; p.advogados = p.advogados || []; } }
  render(); pedirNotif();
  if (oabs.length) atualizar(true);
  setInterval(() => { if (store.get('auto', true) && document.visibilityState === 'visible') atualizar(true); }, 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    const u = store.get('ultima', null);
    if (store.get('auto', true) && document.visibilityState === 'visible' && oabs.length && (!u || Date.now() - new Date(u).getTime() > 30 * 60 * 1000)) atualizar(true);
  });
}
window.radar = { atualizar, render, abrirConfig, estado: () => ({ oabs, pubs, lidas, sincronizadas, feriadosExtra, ultimoErro, buscando }), ics, calcular };
iniciar();
})();
