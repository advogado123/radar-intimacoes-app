// Testes do aplicativo no navegador simulado (jsdom), com um DJEN de mentira.
// Rodar: NODE_PATH=<pasta com jsdom e fake-indexeddb> node --test testes/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
// Monta a página com os scripts do app embutidos (como o navegador faria ao baixá-los).
function pagina() {
  let html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  for (const nome of ['prazos.js', 'app.js']) html = html.replace(`<script src="${nome}"></script>`, () => `<script>${fs.readFileSync(path.join(RAIZ, nome), 'utf8')}</script>`);
  return html;
}

const RAIZ = path.join(__dirname, '..');
const hoje = new Date();
const dia = n => { const d = new Date(hoje.getTime() - n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function item(id, extra = {}) {
  return {
    id, data_disponibilizacao: dia(3), siglaTribunal: 'TJSP', numeroprocessocommascara: `100${id}-11.2026.8.26.0100`,
    tipoComunicacao: 'Intimação', tipoDocumento: 'Despacho', nomeOrgao: '1ª Vara Cível', nomeClasse: 'Procedimento Comum Cível',
    link: 'https://comunicaapi.pje.jus.br/api/v1/comunicacao/x/certidao', texto: '<p>Manifeste-se a parte autora, no prazo de 15 (quinze) dias.</p>',
    destinatarios: [{ nome: 'FULANO DE TAL' }], destinatarioadvogados: [{ advogado: { numero_oab: '444917', uf_oab: 'SP' } }], ...extra
  };
}

async function abrir({ djen, local = {}, permissao = 'granted' } = {}) {
  const chamadas = [], notificacoes = [];
  const dom = new JSDOM(pagina(), {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://exemplo.test/radar/',
    beforeParse(w) {
      const real = w.setTimeout.bind(w);
      w.setTimeout = (fn, ms, ...a) => real(fn, ms >= 700 ? 15 : ms, ...a); // esperas e limites de tempo ficam curtos no teste
      w.setInterval = () => 0;
      for (const [k, v] of Object.entries(local)) w.localStorage.setItem('radar.' + k, JSON.stringify(v));
      w.indexedDB = new (require('fake-indexeddb').IDBFactory)();
      w.matchMedia = () => ({ matches: false, addEventListener() {} });
      w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
      w.Notification = function (t, o) { notificacoes.push({ t, o }); };
      w.Notification.permission = permissao;
      w.Notification.requestPermission = async () => 'granted';
      w.fetch = async (url, opt = {}) => {
        const u = new URL(url); const q = Object.fromEntries(u.searchParams); chamadas.push(q);
        const r = await djen(q, opt.signal);
        return { ok: r.status === 200, status: r.status, json: async () => r.body };
      };
    }
  });
  const w = dom.window;
  if (w.document.readyState !== 'complete') await new Promise(r => w.addEventListener('load', r));
  await espera(w);
  return { w, d: w.document, chamadas, notificacoes };
}
const campo = (f, n) => f.querySelector(`[name="${n}"]`);
const espera = async (w, ms = 60) => { for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, ms / 4)); if (!w.radar || !w.radar.estado().buscando) { await new Promise(r => setTimeout(r, ms / 2)); return; } } };
const resp = (items, count = items.length) => ({ status: 200, body: { status: 'success', count, items } });
async function cadastrar(t, numero, uf = 'SP', nome = '') {
  const { w, d } = t;
  d.getElementById('btnConfig').click();
  const f = d.getElementById('formOab');
  campo(f, 'numero').value = numero; campo(f, 'uf').value = uf; campo(f, 'nome').value = nome;
  d.getElementById('btnSalvar').click();
  await espera(w, 120);
}

test('primeiro uso: pede a OAB, busca com 50 por página e não marca nada como novo', async () => {
  const t = await abrir({ djen: () => resp([item(1), item(2)]) });
  assert.match(t.d.getElementById('lista').textContent, /Cadastre sua OAB/);
  assert.equal(t.chamadas.length, 0);
  await cadastrar(t, '444.917');
  assert.equal(t.chamadas[0].numeroOab, '444917');
  assert.equal(t.chamadas[0].itensPorPagina, '50');
  assert.equal(t.d.querySelectorAll('.card').length, 2);
  assert.equal(t.d.getElementById('sNovas').textContent, '0');
  assert.equal(t.notificacoes.length, 0);
  assert.match(t.d.querySelector('.card .prazo').textContent, /15 dias úteis/);
});

test('busca seguinte: publicação nova é marcada e notificada', async () => {
  let lista = [item(1)];
  const t = await abrir({ djen: () => resp(lista) });
  await cadastrar(t, '444917');
  lista = [item(1), item(2, { tipoDocumento: 'Sentença', texto: 'Julgo procedente o pedido.' })];
  await t.w.radar.atualizar(true);
  assert.equal(t.d.getElementById('sNovas').textContent, '1');
  assert.equal(t.notificacoes.length, 1);
  assert.match(t.notificacoes[0].t, /Nova publicação/);
  assert.match(t.d.querySelector('.card.unread').textContent, /Apelação/);
});

test('lê todas as páginas pelo total informado e repete depois de erro 429', async () => {
  let n = 0;
  const todos = Array.from({ length: 120 }, (_, i) => item(1000 + i));
  const t = await abrir({ djen: q => {
    n++;
    if (n === 2) return { status: 429, body: {} };
    const p = +q.pagina; return resp(todos.slice((p - 1) * 50, p * 50), 120);
  } });
  await cadastrar(t, '444917');
  assert.equal(Object.keys(t.w.radar.estado().pubs).length, 120);
  assert.equal(t.d.getElementById('erro').hidden, true);
});

test('erro 403 do DJEN aparece em português e permite tentar de novo', async () => {
  const t = await abrir({ djen: () => ({ status: 403, body: {} }) });
  await cadastrar(t, '444917');
  const e = t.d.getElementById('erro');
  assert.equal(e.hidden, false);
  assert.match(e.textContent, /fora do Brasil/);
  assert.equal(t.w.radar.estado().buscando, false);
});

test('DJEN que não responde: a busca termina com aviso e não trava o app', async () => {
  const t = await abrir({ djen: (q, signal) => new Promise((_, nao) => signal.addEventListener('abort', () => { const e = new Error('abortado'); e.name = 'AbortError'; nao(e); })) });
  await cadastrar(t, '444917');
  await espera(t.w, 400);
  assert.equal(t.w.radar.estado().buscando, false);
  assert.match(t.d.getElementById('erro').textContent, /demorou demais/);
});

test('publicação de homônimo, cancelada, sem data e com texto perigoso', async () => {
  const t = await abrir({ djen: () => resp([
    item(1, { destinatarioadvogados: [{ advogado: { numero_oab: '444917', uf_oab: 'RJ' } }] }), // outra UF: fora
    item(2, { motivo_cancelamento: 'Publicado por engano' }),
    item(3, { data_disponibilizacao: null }),
    item(4, { texto: '<img src=x onerror="window.invadido=1">Vistos <script>window.invadido=2</script>', link: 'javascript:alert(1)' })
  ]) });
  await cadastrar(t, '444917');
  const ids = Object.keys(t.w.radar.estado().pubs).sort();
  assert.deepEqual(ids, ['2', '4']);
  assert.match(t.d.querySelector('[data-id="2"]').textContent, /cancelada/);
  const c4 = t.d.querySelector('[data-id="4"]');
  assert.equal(c4.querySelector('img'), null);
  assert.equal(c4.querySelector('a[href^="javascript"]'), null);
  assert.equal(t.w.invadido, undefined);
});

test('mesma publicação em duas OABs: sem aviso falso e continua ao remover uma', async () => {
  const comum = item(7, { destinatarioadvogados: [{ advogado: { numero_oab: '444917', uf_oab: 'SP' } }, { advogado: { numero_oab: '123456', uf_oab: 'SP' } }] });
  const t = await abrir({ djen: q => resp(q.numeroOab === '444917' ? [comum, item(8)] : [comum]) });
  await cadastrar(t, '444917');
  await cadastrar(t, '123456');
  assert.equal(t.notificacoes.length, 0);
  assert.deepEqual([...t.w.radar.estado().pubs['7'].oabs].sort(), ['SP 123456', 'SP 444917']);
  // remove a primeira OAB
  t.d.getElementById('btnConfig').click();
  t.d.querySelector('#oabList button[data-i="0"]').click();
  t.d.getElementById('btnSalvar').click();
  await espera(t.w, 120);
  const pubs = t.w.radar.estado().pubs;
  assert.ok(pubs['7']); assert.ok(!pubs['8']);
});

test('Cancelar no diálogo descarta a OAB digitada; OAB inválida ou repetida mostra erro', async () => {
  const t = await abrir({ djen: () => resp([]) });
  t.d.getElementById('btnConfig').click();
  const f = t.d.getElementById('formOab');
  campo(f, 'numero').value = '111'; f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new t.w.Event('submit'));
  t.d.getElementById('btnFechar').click();
  assert.equal(t.w.radar.estado().oabs.length, 0);
  assert.equal(t.w.localStorage.getItem('radar.oabs'), null);
  await cadastrar(t, '222');
  t.d.getElementById('btnConfig').click();
  campo(f, 'numero').value = '222'; t.d.getElementById('btnSalvar').click();
  assert.equal(t.d.getElementById('dlg').hasAttribute('open'), true);
  assert.match(t.d.getElementById('oabErro').textContent, /já está na lista/);
  campo(f, 'numero').value = '12345678'; t.d.getElementById('btnSalvar').click();
  assert.match(t.d.getElementById('oabErro').textContent, /até 7 dígitos/);
});

test('feriado municipal cadastrado muda o vencimento', async () => {
  const t = await abrir({ djen: () => resp([item(1, { data_disponibilizacao: '2027-03-01', texto: 'Manifeste-se em 5 dias.' })]) });
  await cadastrar(t, '444917');
  const antes = t.w.radar.calcular(t.w.radar.estado().pubs['1']).principal.conta.vencimento;
  t.d.getElementById('btnConfig').click();
  const ff = t.d.getElementById('formFer'); campo(ff, 'data').value = '2027-03-04'; campo(ff, 'nome').value = 'Aniversário da cidade';
  t.d.getElementById('btnSalvar').click();
  await espera(t.w, 120);
  const depois = t.w.radar.calcular(t.w.radar.estado().pubs['1']).principal.conta.vencimento;
  assert.equal(antes, '2027-03-09'); assert.equal(depois, '2027-03-10');
});

test('ordem por prazo deixa os vencidos no fim e a agenda gera .ics válido', async () => {
  const t = await abrir({ djen: () => resp([
    item(1, { data_disponibilizacao: dia(55), texto: 'Manifeste-se em 1 dia.' }),
    item(2, { data_disponibilizacao: dia(1), texto: 'Manifeste-se em 30 dias.' }),
    item(3, { data_disponibilizacao: dia(1), texto: 'Manifeste-se em 2 dias.' })
  ]) });
  await cadastrar(t, '444917');
  t.d.getElementById('ordem').value = 'prazo'; t.d.getElementById('ordem').dispatchEvent(new t.w.Event('change'));
  const ordem = [...t.d.querySelectorAll('.card')].map(c => c.dataset.id);
  assert.deepEqual(ordem, ['3', '2', '1']);
  const p = t.w.radar.estado().pubs['3'];
  const ics = t.w.radar.ics(p, t.w.radar.calcular(p));
  assert.match(ics, /BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:\d{8}\r\n/);
  assert.match(ics, /TRIGGER:-P1D/);
});

test('migra os dados da versão anterior sem notificar tudo de novo', async () => {
  const antigo = { '1': { id: '1', oab: 'SP 444917', data: dia(3), tribunal: 'TJSP', processo: 'x', texto: 'Manifeste-se em 5 dias.', tipoDocumento: 'Despacho' } };
  const t = await abrir({ local: { oabs: [{ nome: '', numero: '444917', uf: 'SP' }], pubs: antigo, lidas: ['1'], ultima: new Date().toISOString() },
    djen: () => resp([item(1), item(2)]) });
  await espera(t.w, 150);
  assert.equal(t.w.localStorage.getItem('radar.pubs'), null);
  assert.deepEqual([...t.w.radar.estado().pubs['1'].oabs], ['SP 444917']);
  assert.equal(t.notificacoes.length, 1); // só a publicação 2 é nova
});

test('busca que falha não conta como feita nem diz que não há publicações', async () => {
  const t = await abrir({ djen: () => { throw new TypeError('Failed to fetch'); } });
  await cadastrar(t, '444917');
  await espera(t.w, 300);
  assert.equal(t.w.localStorage.getItem('radar.ultima'), null);
  assert.match(t.d.getElementById('lista').textContent, /Ainda não foi possível buscar/);
  assert.match(t.d.getElementById('erro').textContent, /VPN/);
});
