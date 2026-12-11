// Ligacao entre jogadores do mesmo jogo: colegas e adversarios, por pares de posicoes.
// Compara a correlacao real dos residuos (real menos media prevista) com a do modelo.
// Uso: node teste/adversarios.js
'use strict';
const A = require('./avaliar');
const M = require('./modelo');

const POS = ['Goalkeeper', 'Defender', 'Midfielder', 'Forward'];
const CURTO = { Goalkeeper: 'GR', Defender: 'DEF', Midfielder: 'MED', Forward: 'AV' };
const NS = 1200;          // cenarios por par no modelo
const MAX_PARES = 160;    // pares simulados por tipo

function corr(x, y) {
  const n = x.length; let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; } mx /= n; my /= n;
  let sxy = 0, sx = 0, sy = 0; for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sx += a * a; sy += b * b; }
  return sxy / Math.sqrt(sx * sy);
}

// pares do mesmo jogo, por tipo: 'C|DEF-AV' colegas, 'A|DEF-AV' adversarios
function pares(alvos) {
  const porJogo = {};
  alvos.forEach((a) => (porJogo[a.id] = porJogo[a.id] || []).push(a));
  const tipos = {};
  Object.values(porJogo).forEach((l) => {
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      let a = l[i], b = l[j];
      if (POS.indexOf(a.pos) > POS.indexOf(b.pos)) [a, b] = [b, a];
      const k = (a.eq === b.eq ? 'C' : 'A') + '|' + CURTO[a.pos] + '-' + CURTO[b.pos];
      (tipos[k] = tipos[k] || []).push([a, b]);
    }
  });
  return tipos;
}

function mediasDe(alvos, th) {
  M.semear(777);
  const m = new Map();
  alvos.forEach((a) => { const arr = M.preverTitular(a, a.pr, th, 400, null, false); let s = 0; for (const x of arr) s += x; m.set(a, s / arr.length); });
  return m;
}

// correlacao no modelo para um par: golos e dominio do jogo partilhados
function corrModelo(a, b, th) {
  const lCasa = a.ehCasa ? a.pr.lFor : a.pr.lAg, lFora = a.ehCasa ? a.pr.lAg : a.pr.lFor;
  const gC = new Int8Array(NS), gF = new Int8Array(NS), z = new Float64Array(NS), zn = new Float64Array(NS);
  for (let k = 0; k < NS; k++) { gC[k] = M.poisson(lCasa); gF[k] = M.poisson(lFora); z[k] = M.normal(); zn[k] = -z[k]; }
  const g = (p) => (p.ehCasa ? { m: gC, s: gF, z } : { m: gF, s: gC, z: zn });
  return corr(Array.from(M.preverTitular(a, a.pr, th, NS, g(a), false)), Array.from(M.preverTitular(b, b.pr, th, NS, g(b), false)));
}

function analisar(alvos, tipos, th, medias) {
  M.semear(4321);
  const out = {};
  Object.keys(tipos).sort().forEach((k) => {
    const l = tipos[k];
    const px = l.map(([a]) => a.y - medias.get(a)), py = l.map(([, b]) => b.y - medias.get(b));
    const passo = Math.max(1, Math.floor(l.length / MAX_PARES));
    const cm = [];
    for (let i = 0; i < l.length && cm.length < MAX_PARES; i += passo) cm.push(corrModelo(l[i][0], l[i][1], th));
    out[k] = { n: l.length, real: corr(px, py), modelo: M.media(cm) };
  });
  return out;
}

function erro(r) {
  // soma dos quadrados das diferencas, pesada pelo numero de pares (raiz)
  let s = 0; Object.values(r).forEach((x) => { s += Math.sqrt(x.n) * (x.real - x.modelo) ** 2; }); return s;
}

function mostrar(nome, r, log) {
  log(nome + ' (real contra modelo):');
  Object.keys(r).forEach((k) => log('  ' + (k[0] === 'C' ? 'colegas ' : 'adversários ') + k.slice(2) + ': ' + r[k].n + ' pares, ' +
    r[k].real.toFixed(3) + ' contra ' + r[k].modelo.toFixed(3)));
  log('  Erro pesado: ' + erro(r).toFixed(3));
}

function principal() {
  const log = (t) => console.log(t);
  const { jogos, porJogador } = A.carregar();
  const alvos = A.construirAlvos(jogos, porJogador);
  const tipos = pares(alvos);
  const base = M.PARAM_V53;
  const med = mediasDe(alvos, base);
  const variantes = [['5.3 atual', base]];
  const arg = process.argv[2];
  if (arg) variantes.push(['variante', Object.assign({}, base, JSON.parse(arg))]);
  for (const [nome, th] of variantes) mostrar(nome, analisar(alvos, tipos, th, med), log);
}

if (require.main === module) principal();
module.exports = { pares, analisar, mediasDe, erro };
