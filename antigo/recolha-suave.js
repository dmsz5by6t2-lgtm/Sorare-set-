/* Recolha suave para o teste historico: completa os jogadores sem dados (20 jogos cada),
   um pedido de cada vez com pausa, e depois vai buscar as odds so dos jogos a avaliar.
   Para se a API recusar pedidos e guarda o que tiver em window.__btDados. */
(async function () {
  var D = window.__btDados;
  var LOG = [];
  function log(t) { LOG.push(t); window.__rsLog = LOG.join('\n'); }
  window.__rsFeito = false;
  function espera(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  var falhas = 0;
  async function api(gql) {
    for (var t = 0; t < 2; t++) {
      try {
        var r = await fetch('https://api.sorare.com/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: gql }) });
        if (r.status === 429) { await espera(20000); continue; }
        falhas = 0;
        return await r.json();
      } catch (e) { falhas++; await espera(20000); }
    }
    return null;
  }
  function converte(nos) {
    return nos.map(function (s) {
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
  }
  var faltam = D.escolhidos.filter(function (j) { return !j.jogos || !j.jogos.length; });
  log('Jogadores sem dados: ' + faltam.length);
  var feitos = 0, parou = false;
  for (var i = 0; i < faltam.length; i++) {
    var j = faltam[i], nos = [], cursor = null;
    for (var blk = 0; blk < 2; blk++) {
      var js = await api('{ anyPlayer(slug:' + JSON.stringify(j.slug) + ') { ... on Player { allSo5Scores(first:10' + (cursor ? ', after:' + JSON.stringify(cursor) : '') + ') { pageInfo { endCursor hasNextPage } nodes { score projectedScore decisiveScore { totalScore } game { id date } playerGameStats { minsPlayed gameStarted anyTeam { slug } } detailedScore { stat statValue points } } } } } }');
      await espera(700);
      if (!js) { parou = true; break; }
      var a = js.data && js.data.anyPlayer && js.data.anyPlayer.allSo5Scores;
      if (!a) break;
      nos = nos.concat(a.nodes || []);
      if (!a.pageInfo.hasNextPage) break;
      cursor = a.pageInfo.endCursor;
    }
    if (nos.length) { j.jogos = converte(nos); feitos++; }
    window.__rsProgresso = (i + 1) + '/' + faltam.length;
    if (parou) { log('A API recusou pedidos: parei no jogador ' + (i + 1) + ' de ' + faltam.length); break; }
  }
  log('Jogadores completados: ' + feitos);
  // jogos a avaliar: ultimas 10 titularidades com previsao e pelo menos 6 jogos anteriores
  var ids = {};
  D.escolhidos.forEach(function (j) {
    if (!j.jogos) return;
    var n = 0;
    for (var k = 0; k < j.jogos.length && n < 10; k++) {
      var x = j.jogos[k];
      if (!x.tit || !(x.proj > 0) || j.jogos.length - k - 1 < 6) continue;
      ids[x.id] = 1; n++;
    }
  });
  var lista = Object.keys(ids).filter(function (id) { return !D.jogos[id]; });
  log('Jogos a avaliar: ' + Object.keys(ids).length + ', a pedir odds de ' + lista.length);
  for (var g = 0; g < lista.length; g += 40) {
    var lote = lista.slice(g, g + 40);
    var res = await api('{ football { ' + lote.map(function (id, n) {
      return 'g' + n + ': game(id:' + JSON.stringify(String(id).replace('Game:', '')) + ') { id homeTeam { slug } homeGoals awayGoals homeStats { ... on FootballTeamGameStats { cleanSheetOdds } } awayStats { ... on FootballTeamGameStats { cleanSheetOdds } } }';
    }).join(' ') + ' } }');
    await espera(1000);
    if (!res) { log('A API recusou pedidos nas odds: parei.'); break; }
    var f = (res.data && res.data.football) || {};
    Object.keys(f).forEach(function (k) { var x = f[k]; if (x) D.jogos[x.id] = { casa: (x.homeTeam || {}).slug, csC: (x.homeStats || {}).cleanSheetOdds, csF: (x.awayStats || {}).cleanSheetOdds, gC: x.homeGoals, gF: x.awayGoals }; });
  }
  log('Jogos com odds guardados: ' + Object.keys(D.jogos).length);
  window.__rsFeito = true;
})().catch(function (e) { window.__rsLog = (window.__rsLog || '') + '\nERRO: ' + (e && e.stack || e); window.__rsFeito = true; });
