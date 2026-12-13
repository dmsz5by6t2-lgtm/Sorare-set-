// A regra do par do mesmo clube ajuda a passar os niveis?
// Uso: node teste/par.js
// Com os jogos guardados (so titulares, como em teste/equipas.js):
//   - janelas de 3 dias e meio; em cada uma, colecoes sorteadas de cartas (8 GR, 15 DEF, 15 MED, 12 AV);
//   - para cada alvo do Arcade, escolhe a equipa com maior probabilidade simulada de passar, como o otimizador
//     (atalho pela aproximacao normal, depois simulacao conjunta com golos partilhados das 150 melhores, capitao incluido),
//     uma vez sem regra e outra com a regra do par (GR e defesa, medio e avancado, ou dois avancados do mesmo clube e jogo);
//   - compara a frequencia real de passar e a probabilidade prevista.
// Limite: so titulares (nao mede o risco de nao jogar) e cartas sem bonus.
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./avaliar');
const M = require('./modelo');

const JANELA = 3.5 * 24 * 3600000;
const COLECOES = +(process.env.COLECOES || 12);
const SIMS = 2000;
const ALVOS = [260, 300, 360, 400, 440, 480];
const TAM = { Goalkeeper: 8, Defender: 15, Midfielder: 15, Forward: 12 };
const th = M.PARAM_V58;

function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }

function parValido(a, b) {
  if (a.id !== b.id || a.eq !== b.eq || a.slug === b.slug) return false;
  const ps = [a.pos, b.pos].sort().join('+');
  return ps === 'Defender+Goalkeeper' || ps === 'Forward+Midfielder' || ps === 'Forward+Forward';
}
function temPar(eq) { for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) if (parValido(eq[i], eq[j])) return true; return false; }

function principal() {
  const linhas = [];
  const log = (t) => { console.log(t); linhas.push(t); };
  const { jogos, porJogador } = A.carregar();
  const alvos = A.construirAlvos(jogos, porJogador);
  const t0 = alvos[0].t;
  const janelas = {};
  alvos.forEach((a) => { const k = Math.floor((a.t - t0) / JANELA); (janelas[k] = janelas[k] || []).push(a); });
  let s = 777; const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const sorteio = (l, n) => { const a = l.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };
  M.semear(4242);

  const res = { sem: {}, com: {} };
  ALVOS.forEach((T) => { res.sem[T] = { n: 0, real: 0, prev: 0 }; res.com[T] = { n: 0, real: 0, prev: 0, semPar: 0 }; });
  let colecoes = 0, jaTinhaPar = {};
  ALVOS.forEach((T) => { jaTinhaPar[T] = 0; });
  const dif = {}; ALVOS.forEach((T) => { dif[T] = { soSem: 0, soCom: 0 }; });

  for (const k of Object.keys(janelas)) {
    const l = janelas[k];
    const porPos = {}; l.forEach((a) => (porPos[a.pos] = porPos[a.pos] || []).push(a));
    if (Object.keys(TAM).some((p) => !porPos[p] || porPos[p].length < TAM[p])) continue;
    // simulacao conjunta de todos os titulares da janela: golos de cada jogo partilhados
    const golosJogo = {};
    const sim = new Map();
    for (const a of l) {
      if (!golosJogo[a.id]) {
        const lC = a.ehCasa ? a.pr.lFor : a.pr.lAg, lF = a.ehCasa ? a.pr.lAg : a.pr.lFor;
        const gC = new Int8Array(SIMS), gF = new Int8Array(SIMS);
        for (let i = 0; i < SIMS; i++) { gC[i] = M.poisson(lC); gF[i] = M.poisson(lF); }
        golosJogo[a.id] = { gC, gF };
      }
      const g = golosJogo[a.id];
      const arr = M.preverTitular(a, a.pr, th, SIMS, a.ehCasa ? { m: g.gC, s: g.gF } : { m: g.gF, s: g.gC }, false);
      let m = 0, m2 = 0; for (const x of arr) { m += x; m2 += x * x; } m /= SIMS;
      a.sim = arr; a.mb = m; a.vb = m2 / SIMS - m * m;
    }
    for (let c = 0; c < COLECOES; c++) {
      colecoes++;
      const col = []; Object.keys(TAM).forEach((p) => { sorteio(porPos[p], TAM[p]).forEach((a) => col.push(a)); });
      const top = (pos, n) => {
        const x = col.filter((a) => a.pos === pos);
        const a1 = x.slice().sort((p, q) => q.mb - p.mb).slice(0, n), a2 = x.slice().sort((p, q) => (q.mb + Math.sqrt(q.vb)) - (p.mb + Math.sqrt(p.vb))).slice(0, n);
        return Array.from(new Set(a1.concat(a2)));
      };
      const G = top('Goalkeeper', 4), D = top('Defender', 7), Mm = top('Midfielder', 7), F = top('Forward', 7), X = Array.from(new Set(D.concat(Mm, F)));
      const pares = (pa, pb, mesmo) => {
        const r = [];
        col.filter((a) => a.pos === pa).forEach((a) => col.filter((b) => b.pos === pb).forEach((b) => {
          if (!parValido(a, b)) return; if (mesmo && a.slug >= b.slug) return; r.push([a, b]);
        }));
        return r.sort((p, q) => q[0].mb + q[1].mb - p[0].mb - p[1].mb).slice(0, 15);
      };
      const tentSem = [[G, D, Mm, F, X]];
      const tentCom = [];
      pares('Goalkeeper', 'Defender').forEach((p) => tentCom.push([[p[0]], [p[1]], Mm, F, X]));
      pares('Midfielder', 'Forward').forEach((p) => tentCom.push([G, D, [p[0]], [p[1]], X]));
      pares('Forward', 'Forward', true).forEach((p) => tentCom.push([G, D, Mm, [p[0]], [p[1]]]));
      for (const T of ALVOS) {
        const passou = {};
        for (const [modo, tent] of [['sem', tentSem], ['com', tentCom]]) {
          if (!tent.length) { res.com[T].semPar++; continue; }
          let cand = [], vistos = new Set();
          for (const L of tent) for (const g of L[0]) for (const d of L[1]) for (const m of L[2]) for (const f of L[3]) for (const x of L[4]) {
            const eq = [g, d, m, f, x];
            if (new Set(eq.map((a) => a.slug)).size < 5) continue;
            const ch = eq.map((a) => a.slug).sort().join(','); if (vistos.has(ch)) continue; vistos.add(ch);
            let mu = 0, va = 0; eq.forEach((a) => { mu += a.mb; va += a.vb; });
            for (let cap = 0; cap < 5; cap++) {
              const c2 = eq[cap], m2 = mu + 0.5 * c2.mb, v2 = va - c2.vb + 2.25 * c2.vb;
              cand.push({ eq, cap, p: 1 - normCdf((T - m2) / Math.sqrt(v2 * 1.15)) });
            }
          }
          cand.sort((p, q) => q.p - p.p); cand = cand.slice(0, 150);
          let melhor = null;
          for (const c3 of cand) {
            let ok = 0;
            for (let i = 0; i < SIMS; i++) { let t = 0; for (let j = 0; j < 5; j++) t += c3.eq[j].sim[i] * (j === c3.cap ? 1.5 : 1); if (t >= T) ok++; }
            c3.ps = ok / SIMS; if (!melhor || c3.ps > melhor.ps) melhor = c3;
          }
          const real = melhor.eq.reduce((t, a, j) => t + a.y * (j === melhor.cap ? 1.5 : 1), 0);
          passou[modo] = real >= T;
          const r = res[modo][T]; r.n++; r.real += real >= T ? 1 : 0; r.prev += melhor.ps;
          if (modo === 'sem' && temPar(melhor.eq)) jaTinhaPar[T]++;
        }
        if (passou.sem !== undefined && passou.com !== undefined) { if (passou.sem && !passou.com) dif[T].soSem++; if (passou.com && !passou.sem) dif[T].soCom++; }
      }
    }
  }
  log('Coleções testadas: ' + colecoes + ' (' + COLECOES + ' por janela de 3 dias e meio). Só titulares, cartas sem bónus.');
  for (const T of ALVOS) {
    const a = res.sem[T], b = res.com[T];
    log('Alvo ' + T + ': sem regra passou ' + (100 * a.real / a.n).toFixed(1) + ' % (previsto ' + (100 * a.prev / a.n).toFixed(1) + ' %); com a regra passou ' +
      (100 * b.real / Math.max(1, b.n)).toFixed(1) + ' % (previsto ' + (100 * b.prev / Math.max(1, b.n)).toFixed(1) + ' %). A melhor equipa sem regra já tinha par em ' +
      Math.round(100 * jaTinhaPar[T] / a.n) + ' % dos casos. Coleções sem par possível: ' + b.semPar + '. Na mesma coleção: só sem regra passou ' + dif[T].soSem + ' vezes, só com a regra ' + dif[T].soCom + '.');
  }
  fs.writeFileSync(path.join(__dirname, '..', 'dados', 'resultado-par.json'), JSON.stringify({ data: new Date().toISOString(), res, texto: linhas }, null, 1));
}

if (require.main === module) principal();
