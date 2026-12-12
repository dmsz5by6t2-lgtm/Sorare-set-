// Recolha de dados para o teste historico, a partir da API publica do Sorare (sem autenticacao).
// Uso: node teste/recolher.js            (retoma sempre de onde ficou)
//      node teste/recolher.js 2026-08-01  (data de inicio, opcional)
// As listas de jogos sao atualizadas se tiverem mais de 6 horas; os jogos guardados num formato antigo sao pedidos outra vez.
// Passos, cada um guardado em ficheiro antes de passar ao seguinte:
//   1. clubes das ligas escolhidas            -> dados/clubes.json
//   2. jogos recentes de cada clube           -> dados/lista-jogos.json
//   3. cada jogo terminado, com todos os jogadores (pontos, previsao do Sorare da altura,
//      minutos, titular, estatisticas, odds de baliza a zeros) -> dados/jogos/<id>.json
// Um pedido por jogo: e o maximo que cabe no limite de complexidade 500 da API publica.
'use strict';
const fs = require('fs');
const path = require('path');
const { pedir, totalPedidos } = require('./api');

const LIGAS = ['premier-league-gb-eng', 'laliga-es', 'bundesliga-de', 'serie-a-it', 'ligue-1-fr'];
const DESDE = process.argv[2] || '2026-08-01';
const VALIDADE_LISTA = 6 * 3600000; // listas de jogos de cada clube atualizadas se tiverem mais de 6 horas
const PASTA = path.join(__dirname, '..', 'dados');
const PASTA_JOGOS = path.join(PASTA, 'jogos');
fs.mkdirSync(PASTA_JOGOS, { recursive: true });

function ler(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return def; } }
function gravar(f, d) { fs.writeFileSync(f + '.tmp', JSON.stringify(d)); fs.renameSync(f + '.tmp', f); }
// versao do formato de cada jogo guardado; os jogos de versao anterior sao pedidos outra vez
const VERSAO_DADOS = 2;
const uuid = (id) => String(id).replace('Game:', '');

const CAMPOS_JOGO = 'id date statusTyped competition { slug } homeTeam { slug } awayTeam { slug } homeGoals awayGoals ' +
  'homeStats { ... on FootballTeamGameStats { cleanSheetOdds } } awayStats { ... on FootballTeamGameStats { cleanSheetOdds } } ' +
  'playerGameScores { score projectedScore ... on PlayerGameScore { decisiveScore { totalScore } detailedScore { stat statValue points } } ' +
  'anyPlayer { slug ... on Player { position } } ' +
  'anyPlayerGameStats { ... on PlayerGameStats { minsPlayed gameStarted anyTeam { slug } } } }';

// Converte a resposta da API para o formato compacto usado no teste.
function compacta(g) {
  const jog = (g.playerGameScores || []).map((s) => {
    const st = s.anyPlayerGameStats || {}, d = {}, w = {};
    (s.detailedScore || []).forEach((e) => { d[e.stat] = e.statValue || 0; w[e.stat] = e.points; });
    return {
      s: (s.anyPlayer || {}).slug, pos: (s.anyPlayer || {}).position, eq: (st.anyTeam || {}).slug,
      pts: s.score || 0, proj: s.projectedScore, dec: (s.decisiveScore || {}).totalScore,
      min: st.minsPlayed || 0, tit: st.gameStarted === 1,
      // convocado: minutos 0 = ficou no banco sem jogar; minutos vazios = nao convocado (lesao, castigo, opcao)
      cv: st.minsPlayed !== null && st.minsPlayed !== undefined,
      g: d.goals || 0, a: d.goal_assist || 0, sot: d.ontarget_scoring_att || 0, bcm: d.big_chance_missed || 0,
      bcc: d.big_chance_created || 0, kp: d.adjusted_total_att_assist || 0, pk: d.penalty_kick_missed || 0, pw: d.penalty_won || 0,
      neg: (d.red_card || 0) + (d.error_lead_to_goal || 0) + (d.penalty_conceded || 0) + (d.own_goals || 0),
      gc: d.goals_conceded || 0, wgc: w.goals_conceded,
    };
  }).filter((x) => x.s);
  return {
    v: VERSAO_DADOS, id: g.id, data: g.date, estado: g.statusTyped, comp: (g.competition || {}).slug,
    casa: (g.homeTeam || {}).slug, fora: (g.awayTeam || {}).slug, gC: g.homeGoals, gF: g.awayGoals,
    csC: (g.homeStats || {}).cleanSheetOdds || null, csF: (g.awayStats || {}).cleanSheetOdds || null, jog,
  };
}

async function pedirJogo(id) {
  const js = await pedir('{ football { game(id:' + JSON.stringify(uuid(id)) + ') { ' + CAMPOS_JOGO + ' } } }');
  const g = js.data && js.data.football && js.data.football.game;
  if (!g) throw new Error('Jogo ' + id + ' sem dados: ' + JSON.stringify(js.errors || js).slice(0, 200));
  return compacta(g);
}

async function principal() {
  const t0 = Date.now();
  // 1. clubes
  const fClubes = path.join(PASTA, 'clubes.json');
  const clubes = ler(fClubes, {});
  for (const liga of LIGAS) {
    if (clubes[liga]) continue;
    const js = await pedir('{ football { competition(slug:' + JSON.stringify(liga) + ') { clubs(first:40) { nodes { slug } } } } }');
    const nos = (((js.data || {}).football || {}).competition || {}).clubs;
    if (!nos) throw new Error('Liga ' + liga + ' sem clubes: ' + JSON.stringify(js.errors || js).slice(0, 200));
    clubes[liga] = nos.nodes.map((n) => n.slug);
    gravar(fClubes, clubes);
  }
  const todosClubes = Array.from(new Set([].concat(...Object.values(clubes))));
  console.log('Clubes: ' + todosClubes.length + ' em ' + LIGAS.length + ' ligas.');

  // 2. jogos de cada clube, desde DESDE
  const fLista = path.join(PASTA, 'lista-jogos.json');
  const lista = ler(fLista, { jogos: {}, clubesFeitos: {} });
  const desde = new Date(DESDE).getTime();
  let n = 0;
  for (const c of todosClubes) {
    const feito = String(lista.clubesFeitos[c] || '').split('|');
    if (feito[0] === DESDE && feito[1] && Date.now() - new Date(feito[1]).getTime() < VALIDADE_LISTA) continue;
    let cursor = null;
    for (let pag = 0; pag < 6; pag++) {
      const js = await pedir('{ football { club(slug:' + JSON.stringify(c) + ') { latestGames(first:20' + (cursor ? ', after:' + JSON.stringify(cursor) : '') +
        ') { pageInfo { endCursor hasNextPage } nodes { id date statusTyped competition { slug } } } } } }');
      const lg = (((js.data || {}).football || {}).club || {}).latestGames;
      if (!lg) { console.log('Aviso: clube ' + c + ' sem jogos (' + JSON.stringify(js.errors || '').slice(0, 120) + ')'); break; }
      let antigo = false;
      lg.nodes.forEach((g) => {
        if (new Date(g.date).getTime() < desde) { antigo = true; return; }
        lista.jogos[uuid(g.id)] = { data: g.date, estado: g.statusTyped, comp: (g.competition || {}).slug };
      });
      if (antigo || !lg.pageInfo.hasNextPage) break;
      cursor = lg.pageInfo.endCursor;
    }
    lista.clubesFeitos[c] = DESDE + '|' + new Date().toISOString();
    gravar(fLista, lista);
    if (++n % 10 === 0) console.log('Listas de jogos: ' + n + ' clubes feitos.');
  }
  const ids = Object.keys(lista.jogos).filter((id) => lista.jogos[id].estado === 'played');
  console.log('Jogos terminados desde ' + DESDE + ': ' + ids.length + '.');

  // 3. dados completos de cada jogo terminado
  const porPedir = ids.filter((id) => (ler(path.join(PASTA_JOGOS, id + '.json'), {}).v || 1) < VERSAO_DADOS);
  console.log('Jogos ja guardados: ' + (ids.length - porPedir.length) + '. Por pedir: ' + porPedir.length +
    ' (cerca de ' + Math.ceil(porPedir.length * 2.5 / 60) + ' minutos).');
  let feitos = 0, falhas = 0;
  for (const id of porPedir) {
    try {
      const g = await pedirJogo(id);
      gravar(path.join(PASTA_JOGOS, id + '.json'), g);
      feitos++;
    } catch (e) {
      falhas++;
      console.log('Aviso: ' + e.message);
    }
    if ((feitos + falhas) % 25 === 0) console.log('Jogos: ' + (feitos + falhas) + '/' + porPedir.length + '.');
  }
  console.log('Fim. Jogos novos guardados: ' + feitos + ', falhas: ' + falhas + '. Pedidos: ' + totalPedidos() +
    '. Tempo: ' + Math.round((Date.now() - t0) / 60000) + ' minutos.');
}

if (require.main === module) principal().catch((e) => { console.error('ERRO: ' + (e && e.stack || e)); process.exit(1); });
module.exports = { pedirJogo, compacta, CAMPOS_JOGO };
