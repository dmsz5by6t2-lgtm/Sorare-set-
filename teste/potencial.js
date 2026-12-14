// Jogos com mais potencial num dia, para decidir quando confirmar os onzes.
// Uso: NODE_USE_ENV_PROXY=1 node teste/potencial.js [AAAA-MM-DD]   (por omissao, o dia de hoje em Lisboa)
// So usa a API publica sem autenticacao (teste/api.js), com o mesmo ritmo lento.
// Passos:
//   1. para cada clube das 4 ligas com acesso (inglesa, espanhola, alema e francesa; variavel LIGAS) (dados/clubes.json) pede o proximo jogo (upcomingGames);
//      salta os clubes que ja aparecem num jogo desse dia encontrado antes;
//   2. para cada jogo do dia pede as odds de baliza inviolada e a projecao do Sorare de cada jogador;
//   3. ordena os jogos pela media das 5 melhores projecoes (potencial para a equipa do Arcade)
//      e mostra golos esperados de cada lado e os 3 jogadores com melhor projecao;
//   4. propoe alertas 50 minutos antes do inicio dos melhores jogos (agrupados pela hora de inicio).
// Guarda o progresso em dados/potencial-AAAA-MM-DD.json para retomar se a API bloquear.
'use strict';
const fs = require('fs');
const path = require('path');
const { pedir } = require('./api');
const { lambdaSofridos } = require('./modelo');

const FUSO = 'Europe/Lisbon';
const TOPO = Number(process.env.TOPO || 4);         // jogos com alerta
const ANTECEDENCIA_MIN = 50;
const DADOS = path.join(__dirname, '..', 'dados');
// So as ligas a que o utilizador tem acesso no Arcade (sem a Serie A).
const LIGAS = (process.env.LIGAS || 'premier-league-gb-eng,laliga-es,bundesliga-de,ligue-1-fr').split(',');

const diaLisboa = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: FUSO });
const horaLisboa = (ms) => new Date(ms).toLocaleTimeString('pt-PT', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const nome = (slug) => String(slug || '').split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
const uuid = (id) => String(id).replace('Game:', '');
const d1 = (x) => x.toFixed(1).replace('.', ',');

async function main() {
  const dia = process.argv[2] || diaLisboa(Date.now());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new Error('Dia invalido: use AAAA-MM-DD.');
  const ficheiro = path.join(DADOS, 'potencial-' + dia + '.json');
  const est = fs.existsSync(ficheiro) ? JSON.parse(fs.readFileSync(ficheiro, 'utf8')) : { dia, clubesFeitos: [], jogos: {} };
  const guardar = () => fs.writeFileSync(ficheiro, JSON.stringify(est, null, 1));

  // 1. jogos do dia
  const todos = JSON.parse(fs.readFileSync(path.join(DADOS, 'clubes.json'), 'utf8'));
  const clubes = LIGAS.flatMap((l) => todos[l] || []);
  const feitos = new Set(est.clubesFeitos);
  for (const c of clubes) {
    if (feitos.has(c)) continue;
    const jaTem = Object.values(est.jogos).some((j) => j.casa === c || j.fora === c);
    if (!jaTem) {
      const js = await pedir('{ football { club(slug:' + JSON.stringify(c) + ') { upcomingGames(first:3) { id date statusTyped competition { slug } homeTeam { slug } awayTeam { slug } } } } }');
      const l = (((js.data || {}).football || {}).club || {}).upcomingGames || [];
      for (const g of l) {
        if (diaLisboa(g.date) !== dia || est.jogos[uuid(g.id)] || !LIGAS.includes((g.competition || {}).slug)) continue;
        est.jogos[uuid(g.id)] = { data: g.date, comp: (g.competition || {}).slug, casa: (g.homeTeam || {}).slug, fora: (g.awayTeam || {}).slug };
      }
    }
    feitos.add(c); est.clubesFeitos = [...feitos]; guardar();
  }

  // 2. odds e projecoes de cada jogo (sempre atualizadas: mudam ao longo do dia)
  for (const [id, j] of Object.entries(est.jogos)) {
    const js = await pedir('{ football { game(id:' + JSON.stringify(id) + ') { homeStats { ... on FootballTeamGameStats { cleanSheetOdds } } ' +
      'awayStats { ... on FootballTeamGameStats { cleanSheetOdds } } playerGameScores { projectedScore anyPlayer { slug ... on Player { position } } ' +
      'anyPlayerGameStats { ... on PlayerGameStats { anyTeam { slug } } } } } } }');
    const g = ((js.data || {}).football || {}).game;
    if (!g) continue;
    j.csCasa = (g.homeStats || {}).cleanSheetOdds || null;
    j.csFora = (g.awayStats || {}).cleanSheetOdds || null;
    j.jog = (g.playerGameScores || []).filter((s) => s.projectedScore > 0).map((s) => ({
      s: (s.anyPlayer || {}).slug, pos: (s.anyPlayer || {}).position, eq: ((s.anyPlayerGameStats || {}).anyTeam || {}).slug, p: s.projectedScore,
    })).sort((a, b) => b.p - a.p);
    j.atualizado = new Date().toISOString();
    guardar();
  }

  // 3. ordenar
  for (const [id, j] of Object.entries(est.jogos)) if (!LIGAS.includes(j.comp)) delete est.jogos[id];
  const lista = Object.values(est.jogos).map((j) => {
    const top = (j.jog || []).slice(0, 5);
    return Object.assign({}, j, {
      indice: top.length ? top.reduce((s, x) => s + x.p, 0) / top.length : 0,
      gCasa: lambdaSofridos(j.csFora), gFora: lambdaSofridos(j.csCasa),
    });
  }).sort((a, b) => b.indice - a.indice);

  console.log('Jogos de ' + dia + ' (horas de Lisboa), do maior para o menor potencial: ' + lista.length + ' jogos.');
  console.log('Potencial = média das 5 melhores projeções do Sorare no jogo. Golos esperados vêm das odds de baliza inviolada.');
  lista.forEach((j, i) => {
    const t = new Date(j.data).getTime();
    console.log('');
    console.log((i + 1) + '. ' + horaLisboa(t) + ', ' + nome(j.casa) + ' contra ' + nome(j.fora) + ' (' + j.comp + '). Potencial ' + d1(j.indice) +
      '. Golos esperados ' + d1(j.gCasa) + ' para ' + d1(j.gFora) + '.');
    if (j.jog && j.jog.length) console.log('   Melhores projeções: ' + j.jog.slice(0, 3).map((x) => nome(x.s) + ' ' + x.p).join(', ') + '.');
    else console.log('   Ainda sem projeções do Sorare.');
  });

  // 4. alertas
  const horas = new Map();
  for (const j of lista.slice(0, TOPO)) {
    const t = new Date(j.data).getTime();
    if (!horas.has(t)) horas.set(t, []);
    horas.get(t).push(nome(j.casa) + ' contra ' + nome(j.fora));
  }
  est.alertas = [...horas.entries()].sort((a, b) => a[0] - b[0]).map(([t, jogos]) => ({
    inicio: new Date(t).toISOString(), alerta: new Date(t - ANTECEDENCIA_MIN * 60000).toISOString(), jogos,
  }));
  guardar();
  console.log('');
  console.log('Alertas propostos, ' + ANTECEDENCIA_MIN + ' minutos antes do início:');
  for (const a of est.alertas) console.log('- ' + horaLisboa(new Date(a.alerta).getTime()) + ' para os jogos das ' + horaLisboa(new Date(a.inicio).getTime()) + ': ' + a.jogos.join('; ') + '.');
  if (!est.alertas.length) console.log('- Nenhum: não há jogos neste dia.');
}

main().catch((e) => { console.error('Erro: ' + e.message); process.exit(1); });
