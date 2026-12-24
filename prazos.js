/*
 * Radar de Intimações — motor de prazos.
 * Mesmo cálculo do Painel de Prazos (Go): publicação no 1º dia útil após a
 * disponibilização no DJEN, início no 1º dia útil seguinte (Lei 11.419, art. 4º,
 * §§ 3º e 4º; CPC, art. 224; Res. CNJ 455/2022). Na dúvida entre duas leituras,
 * fica a data mais cedo.
 * Funciona no navegador (window.Prazos) e no Node (require) para os testes.
 */
(function (raiz) {
  'use strict';

  const UTEIS = 'uteis';          // CPC 219/220, CLT 775/775-A, Lei 9.099 art. 12-A
  const PENAL = 'penal';          // CPP 798 (corridos) + 798-A (suspensão 20/12 a 20/01)
  const PENAL_URGENTE = 'penal_preso'; // CPP 798-A, incisos: réu preso, Maria da Penha, urgentes
  const ECA = 'eca';              // ECA art. 152, § 2º: dias corridos

  /* ---------- datas: sempre em UTC, sem fuso nem horário de verão ---------- */
  const DIA_MS = 86400000;
  function parseDia(s) {
    if (s instanceof Date) return new Date(Date.UTC(s.getFullYear(), s.getMonth(), s.getDate()));
    s = String(s || '').trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return valida(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (m) return valida(+m[3], +m[2], +m[1]);
    return null;
  }
  function valida(a, m, d) {
    const x = new Date(Date.UTC(a, m - 1, d));
    return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x : null;
  }
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const mmdd = d => `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const soma = (d, n) => new Date(d.getTime() + n * DIA_MS);
  const igual = (a, b) => a.getTime() === b.getTime();
  const fimDeSemana = d => d.getUTCDay() === 0 || d.getUTCDay() === 6;
  function hojeLocal() { const h = new Date(); return new Date(Date.UTC(h.getFullYear(), h.getMonth(), h.getDate())); }

  function pascoa(a) { // algoritmo de Gauss/Meeus
    const c = Math.floor(a / 100), n = a % 19, k = Math.floor((c - 17) / 25);
    let i = (c - Math.floor(c / 4) - Math.floor((c - k) / 3) + 19 * n + 15) % 30;
    i -= Math.floor(i / 28) * (1 - Math.floor(i / 28) * Math.floor(29 / (i + 1)) * Math.floor((21 - n) / 11));
    const j = (a + Math.floor(a / 4) + i + 2 - c + Math.floor(c / 4)) % 7;
    const l = i - j, m = 3 + Math.floor((l + 40) / 44);
    return new Date(Date.UTC(a, m - 1, l + 28 - 31 * Math.floor(m / 4)));
  }
  const pascoas = {};
  const pascoaDe = a => pascoas[a] || (pascoas[a] = pascoa(a));

  /* ---------- calendários ---------- */
  // Provimentos CSM 2.813/2025 (2026) e 2.850/2026 (2027), do TJSP.
  const TJSP = {
    '2026-02-16': 'Carnaval', '2026-02-17': 'Carnaval', '2026-04-02': 'Endoenças',
    '2026-04-20': 'Suspensão do expediente', '2026-06-04': 'Corpus Christi',
    '2026-06-05': 'Suspensão do expediente', '2026-07-09': 'Data Magna de São Paulo',
    '2026-07-10': 'Suspensão do expediente', '2026-10-28': 'Dia do Servidor Público',
    '2026-12-07': 'Suspensão do expediente', '2026-12-08': 'Dia da Justiça',
    '2027-02-08': 'Carnaval', '2027-02-09': 'Carnaval', '2027-03-25': 'Endoenças',
    '2027-05-27': 'Corpus Christi', '2027-05-28': 'Suspensão do expediente',
    '2027-07-09': 'Data Magna de São Paulo', '2027-09-06': 'Suspensão do expediente',
    '2027-10-11': 'Suspensão do expediente', '2027-10-28': 'Dia do Servidor Público',
    '2027-11-01': 'Suspensão do expediente', '2027-12-08': 'Dia da Justiça'
  };
  const TJSP_ANOS = [2026, 2027];
  const NACIONAIS = {
    '01-01': 'Confraternização Universal', '04-21': 'Tiradentes', '05-01': 'Dia do Trabalho',
    '09-07': 'Independência', '10-12': 'Nossa Senhora Aparecida', '11-02': 'Finados',
    '11-15': 'Proclamação da República', '11-20': 'Consciência Negra', '12-25': 'Natal'
  };
  const normTribunal = s => String(s || '').replace(/[-\s]/g, '').toUpperCase();
  const justicaFederal = t => t.startsWith('TRF') || ['STJ', 'STF', 'TST', 'STM', 'TSE'].includes(t);

  // Motivo de não haver expediente num dia (sem contar fim de semana e recesso).
  function feriado(d, tribunal, extras) {
    const t = normTribunal(tribunal), dia = iso(d), md = mmdd(d);
    if (NACIONAIS[md]) return NACIONAIS[md];
    const p = pascoaDe(d.getUTCFullYear());
    if (igual(d, soma(p, -2))) return 'Sexta-feira da Paixão';
    if (t === 'TJSP') {
      if (TJSP[dia]) return TJSP[dia];
    } else if (justicaFederal(t)) { // Lei 5.010/1966, art. 62
      if (igual(d, soma(p, -48)) || igual(d, soma(p, -47))) return 'Carnaval';
      if (igual(d, soma(p, -4)) || igual(d, soma(p, -3))) return 'Semana Santa (Lei 5.010/66)';
      if (md === '08-11') return 'Criação dos cursos jurídicos (Lei 5.010/66)';
      if (md === '11-01') return 'Lei 5.010/66';
      if (md === '12-08') return 'Dia da Justiça';
    }
    for (const f of extras || []) {
      if (f.data === dia && (!f.tribunal || normTribunal(f.tribunal) === t)) return f.nome || 'Feriado cadastrado por você';
    }
    return '';
  }
  function recesso(d) { const m = d.getUTCMonth() + 1, x = d.getUTCDate(); return (m === 12 && x >= 20) || (m === 1 && x <= 6); }
  function suspensao(d) { const m = d.getUTCMonth() + 1, x = d.getUTCDate(); return (m === 12 && x >= 20) || (m === 1 && x <= 20); }

  /* ---------- contagem ---------- */
  function contar(disp, dias, regime, tribunal, extras) {
    const d0 = parseDia(disp);
    if (!d0) throw new Error('data de disponibilização inválida');
    if (!(dias >= 1 && dias <= 730)) throw new Error('prazo deve ter de 1 a 730 dias');
    if (![UTEIS, PENAL, PENAL_URGENTE, ECA].includes(regime)) throw new Error('regime desconhecido: ' + regime);
    const semSuspensao = regime === PENAL_URGENTE || regime === ECA;
    const motivo = (d, parado) => {
      const f = feriado(d, tribunal, extras);
      if (f) return f;
      if (fimDeSemana(d)) return 'Fim de semana';
      if (!semSuspensao) {
        if (parado && suspensao(d)) return 'Suspensão de prazos (20/12 a 20/01)';
        if (recesso(d)) return 'Recesso forense';
      }
      return '';
    };
    const proximo = (d, parado) => { let n = 0; while (motivo(d, parado)) { d = soma(d, 1); if (++n > 400) throw new Error('calendário sem dia útil'); } return d; };
    const pub = proximo(soma(d0, 1), false);
    const ini = proximo(soma(pub, 1), true);
    let fim = ini;
    for (let n = 1; n < dias;) {
      fim = soma(fim, 1);
      if (regime === UTEIS) { if (motivo(fim, true)) continue; }
      else if (regime === PENAL && suspensao(fim)) continue;
      n++;
    }
    fim = proximo(fim, true);
    return {
      disponibilizacao: iso(d0), publicacao: iso(pub), inicio: iso(ini), vencimento: iso(fim),
      avisos: avisos(d0, ini, fim, regime, tribunal),
      // dias que faltam a partir de hoje (úteis no regime de dias úteis, corridos nos outros)
      restam(hoje) {
        const h = parseDia(hoje || hojeLocal());
        if (h > fim) return -1;
        let r = 0;
        for (let x = soma(h, 1); x <= fim; x = soma(x, 1)) if (regime !== UTEIS || !motivo(x, true)) r++;
        return r;
      }
    };
  }

  function avisos(disp, ini, fim, regime, tribunal) {
    const a = [], t = normTribunal(tribunal);
    if (t === 'TJSP') {
      for (let y = disp.getUTCFullYear(); y <= fim.getUTCFullYear(); y++)
        if (!TJSP_ANOS.includes(y)) a.push(`O calendário do TJSP de ${y} ainda não está no aplicativo. Só os feriados nacionais foram considerados.`);
    } else if (justicaFederal(t)) {
      a.push('Calendário da Lei 5.010/66. Portarias do próprio tribunal (como Corpus Christi) não estão incluídas.');
    } else {
      a.push('Para este tribunal só entram os feriados nacionais e o recesso. Confira o calendário local.');
    }
    for (const d of [ini, fim]) {
      if (igual(d, soma(pascoaDe(d.getUTCFullYear()), -46))) {
        a.push('O prazo começa ou termina na Quarta-feira de Cinzas, de expediente reduzido. O art. 224, § 1º, do CPC pode adiar um dia; o aplicativo manteve a data mais cedo.');
        break;
      }
    }
    let cruza = false;
    for (let d = disp; d <= fim && !cruza; d = soma(d, 1)) cruza = suspensao(d);
    if (cruza && regime === PENAL_URGENTE) a.push('Réu preso, Maria da Penha ou medida urgente: o prazo não para no recesso (CPP, art. 798-A).');
    if (cruza && regime === ECA) a.push('Há divergência sobre a suspensão de fim de ano nos processos do ECA. O aplicativo não suspendeu, por segurança.');
    a.push('Feriado municipal e indisponibilidade do sistema não entram. Confira na comarca.');
    return a;
  }

  /* ---------- leitura da publicação ---------- */
  const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const contem = (s, ...ps) => ps.some(p => s.includes(p));

  function identificar(i) {
    const t = normTribunal(i.tribunal);
    const cab = semAcento((i.orgao || '') + ' | ' + (i.classe || ''));
    const txt = semAcento(i.texto);
    if (t.startsWith('TRT') || t === 'TST') return { regime: UTEIS, ramo: 'trabalho' };
    if (contem(cab, 'violencia domestica', 'maria da penha', 'medidas protetivas')) return { regime: PENAL_URGENTE, ramo: 'penal' };
    if (contem(cab, 'juizado especial criminal', 'jecrim', 'termo circunstanciado')) return { regime: PENAL, ramo: 'jecrim' };
    if (contem(cab, 'criminal', 'crime', 'acao penal', 'inquerito', 'execucao penal', 'execucao da pena', 'execucoes penais', 'do juri', 'habeas corpus', 'auto de prisao')) {
      if (contem(txt, 'reu preso', 'prisao preventiva', 'acusado preso', 'encontra-se preso', 'custodiado')) return { regime: PENAL_URGENTE, ramo: 'penal' };
      return { regime: PENAL, ramo: 'penal' };
    }
    if (contem(cab, 'infancia')) return { regime: ECA, ramo: 'civel' };
    if (contem(cab, 'juizado especial', 'juizados especiais', 'recurso inominado', 'turma recursal', 'colegio recursal')) return { regime: UTEIS, ramo: 'jec' };
    return { regime: UTEIS, ramo: 'civel' };
  }

  const EXTENSO = { um: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, dez: 10, quinze: 15, vinte: 20, trinta: 30,
    'quarenta e cinco': 45, quarenta: 40, noventa: 90, sessenta: 60, 'vinte e quatro': 24, 'quarenta e oito': 48, 'setenta e duas': 72 };
  const NUM = String.raw`(\d{1,3}|vinte e quatro|quarenta e oito|quarenta e cinco|quarenta|noventa|setenta e duas|dois|duas|tres|quatro|cinco|seis|sete|oito|dez|quinze|vinte|trinta|sessenta|um)\s*(?:\([^)]{1,30}\))?\s*(dias?|horas)`;
  const RE_PRAZO = new RegExp(String.raw`prazos?(?:\s+para\s+[a-z ]{3,40})?\s*:?\s*(?:(?:legal|comum|sucessivo|subsequente|improrrogavel|maximo|preclusivo|peremptorio|de|em|ate|por)\s+)*` + NUM, 'dg');
  const RE_EM = new RegExp(String.raw`(?:manifest\w+|diga\w*|intim\w+|junt\w+|apresent\w+|comprov\w+|recolh\w+|regulariz\w+|emend\w+|cumpr\w+|pag\w+|contest\w+|especifi\w+|provid\w+|inform\w+|encaminh\w+|indi\w+|efetu\w+|fic\w+|ciencia)[^.;\n]{0,160}?\b(?:em|dentro de|no prazo de|ate)\s+` + NUM, 'dg');
  const RE_SOLTO = new RegExp(String.raw`,\s*` + NUM + String.raw`\s*(?:uteis)?\s*,\s*sob pena`, 'dg');
  const RE_ESPERA = /(?:aguard\w+|suspen\w+|sobrest\w+|arquiv\w+|segredo|sigilo|resposta|validade|edital\s\w+)[^.;]{0,60}$/;
  const numero = s => /^\d+$/.test(s) ? parseInt(s, 10) : (EXTENSO[s] || 0);

  // Sugere os prazos da publicação; o primeiro é o principal. Sempre "a conferir".
  function sugerir(i) {
    const m = identificar(i);
    const txt = semAcento(i.texto).split(/\s+/).filter(Boolean).join(' ');
    let menor = 0, desc = '';
    for (const re of [RE_PRAZO, RE_EM, RE_SOLTO]) {
      re.lastIndex = 0;
      for (const x of txt.matchAll(re)) {
        const inicioNum = x.indices[1][0];
        const fimMatch = x.index + x[0].length;
        const depois = txt.slice(fimMatch, fimMatch + 20).trim();
        if (RE_ESPERA.test(txt.slice(Math.max(0, x.index - 70), inicioNum)) || depois.startsWith('antes') || depois.startsWith('de antecedencia')) continue;
        let n = numero(x[1]), f = `Prazo escrito na publicação ("${x[0].trim().slice(0, 80)}")`;
        if (x[2] === 'horas') { f = `Escrito em horas na publicação (${x[1]} horas). Confira a contagem`; n = Math.max(1, Math.floor(n / 24)); }
        if (n > 0 && (menor === 0 || n < menor)) { menor = n; desc = f; }
      }
    }
    const doc = semAcento(i.tipoDocumento);
    const ini = txt.slice(0, 400);
    let tipo = '';
    if (contem(doc, 'sentenca')) tipo = 'sentenca';
    else if (contem(doc, 'acordao', 'ementa')) tipo = 'acordao';
    else if (contem(doc, 'decisao') && contem(doc, 'despacho')) tipo = 'misto';
    else if (contem(doc, 'decisao')) tipo = 'decisao';
    else if (contem(doc, 'despacho', 'ato ordinatorio')) tipo = '';
    else if (contem(txt, 'julgo procedente', 'julgo improcedente', 'julgo parcialmente procedente', 'julgo extint', 'homologo o acordo', 'homologo, por sentenca')) tipo = 'sentenca';
    else if (contem(ini, 'acordao', 'acordam') || contem(txt, 'negaram provimento', 'deram provimento', 'nao conheceram do recurso')) tipo = 'acordao';

    const p = (titulo, dias, fundamento) => ({ titulo, dias, regime: m.regime, fundamento, origem: 'regra' });
    let r = [];
    switch (tipo + '/' + m.ramo) {
      case 'sentenca/civel':
        r = m.regime === ECA ? [p('Apelação', 10, 'ECA, art. 198, II'), p('Embargos de declaração', 5, 'ECA, art. 198, II')]
          : [p('Apelação', 15, 'CPC, art. 1.003, § 5º'), p('Embargos de declaração', 5, 'CPC, art. 1.023')]; break;
      case 'misto/civel':
        r = [p('Manifestação', 5, 'Sem prazo escrito: 5 dias (CPC, art. 218, § 3º)')];
        if (m.regime === UTEIS) r.push(p('Agravo de instrumento, se for decisão', 15, 'CPC, art. 1.003, § 5º'), p('Embargos de declaração, se for decisão', 5, 'CPC, art. 1.023'));
        break;
      case 'sentenca/trabalho': r = [p('Recurso ordinário', 8, 'CLT, art. 895, I'), p('Embargos de declaração', 5, 'CLT, art. 897-A')]; break;
      case 'sentenca/jec': r = [p('Recurso inominado', 10, 'Lei 9.099/95, art. 42'), p('Embargos de declaração', 5, 'Lei 9.099/95, art. 49')]; break;
      case 'sentenca/jecrim': r = [p('Apelação', 10, 'Lei 9.099/95, art. 82, § 1º'), p('Embargos de declaração', 5, 'Lei 9.099/95, art. 83, § 1º')]; break;
      case 'sentenca/penal': r = [p('Apelação', 5, 'CPP, art. 593'), p('Embargos de declaração', 2, 'CPP, art. 382')]; break;
      case 'acordao/civel': r = [p('Recurso especial ou extraordinário', 15, 'CPC, art. 1.003, § 5º'), p('Embargos de declaração', 5, 'CPC, art. 1.023')]; break;
      case 'acordao/trabalho': r = [p('Recurso de revista', 8, 'CLT, art. 896'), p('Embargos de declaração', 5, 'CLT, art. 897-A')]; break;
      case 'acordao/jec': r = [p('Recurso extraordinário', 15, 'CPC, art. 1.003, § 5º'), p('Embargos de declaração', 5, 'Lei 9.099/95, art. 49')]; break;
      case 'acordao/penal': case 'acordao/jecrim':
        r = [p('Recurso especial ou extraordinário', 15, 'CPC, art. 1.003, § 5º, e CPP, art. 798'), p('Embargos de declaração', 2, 'CPP, art. 619')]; break;
      case 'decisao/civel':
        r = m.regime === ECA ? [p('Agravo de instrumento', 10, 'ECA, art. 198, II'), p('Embargos de declaração', 5, 'ECA, art. 198, II')]
          : [p('Agravo de instrumento', 15, 'CPC, art. 1.003, § 5º'), p('Embargos de declaração', 5, 'CPC, art. 1.023')]; break;
      case 'decisao/penal': r = [p('Recurso em sentido estrito', 5, 'CPP, art. 586'), p('Embargos de declaração', 2, 'CPP, art. 382')]; break;
    }
    if (menor > 0) {
      const e = { ...p('Cumprir ou se manifestar', menor, desc), origem: 'texto' };
      if (tipo === 'misto' && r.length) r = [e, ...r.slice(1)];
      else if (r.length && r[0].dias < menor) r = [r[0], e, ...r.slice(1)];
      else r = [e, ...r];
    }
    if (!r.length) r.push(p('Manifestação', 5, 'Sem prazo escrito: 5 dias (CPC, art. 218, § 3º)'));
    return r;
  }

  const NOME_REGIME = { [UTEIS]: 'dias úteis', [PENAL]: 'dias corridos (CPP, art. 798)', [PENAL_URGENTE]: 'dias corridos, sem suspensão no recesso', [ECA]: 'dias corridos (ECA, art. 152, § 2º)' };

  const api = { UTEIS, PENAL, PENAL_URGENTE, ECA, NOME_REGIME, parseDia, iso, pascoa, feriado, recesso, suspensao, contar, identificar, sugerir, semAcento, normTribunal, TJSP_ANOS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Prazos = api;
})(typeof self !== 'undefined' ? self : this);
