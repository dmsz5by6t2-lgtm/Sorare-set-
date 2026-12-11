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

  // ---------- 1. jogadores candidatos (cartas do Arcade elegiveis neste nivel) ----------
  var client = window.__APOLLO_CLIENT__;
  var q = Array.from(client.getObservableQueries('all').values()).find(function (o) { var v = o.variables || {}; return v.taskId && v.filters && v.filters.positions; });
  if (!q) { log('ERRO: abre o compositor de equipa de um nivel.'); window.__btFeito = true; return; }
  var jogadores = {};
  var posicoes = ['Goalkeeper', 'Defender', 'Midfielder', 'Forward'];
  for (var pi = 0; pi < posicoes.length; pi++) {
    var after = null;
    for (var pag = 0; pag < 40; pag++) {
      var r = await client.query({ query: q.query, fetchPolicy: 'network-only', variables: Object.assign({}, q.variables, { pageSize: 50, after: after, filters: Object.assign({}, q.variables.filters, { positions: [posicoes[pi]], includeUsed: true, starterOddsBasisPointsRange: { min: 0, max: 10000 } }) }) });
      var b = r.data.currentUser.task.myFilteredBench;
      b.nodes.forEach(function (n) { var p = n.anyPlayer || {}; if (!jogadores[p.slug]) jogadores[p.slug] = { slug: p.slug, nome: p.displayName, pos: posicoes[pi], l10: n.lastTenPlayedSo5AverageScore || 0 }; });
      if (!b.pageInfo.hasNextPage) break;
      after = b.pageInfo.endCursor;
    }
  }
  var lista = Object.keys(jogadores).map(function (k) { return jogadores[k]; });
  var porPos = {};
  lista.forEach(function (j) { (porPos[j.pos] = porPos[j.pos] || []).push(j); });
  var escolhidos = [];
  Object.keys(porPos).forEach(function (k) { porPos[k].sort(function (a, b) { return b.l10 - a.l10; }); escolhidos = escolhidos.concat(porPos[k].slice(0, k === 'Goalkeeper' ? 30 : 60)); });
  log('Jogadores candidatos: ' + escolhidos.length + ' (de ' + lista.length + ' com cartas elegiveis)');

  // ---------- 2. historico de 30 jogos por jogador, em blocos de 10 ----------
  var t0 = Date.now();
  await lotes(escolhidos, 6, async function (j) {
    var nos = [], cursor = null;
    for (var blk = 0; blk < 3; blk++) {
      var js = await api('{ anyPlayer(slug:' + JSON.stringify(j.slug) + ') { ... on Player { allSo5Scores(first:10' + (cursor ? ', after:' + JSON.stringify(cursor) : '') + ') { pageInfo { endCursor hasNextPage } nodes { score projectedScore decisiveScore { totalScore } game { id date } playerGameStats { minsPlayed gameStarted anyTeam { slug } } detailedScore { stat statValue points } } } } } }');
      var a = js.data && js.data.anyPlayer && js.data.anyPlayer.allSo5Scores;
      if (!a) break;
      nos = nos.concat(a.nodes || []);
      if (!a.pageInfo.hasNextPage) break;
      cursor = a.pageInfo.endCursor;
    }
    j.jogos = nos.map(function (s) {
      var st = s.playerGameStats || {}, d = {}, w = {};
      (s.detailedScore || []).forEach(function (e) { d[e.stat] = e.statValue || 0; w[e.stat] = e.points; });
      return {
        id: (s.game || {}).id, data: new Date((s.game || {}).date), pts: s.score || 0, proj: s.projectedScore,
        dec: (s.decisiveScore || {}).totalScore, min: st.minsPlayed || 0, tit: st.gameStarted === 1, eq: (st.anyTeam || {}).slug,
        g: d.goals || 0, a: d.goal_assist || 0, sot: d.ontarget_scoring_att || 0, bcm: d.big_chance_missed || 0,
        bcc: d.big_chance_created || 0, kp: d.adjusted_total_att_assist || 0, pk: d.penalty_kick_missed || 0, pw: d.penalty_won || 0,
        neg: (d.red_card || 0) + (d.error_lead_to_goal || 0) + (d.penalty_conceded || 0) + (d.own_goals || 0),
        gc: d.goals_conceded || 0, wgc: w.goals_conceded
      };
    }).filter(function (x) { return x.id; }).sort(function (x, y) { return y.data - x.data; });
  });
  log('Historico recolhido em ' + Math.round((Date.now() - t0) / 1000) + ' s');

  // ---------- 3. jogos alvo e odds ----------
  var alvos = [];
  escolhidos.forEach(function (j) {
    if (!j.jogos) return;
    var n = 0;
    for (var i = 0; i < j.jogos.length && n < N_ALVO; i++) {
      var x = j.jogos[i];
      var ant = j.jogos.slice(i + 1, i + 1 + N_HIST);
      if (!x.tit || !(x.proj > 0) || ant.length < 6) continue;
      alvos.push({ j: j, x: x, ant: ant });
      n++;
    }
  });
  var jogos = {};
  var ids = Array.from(new Set(alvos.map(function (a) { return a.x.id; })));
  var lotesIds = [];
  for (var gi = 0; gi < ids.length; gi += 40) lotesIds.push(ids.slice(gi, gi + 40));
  await lotes(lotesIds, 3, async function (lote) {
    var js = await api('{ football { ' + lote.map(function (id, n) {
      return 'g' + n + ': game(id:' + JSON.stringify(String(id).replace('Game:', '')) + ') { id homeTeam { slug } homeGoals awayGoals homeStats { ... on FootballTeamGameStats { cleanSheetOdds } } awayStats { ... on FootballTeamGameStats { cleanSheetOdds } } }';
    }).join(' ') + ' } }');
    var f = (js.data && js.data.football) || {};
    Object.keys(f).forEach(function (k) { var g = f[k]; if (g) jogos[g.id] = { casa: (g.homeTeam || {}).slug, csC: (g.homeStats || {}).cleanSheetOdds, csF: (g.awayStats || {}).cleanSheetOdds, gC: g.homeGoals, gF: g.awayGoals }; });
  });
  alvos = alvos.filter(function (a) { var g = jogos[a.x.id]; return g && g.csC && g.csF; });
  log('Jogos avaliados (titularidades com previsao e odds da altura): ' + alvos.length + ', em ' + Object.keys(jogos).length + ' jogos diferentes');

  // ---------- 4. previsao de um jogo com parametros th ----------
  var BASE = { wProj: 0.6, wObs: 0.5, kSot: 0.30, kBcm: 0.35, kKp: 0.08, kBcc: 0.20, priorMin: 450, sdAA0: 14, nAA0: 5, kTeam: 0, piso: 0.5, escSd: 1, kPen: 0 };
  function prever(a, th, sims) {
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
    function um(aj) {
      var marcou = poisson(lFor), sofreu = poisson(lAg);
      var gg = binom(marcou, sG * fmT), aa = binom(marcou - gg, sA * fmT);
      var cs = (gr && sofreu === 0 && fmT >= 0.66) ? 1 : 0;
      var kk = gg + aa + cs - (rnd() < pNeg ? 1 : 0);
      var ag = muAA + aj + wgc * (sofreu - lAg) + th.kTeam * (marcou - lFor) + sdInd * normal();
      return clip(escada(kk) + (kk > 0 ? Math.max(ag, 0) : ag));
    }
    var pil = 0, NP = 300;
    for (var i = 0; i < NP; i++) pil += um(0);
    pil /= NP;
    var alvoM = titJ.length >= 3 ? th.wProj * a.x.proj + (1 - th.wProj) * l10 : a.x.proj;
    var aj = alvoM - pil;
    var arr = new Float64Array(sims);
    for (var k = 0; k < sims; k++) arr[k] = um(aj);
    arr.sort();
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
    wProj: [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0],
    escSd: [0.8, 0.9, 1.0, 1.1, 1.2],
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
  log('Parametros afinados: ' + JSON.stringify(th));
  window.__btParams = th;
  window.__btFeito = true;
})().catch(function (e) { window.__btLog = (window.__btLog || '') + '\nERRO: ' + (e && e.stack || e); window.__btFeito = true; });
