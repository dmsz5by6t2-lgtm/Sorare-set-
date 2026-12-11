// Teste ao nivel da equipa: a probabilidade de passar o alvo que o modelo da a uma equipa de 5 acerta?
// Uso: node teste/equipas.js   (depois de node teste/recolher.js e node teste/avaliar.js)
// Como funciona, com os jogos guardados em dados/jogos:
//   - divide o periodo em janelas de 3 dias e meio (como o horizonte do otimizador);
//   - em cada janela sorteia varias "colecoes de cartas" entre os titulares desses jogos
//     (8 guarda-redes, 15 defesas, 15 medios, 12 avancados) e escolhe, como o otimizador,
//     a equipa com maior media prevista: GR, DEF, MED, AV e um extra de campo, capitao com +50 %;
//   - simula a pontuacao total da equipa com golos partilhados entre colegas do mesmo jogo;
//   - compara a probabilidade prevista de passar 260, 300, 340 e 380 pontos com o que aconteceu.
// So titulares: mede as caudas e a ligacao entre jogadores, nao a probabilidade de titular.
// Bonus das cartas a 1 (sem bonus); os alvos estao escolhidos para dar probabilidades variadas.
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./avaliar');
const M = require('./modelo');

const JANELA = 3.5 * 24 * 3600000;
const COLECOES = 25;           // colecoes sorteadas por janela
const SIMS = 4000;             // cenarios por equipa
const ALVOS = [260, 300, 340, 380];
const TAM = { Goalkeeper: 8, Defender: 15, Midfielder: 15, Forward: 12 };

const d = (x, c) => x.toFixed(c === undefined ? 3 : c).replace('.', ',');
const pc = (x) => Math.round(x * 100) + ' %';

function sorteio(l, n, rnd) {
  const a = l.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

// medias previstas de cada titular (para a escolha da equipa)
function medias(alvos, th) {
  M.semear(4242);
  const m = new Map();
  for (const a of alvos) { const arr = M.preverTitular(a, a.pr, th, 300, null, false); let s = 0; for (const x of arr) s += x; m.set(a, s / arr.length); }
  return m;
}

function montarEquipas(alvos, media, semente) {
  // gerador proprio para as colecoes serem as mesmas para todos os modelos
  let s = semente || 99; const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const t0 = alvos[0].t;
  const janelas = {};
  alvos.forEach((a) => { const k = Math.floor((a.t - t0) / JANELA); (janelas[k] = janelas[k] || []).push(a); });
  const equipas = [];
  Object.keys(janelas).forEach((k) => {
    const l = janelas[k];
    const porPos = {}; l.forEach((a) => (porPos[a.pos] = porPos[a.pos] || []).push(a));
    if (Object.keys(TAM).some((p) => !porPos[p] || porPos[p].length < TAM[p])) return;
    for (let c = 0; c < COLECOES; c++) {
      const col = {}; Object.keys(TAM).forEach((p) => { col[p] = sorteio(porPos[p], TAM[p], rnd); });
      // um jogador so pode entrar uma vez
      const melhor = (lista, usados) => lista.filter((a) => !usados.has(a.slug)).sort((x, y) => media.get(y) - media.get(x))[0];
      const usados = new Set(), eq = [];
      for (const p of ['Goalkeeper', 'Defender', 'Midfielder', 'Forward']) { const a = melhor(col[p], usados); eq.push(a); usados.add(a.slug); }
      const extra = melhor(col.Defender.concat(col.Midfielder, col.Forward), usados);
      eq.push(extra);
      let cap = 0; eq.forEach((a, i) => { if (media.get(a) > media.get(eq[cap])) cap = i; });
      equipas.push({ eq, cap, t: Math.min(...eq.map((a) => a.t)) });
    }
  });
  return equipas;
}

// simulacao conjunta da equipa: golos de cada jogo partilhados por todos os colegas desse jogo
function simularEquipa(e, th) {
  const porJogo = {};
  const golosEq = new Map();
  e.eq.forEach((a) => {
    if (!porJogo[a.id]) {
      // lFor e lAg de um jogador da casa: golos da casa e golos dos visitantes
      const lCasa = a.ehCasa ? a.pr.lFor : a.pr.lAg, lFora = a.ehCasa ? a.pr.lAg : a.pr.lFor;
      const gC = new Int8Array(SIMS), gF = new Int8Array(SIMS);
      for (let k = 0; k < SIMS; k++) { gC[k] = M.poisson(lCasa); gF[k] = M.poisson(lFora); }
      porJogo[a.id] = { gC, gF };
    }
    const j = porJogo[a.id];
    golosEq.set(a, a.ehCasa ? { m: j.gC, s: j.gF } : { m: j.gF, s: j.gC });
  });
  const tot = new Float64Array(SIMS);
  e.eq.forEach((a, i) => {
    const arr = M.preverTitular(a, a.pr, th, SIMS, golosEq.get(a), false);
    const f = i === e.cap ? 1.5 : 1;
    for (let k = 0; k < SIMS; k++) tot[k] += arr[k] * f;
  });
  return tot;
}

function testar(equipas, th, nome, log) {
  M.semear(31337);
  const casos = [];
  let zs = 0, zs2 = 0, nz = 0, vies = 0;
  const pit = new Array(10).fill(0);
  for (const e of equipas) {
    const tot = simularEquipa(e, th);
    const real = e.eq.reduce((s, a, i) => s + a.y * (i === e.cap ? 1.5 : 1), 0);
    let m = 0, m2 = 0; for (const x of tot) { m += x; m2 += x * x; } m /= SIMS; const sd = Math.sqrt(m2 / SIMS - m * m);
    const z = (real - m) / sd; zs += z; zs2 += z * z; nz++; vies += m - real;
    let ab = 0; for (const x of tot) if (x < real) ab++;
    pit[Math.min(9, Math.floor(ab / SIMS * 10))]++;
    for (const T of ALVOS) { let k = 0; for (const x of tot) if (x >= T) k++; casos.push({ p: k / SIMS, o: real >= T ? 1 : 0, T }); }
  }
  const brier = casos.reduce((s, c) => s + (c.p - c.o) ** 2, 0) / casos.length;
  const mz = zs / nz, sdz = Math.sqrt(zs2 / nz - mz * mz);
  log(nome + ': ' + equipas.length + ' equipas. Pontuação prevista menos real: ' + d(vies / nz, 1) + '. Brier: ' + d(brier, 4) +
    '. Desvio dos erros padronizados: ' + d(sdz, 2) + ' (1 é o ideal; acima de 1, o modelo é otimista na confiança).');
  log('  Distribuição do resultado real dentro da previsão, em décimos (o ideal é 10 % em cada): ' + pit.map((c) => Math.round(100 * c / nz)).join(', ') + '.');
  const faixas = [[0, 0.05], [0.05, 0.15], [0.15, 0.3], [0.3, 0.5], [0.5, 0.7], [0.7, 0.85], [0.85, 0.95], [0.95, 1.01]];
  faixas.forEach(([a, b]) => {
    const f = casos.filter((c) => c.p >= a && c.p < b);
    if (f.length < 10) return;
    log('  Previsto entre ' + Math.round(a * 100) + ' e ' + Math.min(100, Math.round(b * 100)) + ' %: ' + f.length + ' casos, previsto ' +
      pc(f.reduce((s, c) => s + c.p, 0) / f.length) + ', passou de facto ' + pc(f.reduce((s, c) => s + c.o, 0) / f.length) + '.');
  });
  return { equipas: equipas.length, vies: vies / nz, brier, sdz, pit: pit.map((c) => Math.round(100 * c / nz)) };
}

function principal() {
  const linhas = [];
  const log = (t) => { console.log(t); linhas.push(t); };
  const res = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'dados', 'resultado-teste.json'), 'utf8'));
  const { jogos, porJogador } = A.carregar();
  const alvos = A.construirAlvos(jogos, porJogador);
  const corte = alvos[res.treino].t;
  const out = { data: new Date().toISOString() };
  for (const [nome, th] of [['Versão 5.1', M.PARAM_V51], ['Versão 5.2', M.PARAM_V52], ['Versão 5.3', M.PARAM_V53]]) {
    // cada modelo escolhe as suas proprias equipas, como faria o otimizador
    const eqs = montarEquipas(alvos, medias(alvos, th));
    const valid = eqs.filter((e) => e.t >= corte);
    log('');
    out[nome] = { todas: testar(eqs, th, nome + ', todo o período', log), validacao: testar(valid, th, nome + ', só validação (depois de ' + new Date(corte).toISOString().slice(0, 10) + ')', log) };
  }
  out.texto = linhas;
  fs.writeFileSync(path.join(__dirname, '..', 'dados', 'resultado-equipas.json'), JSON.stringify(out, null, 1));
  log('');
  log('Resultado guardado em dados/resultado-equipas.json.');
}

if (require.main === module) principal();
module.exports = { montarEquipas, simularEquipa, testar, medias };
