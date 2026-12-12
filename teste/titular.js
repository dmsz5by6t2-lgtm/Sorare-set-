// Probabilidade de titular a partir do historico: contar todos os jogos da equipa, ou so os jogos em que o jogador foi convocado?
// Uso: node teste/titular.js   (precisa dos jogos guardados com o campo cv, formato 2 de teste/recolher.js)
// Para cada jogador e jogo, olha para os 10 jogos anteriores da equipa e tenta prever se foi titular.
//   A (versao 5.9): titular em k dos 10 jogos, contando os jogos em que nao foi convocado como nao titular.
//   B: titular em k dos c jogos em que foi convocado (banco sem jogar conta; nao convocado fica de fora).
//   C: como B, mas com a proporcao encolhida para a media quando ha poucos jogos convocados (experimental).
//   L: regressao logistica com os ultimos jogos (a formula da versao 5.10 do otimizador).
// As tabelas sao feitas na primeira parte do periodo (treino) e medidas na segunda (validacao), com Brier e log loss.
'use strict';
const fs = require('fs');
const path = require('path');

const PASTA_JOGOS = path.join(__dirname, '..', 'dados', 'jogos');
const FRACAO_TREINO = 0.65;

function carregar() {
  const por = {};
  let semCv = 0;
  for (const f of fs.readdirSync(PASTA_JOGOS)) {
    const j = JSON.parse(fs.readFileSync(path.join(PASTA_JOGOS, f), 'utf8'));
    if (j.estado !== 'played') continue;
    for (const p of j.jog) {
      if (p.cv === undefined) semCv++;
      (por[p.s] = por[p.s] || []).push({ d: j.data, tit: !!p.tit, min: p.min || 0, cv: p.cv !== false, eq: p.eq, pos: p.pos, convocadoAgora: p.cv });
    }
  }
  return { por, semCv };
}

function casos(por) {
  const out = [];
  for (const s in por) {
    const l = por[s].sort((a, b) => (a.d < b.d ? -1 : 1));
    for (let i = 10; i < l.length; i++) {
      const x = l[i];
      // so interessa prever para quem foi convocado (quem nao foi convocado nao entra numa equipa do Arcade com probabilidade alta)
      const u = l.slice(i - 10, i);
      const k = u.filter((y) => y.tit).length;
      const conv = u.filter((y) => y.cv);
      const kc = conv.filter((y) => y.tit).length;
      const u3 = u.slice(-3);
      out.push({ d: x.d, tit: x.tit ? 1 : 0, cvAgora: x.cv, k, c: conv.length, kc, ultCv: u[u.length - 1].cv, k3: u3.filter((y) => y.tit).length, c3: u3.filter((y) => y.cv).length });
    }
  }
  out.sort((a, b) => (a.d < b.d ? -1 : 1));
  return out;
}

function tabela(l, chave, nB) {
  const t = Array.from({ length: nB }, () => [0, 0]);
  l.forEach((x) => { const b = chave(x); t[b][0]++; t[b][1] += x.tit; });
  const base = l.reduce((s, x) => s + x.tit, 0) / l.length;
  return t.map(([n, s]) => (s + 2 * base) / (n + 2));
}

function medir(l, prever) {
  let br = 0, ll = 0;
  l.forEach((x) => { const p = Math.min(0.995, Math.max(0.005, prever(x))); br += (p - x.tit) ** 2; ll -= x.tit ? Math.log(p) : Math.log(1 - p); });
  return { brier: br / l.length, logloss: ll / l.length };
}

function principal() {
  const linhas = [];
  const log = (t) => { console.log(t); linhas.push(t); };
  const { por, semCv } = carregar();
  if (semCv) log('Aviso: ' + semCv + ' registos sem o campo cv (jogos no formato antigo). Corre primeiro node teste/recolher.js.');
  const todos = casos(por);
  const corte = Math.floor(todos.length * FRACAO_TREINO);
  const treino = todos.slice(0, corte), valid = todos.slice(corte);
  log('Casos: ' + todos.length + ' (treino ' + treino.length + ', validação ' + valid.length + ').');
  const naoConv = todos.filter((x) => x.c < 10).length;
  log('Casos com pelo menos um jogo não convocado nos 10 anteriores: ' + naoConv + ' (' + Math.round(100 * naoConv / todos.length) + ' %).');

  const chA = (x) => x.k;
  const chB = (x) => (x.c >= 3 ? Math.round(10 * x.kc / x.c) : 11);
  const tA = tabela(treino, chA, 11), tB = tabela(treino, chB, 12);
  const base = treino.reduce((s, x) => s + x.tit, 0) / treino.length;
  const prevC = (n0) => (x) => {
    const pr = (x.kc + n0 * base) / (x.c + n0);
    return tB[Math.min(10, Math.round(10 * pr))];
  };
  const fmt = (r) => 'Brier ' + r.brier.toFixed(4) + ', log loss ' + r.logloss.toFixed(4);
  for (const [nome, l] of [['Validação, todos os casos', valid], ['Validação, só convocados para o jogo', valid.filter((x) => x.cvAgora)],
    ['Validação, convocados e com jogos não convocados nos 10 anteriores', valid.filter((x) => x.cvAgora && x.c < 10)]]) {
    log('');
    log(nome + ': ' + l.length + ' casos.');
    log('  A, contar todos os jogos (5.9): ' + fmt(medir(l, (x) => tA[chA(x)])));
    log('  B, só jogos convocado: ' + fmt(medir(l, (x) => tB[chB(x)])));
    [1, 2, 3].forEach((n0) => log('  C, só jogos convocado, encolhido com ' + n0 + ': ' + fmt(medir(l, prevC(n0)))));
  }
  // L: formula da versao 5.10 (coeficientes afinados no treino)
  const W = [-4.92, -0.37, 3.21, 0.19, 1.04, 0.72, 2.10];
  const prevL = (x) => { const z = W[0] + W[1] * x.k / 10 + W[2] * (x.c ? x.kc / x.c : 0) + W[3] * x.c / 10 + W[4] * x.k3 / 3 + W[5] * x.c3 / 3 + W[6] * (x.ultCv ? 1 : 0); return 1 / (1 + Math.exp(-z)); };
  log('');
  log('Fórmula da 5.10 (L) na validação: todos ' + fmt(medir(valid, prevL)) + '; convocados ' + fmt(medir(valid.filter((x) => x.cvAgora), prevL)) +
    '; convocados com faltas ' + fmt(medir(valid.filter((x) => x.cvAgora && x.c < 10), prevL)) + '.');
  log('');
  log('Tabela A (titular em k dos 10, k de 0 a 10): ' + tA.map((p) => Math.round(100 * p)).join(', ') + ' %.');
  log('Tabela B (proporção de titular nos jogos convocado, de 0 a 10 décimos; último: menos de 3 jogos convocado): ' + tB.map((p) => Math.round(100 * p)).join(', ') + ' %.');
  fs.writeFileSync(path.join(__dirname, '..', 'dados', 'resultado-titular.json'), JSON.stringify({ data: new Date().toISOString(), tA, tB, texto: linhas }, null, 1));
}

if (require.main === module) principal();
