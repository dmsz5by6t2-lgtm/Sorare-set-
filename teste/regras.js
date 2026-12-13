// Ha alguma regra conservadora que aumente a frequencia real de passar os niveis 3 e 4 (360 e 400)?
// Uso: COLECOES=25 MULT=3 node teste/regras.js
// Com os jogos guardados, em janelas de 3 dias e meio:
//   - candidatos: todos os jogadores com previsao do Sorare, odds e 6 jogos anteriores (titulares ou nao);
//     o resultado real conta 0 a quem nao jogou, como no Arcade;
//   - probabilidade de titular pela formula da versao 5.10 (a do Sorare nao existe para jogos passados);
//     se nao for titular, entra como suplente com a frequencia e a pontuacao medias dos dados;
//   - colecoes sorteadas de cartas (8 GR, 15 DEF, 15 MED, 12 AV); para cada alvo e regra, escolhe a equipa
//     com maior probabilidade simulada de passar (como o otimizador) e ve se passou de facto.
// Cartas sem bonus. Compara cada regra com a escolha sem regra nas mesmas colecoes.
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./avaliar');
const M = require('./modelo');

const JANELA = 3.5 * 24 * 3600000;
const COLECOES = +(process.env.COLECOES || 10);
const SIMS = 1000;
const ALVOS = [300, 360, 400, 440];
const MULT = +(process.env.MULT || 1); // tamanho das colecoes (multiplica 8 GR, 15 DEF, 15 MED, 12 AV)
const TAM = { Goalkeeper: 8 * MULT, Defender: 15 * MULT, Midfielder: 15 * MULT, Forward: 12 * MULT };
const th = M.PARAM_V58;
const th2 = Object.assign({}, th, { kDif: JSON.parse(process.env.KDIF || '{"Goalkeeper":0,"Defender":1.5,"Midfielder":2.5,"Forward":2}') });
const W = [-4.92, -0.37, 3.21, 0.19, 1.04, 0.72, 2.10];

function pHist(ant) {
  const u = ant.slice(0, 10), n = u.length;
  const k = u.filter((x) => x.tit).length, conv = u.filter((x) => x.cv !== false), c = conv.length, kc = conv.filter((x) => x.tit).length;
  const u3 = u.slice(0, 3), n3 = u3.length;
  const z = W[0] + W[1] * k / n + W[2] * (c ? kc / c : 0) + W[3] * c / n + W[4] * u3.filter((x) => x.tit).length / n3 +
    W[5] * u3.filter((x) => x.cv !== false).length / n3 + W[6] * (u[0].cv !== false ? 1 : 0);
  return 1 / (1 + Math.exp(-z));
}
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }

// regras: filtro sobre a colecao (antes de escolher os melhores) e filtro sobre a equipa
const REGRAS = {
  'sem regra': {},
  'todos com titular previsto de 60 % ou mais': { carta: (a) => a.p >= 0.6 },
  'todos com titular previsto de 75 % ou mais': { carta: (a) => a.p >= 0.75 },
  'capitão com titular previsto de 80 % ou mais': { capitao: (a) => a.p >= 0.8 },
  'sem adversários': { equipa: (eq) => { for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) if (eq[i].id === eq[j].id && eq[i].eq !== eq[j].eq) return false; return true; } },
  'no máximo 2 jogadores do mesmo jogo': { equipa: (eq) => { const c = {}; for (const a of eq) { c[a.id] = (c[a.id] || 0) + 1; if (c[a.id] > 2) return false; } return true; } },
  'todos de jogos diferentes': { equipa: (eq) => new Set(eq.map((a) => a.id)).size === 5 },
  'mais dispersão na simulação (15 %)': { disp: 1.15 },
  'maior média, sem olhar ao alvo': { media: true },
  'correção dos favoritos (kDif)': { modelo2: true },
};

function principal() {
  const linhas = [];
  const log = (t) => { console.log(t); linhas.push(t); };
  const { jogos, porJogador } = A.carregar();
  // suplentes: frequencia de entrar quando nao e titular e pontuacao media quando entra
  let nNT = 0, nEnt = 0, sEnt = 0;
  Object.values(jogos).forEach((g) => g.jog.forEach((x) => { if (x.proj > 0 && !x.tit && x.cv !== false) { nNT++; if (x.min > 0) { nEnt++; sEnt += x.pts; } } }));
  const pEntra = nEnt / nNT, ptsSup = sEnt / nEnt;
  log('Suplentes convocados: entram ' + Math.round(100 * pEntra) + ' % das vezes e fazem em média ' + ptsSup.toFixed(1) + ' pontos.');

  // candidatos
  const cands = [];
  Object.keys(porJogador).forEach((slug) => {
    const l = porJogador[slug];
    for (let i = 0; i < l.length; i++) {
      const x = l[i];
      if (!(x.proj > 0) || !x.pos) continue;
      const ant = l.slice(i + 1, i + 11);
      if (ant.length < 6) continue;
      const g = jogos[x.id];
      if (!g || !g.csC || !g.csF) continue;
      const ehCasa = g.casa === x.eq;
      if (!ehCasa && g.fora !== x.eq) continue;
      const a = { slug, pos: x.pos, proj: x.proj, y: x.pts, id: x.id, eq: x.eq, t: x.t, ehCasa, europa: /^uefa-/.test(g.comp || ''),
        csEq: ehCasa ? g.csC : g.csF, csAdv: ehCasa ? g.csF : g.csC, ant, tit: x.tit };
      a.pr = M.preparar(a); a.p = pHist(ant);
      cands.push(a);
    }
  });
  cands.sort((a, b) => a.t - b.t);
  const t0 = cands[0].t, janelas = {};
  cands.forEach((a) => { const k = Math.floor((a.t - t0) / JANELA); (janelas[k] = janelas[k] || []).push(a); });
  let s = 4321; const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const sorteio = (l, n) => { const a = l.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };
  M.semear(99);

  const res = {}; Object.keys(REGRAS).forEach((r) => { res[r] = {}; ALVOS.forEach((T) => { res[r][T] = { n: 0, real: 0, prev: 0, ganha: 0, perde: 0 }; }); });
  let colecoes = 0;
  const desde = process.env.DESDE ? new Date(process.env.DESDE).getTime() : 0; // so janelas a partir desta data (validacao)
  for (const k of Object.keys(janelas)) {
    const l = janelas[k];
    if (l[0].t < desde) continue;
    const porPos = {}; l.forEach((a) => (porPos[a.pos] = porPos[a.pos] || []).push(a));
    if (Object.keys(TAM).some((p) => !porPos[p] || porPos[p].length < TAM[p] * 2)) continue;
    const golosJogo = {};
    for (const a of l) {
      if (!golosJogo[a.id]) {
        const lC = a.ehCasa ? a.pr.lFor : a.pr.lAg, lF = a.ehCasa ? a.pr.lAg : a.pr.lFor;
        const gC = new Int8Array(SIMS), gF = new Int8Array(SIMS);
        for (let i = 0; i < SIMS; i++) { gC[i] = M.poisson(lC); gF[i] = M.poisson(lF); }
        golosJogo[a.id] = { gC, gF };
      }
      const g = golosJogo[a.id];
      const tit = M.preverTitular(a, a.pr, th, SIMS, a.ehCasa ? { m: g.gC, s: g.gF } : { m: g.gF, s: g.gC }, false);
      const arr = new Float32Array(SIMS);
      let m = 0, m2 = 0;
      for (let i = 0; i < SIMS; i++) {
        const u = M.rnd();
        if (!a.tm) a.tm = new Uint8Array(SIMS);
        a.tm[i] = u < a.p ? 1 : 0;
        const v = u < a.p ? tit[i] : (u < a.p + (1 - a.p) * pEntra ? Math.max(0, ptsSup + 10 * M.normal()) : 0);
        arr[i] = v; m += v; m2 += v * v;
      }
      m /= SIMS; a.sim = arr; a.mb = m; a.vb = m2 / SIMS - m * m;
      const tit2 = M.preverTitular(a, a.pr, th2, SIMS, a.ehCasa ? { m: g.gC, s: g.gF } : { m: g.gF, s: g.gC }, false);
      const arr2 = new Float32Array(SIMS); let n2 = 0, n22 = 0;
      for (let i = 0; i < SIMS; i++) { const v = a.tm[i] ? tit2[i] : arr[i]; arr2[i] = v; n2 += v; n22 += v * v; }
      n2 /= SIMS; a.sim2 = arr2; a.mb2 = n2; a.vb2 = n22 / SIMS - n2 * n2;
    }
    for (let c = 0; c < COLECOES; c++) {
      colecoes++;
      const col = []; Object.keys(TAM).forEach((p) => { sorteio(porPos[p], TAM[p]).forEach((a) => col.push(a)); });
      for (const T of ALVOS) {
        const passou = {};
        for (const [nome, R] of Object.entries(REGRAS)) {
          col.forEach((a) => { a.S = R.modelo2 ? a.sim2 : a.sim; a.MB = R.modelo2 ? a.mb2 : a.mb; a.VB = R.modelo2 ? a.vb2 : a.vb; });
          const colR = R.carta ? col.filter(R.carta) : col;
          const top = (pos, n) => {
            const x = colR.filter((a) => a.pos === pos);
            const a1 = x.slice().sort((p, q) => q.MB - p.MB).slice(0, n), a2 = x.slice().sort((p, q) => (q.MB + Math.sqrt(q.VB)) - (p.MB + Math.sqrt(p.VB))).slice(0, n);
            return Array.from(new Set(a1.concat(a2)));
          };
          const G = top('Goalkeeper', 3), D = top('Defender', 5), Mm = top('Midfielder', 5), F = top('Forward', 5), X = Array.from(new Set(D.concat(Mm, F)));
          if (!G.length || !D.length || !Mm.length || !F.length) { passou[nome] = false; res[nome][T].n++; continue; }
          let cand = [];
          for (const g of G) for (const d of D) for (const m of Mm) for (const f of F) for (const x of X) {
            if (x === d || x === m || x === f) continue;
            const eq = [g, d, m, f, x];
            if (R.equipa && !R.equipa(eq)) continue;
            let mu = 0, va = 0; eq.forEach((a) => { mu += a.MB; va += a.VB; });
            for (let cap = 0; cap < 5; cap++) {
              const c2 = eq[cap];
              if (R.capitao && !R.capitao(c2)) continue;
              const m2 = mu + 0.5 * c2.MB, v2 = va + 1.25 * c2.VB;
              cand.push({ eq, cap, p: R.media ? m2 : 1 - normCdf((T - m2) / Math.sqrt(v2 * 1.15 * (R.disp || 1) * (R.disp || 1))) });
            }
          }
          if (!cand.length) { passou[nome] = false; res[nome][T].n++; continue; }
          cand.sort((p, q) => q.p - p.p); cand = cand.slice(0, R.media ? 1 : 40);
          let melhor = null;
          for (const c3 of cand) {
            const tot = new Float32Array(SIMS); let mt = 0;
            for (let i = 0; i < SIMS; i++) { let t = 0; for (let j = 0; j < 5; j++) t += c3.eq[j].S[i] * (j === c3.cap ? 1.5 : 1); tot[i] = t; mt += t; }
            mt /= SIMS;
            const dsp = R.disp || 1; let ok = 0;
            for (let i = 0; i < SIMS; i++) if (mt + dsp * (tot[i] - mt) >= T) ok++;
            c3.ps = ok / SIMS; if (!melhor || c3.ps > melhor.ps) melhor = c3;
          }
          const real = melhor.eq.reduce((t, a, j) => t + a.y * (j === melhor.cap ? 1.5 : 1), 0);
          passou[nome] = real >= T;
          const r = res[nome][T]; r.n++; r.real += passou[nome] ? 1 : 0; r.prev += melhor.ps;
        }
        for (const nome of Object.keys(REGRAS)) {
          if (passou[nome] && !passou['sem regra']) res[nome][T].ganha++;
          if (!passou[nome] && passou['sem regra']) res[nome][T].perde++;
        }
      }
    }
  }
  log('Coleções testadas: ' + colecoes + '. Cartas sem bónus. Para cada regra: frequência real de passar; entre parênteses, na mesma coleção, vezes em que só a regra passou contra vezes em que só a escolha sem regra passou.');
  for (const T of ALVOS) {
    log('');
    log('Alvo ' + T + ':');
    for (const nome of Object.keys(REGRAS)) {
      const r = res[nome][T];
      log('  ' + nome + ': ' + (100 * r.real / r.n).toFixed(1) + ' % (previsto ' + (100 * r.prev / r.n).toFixed(1) + ' %)' + (nome === 'sem regra' ? '' : ' (' + r.ganha + ' contra ' + r.perde + ')'));
    }
  }
  fs.writeFileSync(path.join(__dirname, '..', 'dados', 'resultado-regras.json'), JSON.stringify({ data: new Date().toISOString(), res, texto: linhas }, null, 1));
}

if (require.main === module) principal();
