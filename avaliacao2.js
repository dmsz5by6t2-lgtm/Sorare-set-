/* Teste do modelo com jogos passados (corre na pagina do Sorare, no compositor de um nivel do Arcade).
   Para cada titularidade recente dos jogadores candidatos, preve a pontuacao usando so a informacao
   anterior a esse jogo (historico, previsao do Sorare da altura, odds da altura) e compara com a real.
   Depois afina os parametros do modelo, um de cada vez, para minimizar o erro (CRPS). */
(async function () {
  'use strict';
  var S = 1200;                 // cenarios por previsao
  var N_ALVO = 10;              // ultimas titularidades avaliadas por jogador
  var N_HIST = 15;              // jogos anteriores usados como historico
  var PRIOR = {
    Goalkeeper: { g90: 0, a90: 0.01, wgc: -5 },
    Defender: { g90: 0.05, a90: 0.06, wgc: -3 },
    Midfielder: { g90: 0.12, a90: 0.12, wgc: -2 },
    Forward: { g90: 0.30, a90: 0.12, wgc: -1 }
  };
  var LOG = [];
  function log(t) { LOG.push(t); window.__btLog = LOG.join('\n'); }
  window.__btFeito = false;

  // ---------- gerador aleatorio com semente (mesmos cenarios em todas as avaliacoes) ----------
  var semente = 1;
  function rnd() { semente |= 0; semente = semente + 0x6D2B79F5 | 0; var t = Math.imul(semente ^ semente >>> 15, 1 | semente); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  function normal() { var u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function poisson(l) { var L = Math.exp(-l), k = 0, p = 1; do { k++; p *= rnd(); } while (p > L && k < 12); return k - 1; }
  function binom(n, p) { var k = 0; for (var i = 0; i < n; i++) if (rnd() < p) k++; return k; }
  function media(a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : 0; }
  function desvio(a) { if (a.length < 2) return 0; var m = media(a); return Math.sqrt(a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (a.length - 1)); }
  function encolhe(m, n, m0, n0) { return (m * n + m0 * n0) / (n + n0); }
  function clip(x) { return x < 0 ? 0 : (x > 100 ? 100 : x); }
  function escada(k) { if (k <= -3) return 0; if (k === -2) return 5; if (k === -1) return 15; if (k === 0) return 35; return Math.min(100, 60 + 10 * (k - 1)); }
  function lambdaSofridos(odd) { if (!odd || odd <= 1) return 1.35; var p = Math.min(0.85, Math.max(0.03, 0.95 / odd)); return -Math.log(p); }
  async function api(gql) {
    for (var tent = 0; tent < 3; tent++) {
      try {
        var r = await fetch('https://api.sorare.com/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: gql }) });
        if (r.status === 429) { await new Promise(function (ok) { setTimeout(ok, 2000); }); continue; }
        return await r.json();
      } catch (e) { await new Promise(function (ok) { setTimeout(ok, 1000); }); }
    }
    return {};
  }
  async function lotes(lista, n, fn) { for (var i = 0; i < lista.length; i += n) await Promise.all(lista.slice(i, i + n).map(fn)); }

  // ---------- dados ja recolhidos (window.__btDados) ----------
  var D = window.__btDados, jogos = D.jogos, alvos = [];
  D.escolhidos.forEach(function (j) {
    if (!j.jogos) return;
    var n = 0;
    for (var i = 0; i < j.jogos.length && n < N_ALVO; i++) {
      var x = j.jogos[i];
      var ant = j.jogos.slice(i + 1, i + 1 + N_HIST);
      if (!x.tit || !(x.proj > 0) || ant.length < 6) continue;
      var g = jogos[x.id];
      if (!g || !g.csC || !g.csF) continue;
      alvos.push({ j: j, x: x, ant: ant });
      n++;
    }
  });
  log('Jogadores com historico: ' + D.escolhidos.filter(function (j) { return j.jogos && j.jogos.length; }).length + ' | titularidades avaliadas: ' + alvos.length + ' em ' + new Set(alvos.map(function (a) { return a.x.id; })).size + ' jogos');
  await new Promise(function (ok) { setTimeout(ok, 0); });

  // ---------- 4. previsao de um jogo com parametros th ----------
  var BASE = { shift: 0, wProj: 0.6, wObs: 0.5, kSot: 0.30, kBcm: 0.35, kKp: 0.08, kBcc: 0.20, priorMin: 450, sdAA0: 14, nAA0: 5, kTeam: 0, piso: 0.5, escSd: 1, kPen: 0 };
  function prever(a, th, sims, golos, semOrdenar) {
    var j = a.j, h = a.ant, P = PRIOR[j.pos];
    var jogou = h.filter(function (x) { return x.min > 0; });
    var titJ = jogou.filter(function (x) { return x.tit; });
    var M = jogou.reduce(function (s, x) { return s + x.min; }, 0);
    function soma(c) { return jogou.reduce(function (s, x) { return s + (x[c] || 0); }, 0); }
    var g90 = P.g90, a90 = P.a90;
    if (M > 0) {
      var gObs = soma('g') * 90 / M, gPx = (th.kSot * soma('sot') + th.kBcm * soma('bcm') + th.kPen * (soma('pk') + soma('pw'))) * 90 / M;
      var aObs = soma('a') * 90 / M, aPx = (th.kKp * soma('kp') + th.kBcc * soma('bcc')) * 90 / M;
      g90 = encolhe(th.wObs * gObs + (1 - th.wObs) * gPx, M, P.g90, th.priorMin);
      a90 = encolhe(th.wObs * aObs + (1 - th.wObs) * aPx, M, P.a90, th.priorMin);
    }
    var sG = Math.min(0.6, g90 / 1.35), sA = Math.min(0.5, a90 / 1.35);
    var pNeg = encolhe(jogou.length ? soma('neg') / jogou.length : 0.03, jogou.length, 0.03, 5);
    var pesos = h.map(function (x) { return x.wgc; }).filter(function (w) { return typeof w === 'number' && w < 0; });
    var wgc = pesos.length ? pesos[0] : P.wgc;
    var fmT = titJ.length ? Math.min(1, media(titJ.map(function (x) { return x.min; })) / 90) : 0.9;
    var aaT = titJ.map(function (x) { return x.pts - (typeof x.dec === 'number' ? x.dec : 35); });
    var l10 = titJ.length ? media(titJ.map(function (x) { return x.pts; })) : 40;
    var muAA = aaT.length >= 3 ? media(aaT) : encolhe(aaT.length ? media(aaT) : l10 - 38, aaT.length, l10 - 38, 2);
    var sdAA = th.escSd * Math.sqrt((aaT.length * Math.pow(desvio(aaT) || th.sdAA0, 2) + th.nAA0 * th.sdAA0 * th.sdAA0) / (aaT.length + th.nAA0));
    var g = jogos[a.x.id];
    var ehCasa = g.casa === a.x.eq;
    var lMc = lambdaSofridos(g.csF), lMf = lambdaSofridos(g.csC);
    var lFor = ehCasa ? lMc : lMf, lAg = ehCasa ? lMf : lMc;
    var gr = j.pos === 'Goalkeeper';
    var sdInd = Math.sqrt(Math.max(sdAA * sdAA - wgc * wgc * lAg - th.kTeam * th.kTeam * lFor, th.piso * sdAA * sdAA));
    function um(aj, k) {
      var marcou = golos ? golos.m[k] : poisson(lFor), sofreu = golos ? golos.s[k] : poisson(lAg);
      var gg = binom(marcou, sG * fmT), aa = binom(marcou - gg, sA * fmT);
      var cs = (gr && sofreu === 0 && fmT >= 0.66) ? 1 : 0;
      var kk = gg + aa + cs - (rnd() < pNeg ? 1 : 0);
      var ag = muAA + aj + wgc * (sofreu - lAg) + th.kTeam * (marcou - lFor) + sdInd * normal();
      return clip(escada(kk) + (kk > 0 ? Math.max(ag, 0) : ag));
    }
    var pil = 0, NP = 300;
    for (var i = 0; i < NP; i++) pil += um(0, i % (golos ? golos.m.length : 1));
    pil /= NP;
    var alvoM = (titJ.length >= 3 ? th.wProj * a.x.proj + (1 - th.wProj) * l10 : a.x.proj) + th.shift;
    var aj = alvoM - pil;
    var arr = new Float64Array(sims);
    for (var k = 0; k < sims; k++) arr[k] = um(aj, k);
    if (!semOrdenar) arr.sort();
    return arr;
  }
  // CRPS a partir de amostras ordenadas: E|X-y| - 0.5 E|X-X'|
  function crps(arr, y) {
    var n = arr.length, s1 = 0, s2 = 0;
    for (var i = 0; i < n; i++) { s1 += Math.abs(arr[i] - y); s2 += arr[i] * (2 * i + 1 - n); }
    return s1 / n - s2 / (n * n);
  }
  function avaliar(th, guardar) {
    semente = 12345;
    var tot = 0, vies = 0, br = { 50: 0, 60: 0, 70: 0, 80: 0 }, pit = new Array(10).fill(0), cob80 = 0;
    alvos.forEach(function (a) {
      var arr = prever(a, th, S), y = a.x.pts, n = arr.length;
      tot += crps(arr, y);
      vies += media(Array.from(arr)) - y;
      Object.keys(br).forEach(function (t) {
        var p = 0; for (var i = 0; i < n; i++) if (arr[i] >= +t) p++;
        p /= n; var o = y >= +t ? 1 : 0; br[t] += (p - o) * (p - o);
      });
      var abaixo = 0; for (var i2 = 0; i2 < n; i2++) if (arr[i2] < y) abaixo++;
      var u = abaixo / n; pit[Math.min(9, Math.floor(u * 10))]++;
      if (y >= arr[Math.floor(0.1 * n)] && y <= arr[Math.floor(0.9 * n)]) cob80++;
    });
    var N = alvos.length;
    Object.keys(br).forEach(function (t) { br[t] /= N; });
    return { crps: tot / N, vies: vies / N, brier: br, pit: pit.map(function (c) { return Math.round(100 * c / N); }), cob80: cob80 / N };
  }
  // referencia: so a previsao do Sorare, com dispersao normal de 18 pontos
  function referencia() {
    semente = 12345;
    var tot = 0;
    alvos.forEach(function (a) {
      var arr = new Float64Array(S);
      for (var k = 0; k < S; k++) arr[k] = clip(a.x.proj + 18 * normal());
      arr.sort();
      tot += crps(arr, a.x.pts);
    });
    return tot / alvos.length;
  }
  function fmt(r) {
    return 'CRPS ' + r.crps.toFixed(3) + ' | vies ' + r.vies.toFixed(1) + ' | Brier 60/70/80: ' + r.brier[60].toFixed(4) + ' / ' + r.brier[70].toFixed(4) + ' / ' + r.brier[80].toFixed(4) + ' | cobertura 10-90: ' + Math.round(r.cob80 * 100) + '% | PIT decis: ' + r.pit.join(' ');
  }

  // ---------- 5. afinacao: um parametro de cada vez, duas passagens ----------
  log('Referencia (so previsao do Sorare, dispersao 18): CRPS ' + referencia().toFixed(3));
  var th = Object.assign({}, BASE);
  var atual = avaliar(th);
  log('Modelo atual: ' + fmt(atual));
  var GRELHA = {
    shift: [0, 2, 4, 6, 8],
    wProj: [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0],
    escSd: [0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5],
    kTeam: [0, 2, 4, 6],
    wObs: [0.2, 0.35, 0.5, 0.65, 0.8],
    kSot: [0.2, 0.3, 0.4],
    kBcm: [0.2, 0.35, 0.5],
    kKp: [0.04, 0.08, 0.12],
    kBcc: [0.1, 0.2, 0.3],
    priorMin: [200, 450, 900],
    piso: [0.3, 0.5, 0.7],
    kPen: [0, 0.3, 0.6]
  };
  for (var passagem = 0; passagem < 2; passagem++) {
    for (var nome in GRELHA) {
      var melhorV = th[nome], melhorR = atual;
      for (var vi = 0; vi < GRELHA[nome].length; vi++) {
        var v = GRELHA[nome][vi];
        if (v === th[nome]) continue;
        var t2 = Object.assign({}, th); t2[nome] = v;
        var r2 = avaliar(t2);
        if (r2.crps < melhorR.crps - 0.002) { melhorR = r2; melhorV = v; }
        await new Promise(function (ok) { setTimeout(ok, 0); });
      }
      if (melhorV !== th[nome]) { log('  ' + nome + ': ' + th[nome] + ' -> ' + melhorV + ' (CRPS ' + atual.crps.toFixed(3) + ' -> ' + melhorR.crps.toFixed(3) + ')'); th[nome] = melhorV; atual = melhorR; }
    }
  }
  log('Modelo afinado: ' + fmt(atual));
  // vies por posicao e correlacao real vs modelo entre colegas do mesmo jogo
  semente = 777;
  var porPosicao = {}, res = {};
  alvos.forEach(function (a, i) {
    var arr = prever(a, th, 600), m = media(Array.from(arr));
    var k = a.j.pos; porPosicao[k] = porPosicao[k] || { n: 0, v: 0 }; porPosicao[k].n++; porPosicao[k].v += m - a.x.pts;
    var chave = a.x.id + '|' + a.x.eq; (res[chave] = res[chave] || []).push({ r: a.x.pts - m, a: a, m: m });
  });
  log('Vies por posicao (previsto - real): ' + Object.keys(porPosicao).map(function (k) { return k + ' ' + (porPosicao[k].v / porPosicao[k].n).toFixed(1) + ' (n ' + porPosicao[k].n + ')'; }).join(' | '));
  var px = [], py = [];
  Object.keys(res).forEach(function (k) { var l = res[k]; for (var i = 0; i < l.length; i++) for (var j2 = i + 1; j2 < l.length; j2++) { px.push(l[i].r); py.push(l[j2].r); } });
  function corr(x, y) { var mx = media(x), my = media(y), sxy = 0, sx = 0, sy = 0; for (var i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) * (x[i] - mx); sy += (y[i] - my) * (y[i] - my); } return sxy / Math.sqrt(sx * sy); }
  log('Correlacao real entre colegas do mesmo jogo (residuos): ' + (px.length ? corr(px, py).toFixed(3) : 'sem pares') + ' em ' + px.length + ' pares');
  var pares = {};
  alvos.forEach(function (a) { var k = a.x.id + '|' + a.x.eq; (pares[k] = pares[k] || []).push(a); });
  var cm = [], nPares = 0;
  Object.keys(pares).forEach(function (k) {
    var l = pares[k]; if (l.length < 2 || nPares > 300) return;
    var g = jogos[l[0].x.id], ehCasa = g.casa === l[0].x.eq;
    var lMc = lambdaSofridos(g.csF), lMf = lambdaSofridos(g.csC);
    var lFor = ehCasa ? lMc : lMf, lAg = ehCasa ? lMf : lMc;
    var NS = 1500, go = { m: new Int8Array(NS), s: new Int8Array(NS) };
    for (var i = 0; i < NS; i++) { go.m[i] = poisson(lFor); go.s[i] = poisson(lAg); }
    var x1 = Array.from(prever(l[0], th, NS, go, true)), x2 = Array.from(prever(l[1], th, NS, go, true));
    cm.push(corr(x1, x2)); nPares++;
  });
  log('Correlacao do modelo entre colegas do mesmo jogo: ' + (cm.length ? media(cm).toFixed(3) : 'sem pares') + ' em ' + cm.length + ' pares');
  log('Parametros afinados: ' + JSON.stringify(th));
  window.__btParams = th;
  window.__btFeito = true;
})().catch(function (e) { window.__btLog = (window.__btLog || '') + '\nERRO: ' + (e && e.stack || e); window.__btFeito = true; });
