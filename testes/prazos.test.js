// Testes do motor de prazos: node --test testes/
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../prazos.js');

test('contagem: casos conferidos à mão (mesmos do Painel de Prazos)', () => {
  const casos = [
    ['simples 5 úteis', '2027-03-01', 5, P.UTEIS, 'TJSP', '2027-03-02', '2027-03-03', '2027-03-09'],
    ['disponibilizada sexta', '2027-03-05', 5, P.UTEIS, 'TJSP', '2027-03-08', '2027-03-09', '2027-03-15'],
    ['véspera do recesso', '2026-12-18', 15, P.UTEIS, 'TJSP', '2027-01-07', '2027-01-21', '2027-02-12'],
    ['recesso no meio', '2026-12-14', 5, P.UTEIS, 'TJSP', '2026-12-15', '2026-12-16', '2027-01-22'],
    ['semana santa', '2027-03-22', 5, P.UTEIS, 'TJSP', '2027-03-23', '2027-03-24', '2027-04-01'],
    ['penal corrido', '2027-03-01', 5, P.PENAL, 'TJSP', '2027-03-02', '2027-03-03', '2027-03-08'],
    ['penal recesso', '2026-12-14', 10, P.PENAL, 'TJSP', '2026-12-15', '2026-12-16', '2027-01-26'],
    ['preso não para', '2026-12-14', 10, P.PENAL_URGENTE, 'TJSP', '2026-12-15', '2026-12-16', '2026-12-28'],
    ['suspensão em ponte', '2027-09-02', 1, P.UTEIS, 'TJSP', '2027-09-03', '2027-09-08', '2027-09-08'],
    ['outro tribunal sem ponte', '2027-09-02', 1, P.UTEIS, 'TRT15', '2027-09-03', '2027-09-06', '2027-09-06'],
    // caso real testado em 22/12/2026: intimação de 15/12 com "10 (dez) dias" no TJSP
    ['intimação de 15/12, 10 dias', '2026-12-15', 10, P.UTEIS, 'TJSP', '2026-12-16', '2026-12-17', '2027-02-01'],
    // Lei 5.010/66 na Justiça Federal: quarta e quinta santas, 11/08, 01/11 e 08/12
    ['TRF3 semana santa', '2027-03-22', 3, P.UTEIS, 'TRF3', '2027-03-23', '2027-03-29', '2027-03-31'],
  ];
  for (const [nome, disp, dias, regime, trib, pub, ini, venc] of casos) {
    const r = P.contar(disp, dias, regime, trib);
    assert.deepEqual([r.publicacao, r.inicio, r.vencimento], [pub, ini, venc], nome);
  }
});

test('páscoa', () => {
  assert.equal(P.iso(P.pascoa(2026)), '2026-04-05');
  assert.equal(P.iso(P.pascoa(2027)), '2027-03-28');
  assert.equal(P.iso(P.pascoa(2028)), '2028-04-16');
});

test('feriado cadastrado pelo usuário', () => {
  const r = P.contar('2027-03-01', 5, P.UTEIS, 'TJSP', [{ data: '2027-03-04', nome: 'Municipal', tribunal: 'TJSP' }, { data: '2027-03-05', tribunal: 'TRF3' }]);
  assert.equal(r.vencimento, '2027-03-10');
});

test('dias que faltam', () => {
  const r = P.contar('2027-03-01', 5, P.UTEIS, 'TJSP'); // vence 09/03 (terça)
  assert.equal(r.restam('2027-03-09'), 0);
  assert.equal(r.restam('2027-03-08'), 1);
  assert.equal(r.restam('2027-03-05'), 2); // sexta: segunda e terça
  assert.equal(r.restam('2027-03-10'), -1);
});

test('aceita data com horário e no formato brasileiro', () => {
  assert.equal(P.contar('2027-03-01T00:00:00', 5, P.UTEIS, 'TJSP').vencimento, '2027-03-09');
  assert.equal(P.contar('01/03/2027', 5, P.UTEIS, 'TJSP').vencimento, '2027-03-09');
  assert.throws(() => P.contar('', 5, P.UTEIS, 'TJSP'));
  assert.throws(() => P.contar('2027-02-30', 5, P.UTEIS, 'TJSP'));
});

test('avisos: ano do TJSP não carregado e outros tribunais', () => {
  assert.ok(P.contar('2028-03-01', 5, P.UTEIS, 'TJSP').avisos.some(a => a.includes('2028')));
  assert.ok(P.contar('2027-03-01', 5, P.UTEIS, 'TJMG').avisos.some(a => a.includes('feriados nacionais')));
});

test('sugestão de prazo pela publicação (mesmos casos do Painel)', () => {
  const casos = [
    [{ tribunal: 'TJSP', tipoDocumento: 'Despacho', texto: 'Manifeste-se a parte autora, no prazo de 15 (quinze) dias, sobre a contestação.' }, 15, P.UTEIS, 'Cumprir ou se manifestar'],
    [{ tribunal: 'TJSP', tipoDocumento: 'Despacho', texto: 'Junte o autor os documentos em cinco dias, sob pena de extinção.' }, 5, P.UTEIS, 'Cumprir ou se manifestar'],
    [{ tribunal: 'TJSP', tipoDocumento: 'Sentença', orgao: '1ª Vara Cível', texto: 'Julgo procedente.' }, 15, P.UTEIS, 'Apelação'],
    [{ tribunal: 'TRT15', tipoDocumento: 'Sentença', texto: 'Julgo procedente.' }, 8, P.UTEIS, 'Recurso ordinário'],
    [{ tribunal: 'TJSP', orgao: 'Juizado Especial Cível', tipoDocumento: 'Sentença' }, 10, P.UTEIS, 'Recurso inominado'],
    [{ tribunal: 'TJSP', orgao: '2ª Vara Criminal', tipoDocumento: 'Sentença' }, 5, P.PENAL, 'Apelação'],
    [{ tribunal: 'TJSP', orgao: '2ª Vara Criminal', tipoDocumento: 'Sentença', texto: 'O réu preso não poderá recorrer em liberdade' }, 5, P.PENAL_URGENTE, 'Apelação'],
    [{ tribunal: 'TJSP', classe: 'Procedimento de Jurisdição Voluntária', tipoDocumento: 'Sentença' }, 15, P.UTEIS, 'Apelação'],
    [{ tribunal: 'TJSP', tipoDocumento: 'Despacho', texto: 'Ciência às partes.' }, 5, P.UTEIS, 'Manifestação'],
    [{ tribunal: 'TJSP', tipoDocumento: 'Despacho', texto: 'Cumpra-se no prazo de 48 horas.' }, 2, P.UTEIS, 'Cumprir ou se manifestar'],
    [{ tribunal: 'TJSP', tipoDocumento: 'Despacho', texto: 'Prazo de 15 dias para réplica e prazo comum de 5 dias para provas.' }, 5, P.UTEIS, 'Cumprir ou se manifestar'],
    // tempo de espera não é prazo para a parte
    [{ tribunal: 'TJSP', tipoDocumento: 'Despacho', texto: 'Aguarde-se em cartório por 30 dias. Após, conclusos.' }, 5, P.UTEIS, 'Manifestação'],
    [{ tribunal: 'TJSP', tipoDocumento: 'Intimação', texto: 'Ante o exposto, JULGO PROCEDENTE o pedido.' }, 15, P.UTEIS, 'Apelação'],
    [{ tribunal: 'TJSP', tipoDocumento: 'Decisão', texto: 'Defiro a tutela.' }, 15, P.UTEIS, 'Agravo de instrumento'],
  ];
  for (const [i, dias, regime, titulo] of casos) {
    const p = P.sugerir(i)[0];
    assert.deepEqual([p.dias, p.regime, p.titulo], [dias, regime, titulo], i.texto || i.tipoDocumento);
  }
});

test('mesmo resultado do Painel de Prazos (Go) em 1.008 contagens e 36 publicações', () => {
  const ref = require('./dados/painel-go.json');
  const textos = require('./dados/textos.json');
  for (const c of ref.contas) {
    const r = P.contar(c.disp, c.dias, c.regime, c.trib);
    assert.deepEqual([r.publicacao, r.inicio, r.vencimento], [c.pub, c.ini, c.venc], JSON.stringify(c));
  }
  textos.forEach((t, k) => {
    const js = P.sugerir({ tribunal: t.tribunal, tipoDocumento: t.tipo_doc, orgao: t.orgao, classe: t.classe, texto: t.texto })
      .map(p => ({ titulo: p.titulo, dias: p.dias, regime: p.regime, origem: p.origem, fundamento: p.origem === 'regra' ? p.fundamento : '' }));
    assert.deepEqual(js, ref.sugestoes[k], t.texto);
  });
});
