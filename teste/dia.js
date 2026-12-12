// Analise de um dia de jogos: o que o modelo previa e o que aconteceu.
// Uso: node teste/dia.js 2026-12-12      (sem data: o ultimo dia com jogos guardados)
// Para cada jogador com previsao do Sorare nos jogos desse dia (so informacao anterior ao jogo):
//   - probabilidade de titular pelo historico (formula da versao 5.10) contra quem foi titular;
//   - pontuacao se titular (modelo 5.8, ancorado na previsao do Sorare) contra a real, nos titulares;
//   - equipa de 5 escolhida como o otimizador faria com todos os jogadores do dia, contra a melhor possivel a posteriori.
// Nao usa a probabilidade de titular do Sorare (so existe com sessao iniciada).
'use strict';
const A = require('./avaliar');
const M = require('./modelo');

const W = [-4.92, -0.37, 3.21, 0.19, 1.04, 0.72, 2.10]; // TIT_COEF da versao 5.10
function pHist(ant) { // ant: do mais recente para o mais antigo
  const u = ant.slice(0, 10), n = u.length;
  const k = u.filter((x) => x.tit).length, conv = u.filter((x) => x.cv !== false), c = conv.length, kc = conv.filter((x) => x.tit).length;
  const u3 = u.slice(0, 3), n3 = u3.length;
  const z = W[0] + W[1] * k / n + W[2] * (c ? kc / c : 0) + W[3] * c / n + W[4] * u3.filter((x) => x.tit).length / n3 +
    W[5] * u3.filter((x) => x.cv !== false).length / n3 + W[6] * (u[0].cv !== false ? 1 : 0);
  return 1 / (1 + Math.exp(-z));
}
const POS_PT = { Goalkeeper: 'GR', Defender: 'DEF', Midfielder: 'MED', Forward: 'AV' };
const r1 = (x) => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
const pc = (x) => Math.round(x * 100) + ' %';
const nome = (s) => s.replace(/-/g, ' ');

function principal() {
  const linhas = [];
  const log = (t) => { console.log(t); linhas.push(t); };
  const { jogos, porJogador } = A.carregar();
  const dias = Object.values(jogos).map((g) => g.data.slice(0, 10)).sort();
  const dia = process.argv[2] || dias[dias.length - 1];
  const doDia = Object.values(jogos).filter((g) => g.data.slice(0, 10) === dia);
  log('Dia ' + dia + ': ' + doDia.length + ' jogos guardados.');
  doDia.sort((a, b) => (a.data < b.data ? -1 : 1)).forEach((g) => log('  ' + g.data.slice(11, 16) + ' ' + nome(g.casa) + ' ' + g.gC + '-' + g.gF + ' ' + nome(g.fora) + ' (' + g.comp + ')'));
  if (!doDia.length) return;

  const th = M.PARAM_V58;
  M.semear(2026);
  const jog = [];
  for (const g of doDia) {
    for (const x of g.jog) {
      if (!(x.proj > 0) || !x.pos) continue;
      const l = porJogador[x.s];
      const i = l.findIndex((y) => y.id === g.id);
      const ant = l.slice(i + 1, i + 11);
      if (ant.length < 5) continue;
      const ehCasa = g.casa === x.eq;
      const p = pHist(ant);
      let mu = null;
      if (g.csC && g.csF) {
        const alvo = { slug: x.s, pos: x.pos, proj: x.proj, y: x.pts, id: g.id, eq: x.eq, t: new Date(g.data).getTime(), ehCasa,
          europa: /^uefa-/.test(g.comp || ''), csEq: ehCasa ? g.csC : g.csF, csAdv: ehCasa ? g.csF : g.csC, ant };
        alvo.pr = M.preparar(alvo);
        const arr = M.preverTitular(alvo, alvo.pr, th, 600, null, false);
        mu = Array.from(arr).reduce((s, v) => s + v, 0) / arr.length;
      }
      jog.push({ s: x.s, pos: x.pos, eq: x.eq, proj: x.proj, pts: x.pts, tit: !!x.tit, min: x.min, cv: x.cv !== false, p, mu,
        nTit: ant.filter((y) => y.tit).length, nConv: ant.filter((y) => y.cv !== false).length, n: ant.length });
    }
  }
  log('');
  log('Jogadores com previsão do Sorare e pelo menos 5 jogos anteriores: ' + jog.length + '. Titulares: ' + jog.filter((x) => x.tit).length + '.');

  // 1. titular
  const br = jog.reduce((s, x) => s + (x.p - (x.tit ? 1 : 0)) ** 2, 0) / jog.length;
  log('');
  log('1. Probabilidade de titular pelo histórico (fórmula 5.10). Brier ' + r1(br * 100) + ' centésimos (no teste geral foi 12,5).');
  [[0, 0.2], [0.2, 0.5], [0.5, 0.8], [0.8, 1.01]].forEach(([a, b]) => {
    const f = jog.filter((x) => x.p >= a && x.p < b);
    if (f.length) log('  Previsto entre ' + Math.round(a * 100) + ' e ' + Math.min(100, Math.round(b * 100)) + ' %: ' + f.length + ' jogadores, previsto ' +
      pc(f.reduce((s, x) => s + x.p, 0) / f.length) + ', titulares de facto ' + pc(f.filter((x) => x.tit).length / f.length) + '.');
  });
  const surpNao = jog.filter((x) => x.p >= 0.7 && !x.tit).sort((a, b) => b.p - a.p);
  const surpSim = jog.filter((x) => x.p <= 0.3 && x.tit).sort((a, b) => a.p - b.p);
  log('  Previstos com 70 % ou mais e que não foram titulares: ' + surpNao.length + '. ' + surpNao.slice(0, 6).map((x) => nome(x.s) + ' ' + pc(x.p) + (x.cv ? ' (no banco ou entrou)' : ' (não convocado)')).join('; ') + '.');
  log('  Previstos com 30 % ou menos e que foram titulares: ' + surpSim.length + '. ' + surpSim.slice(0, 6).map((x) => nome(x.s) + ' ' + pc(x.p) + ', fez ' + Math.round(x.pts)).join('; ') + '.');

  // 2. pontuacao dos titulares
  const tits = jog.filter((x) => x.tit && x.mu !== null);
  log('');
  log('2. Pontuação dos titulares (' + tits.length + ' com odds).');
  const mae = (f) => tits.reduce((s, x) => s + Math.abs(f(x) - x.pts), 0) / tits.length;
  const vies = (f, l) => l.reduce((s, x) => s + f(x) - x.pts, 0) / l.length;
  log('  Erro médio absoluto: previsão do Sorare ' + r1(mae((x) => x.proj)) + ', modelo ' + r1(mae((x) => x.mu)) + '. Previsto menos real: Sorare ' + r1(vies((x) => x.proj, tits)) + ', modelo ' + r1(vies((x) => x.mu, tits)) + '.');
  ['Goalkeeper', 'Defender', 'Midfielder', 'Forward'].forEach((p) => {
    const l = tits.filter((x) => x.pos === p);
    if (l.length) log('  ' + POS_PT[p] + ': ' + l.length + ' titulares, previsto ' + r1(l.reduce((s, x) => s + x.mu, 0) / l.length) + ', real ' + r1(l.reduce((s, x) => s + x.pts, 0) / l.length) + '.');
  });
  const top = tits.slice().sort((a, b) => b.pts - a.pts).slice(0, 8);
  log('  Melhores pontuações do dia: ' + top.map((x) => nome(x.s) + ' (' + POS_PT[x.pos] + ') ' + Math.round(x.pts) + ', previsto ' + Math.round(x.mu)).join('; ') + '.');
  const piores = tits.filter((x) => x.mu >= 55).sort((a, b) => a.pts - b.pts).slice(0, 6);
  log('  Previstos com 55 ou mais que falharam: ' + piores.map((x) => nome(x.s) + ' (' + POS_PT[x.pos] + ') previsto ' + Math.round(x.mu) + ', fez ' + Math.round(x.pts)).join('; ') + '.');

  // 3. equipa do dia
  log('');
  log('3. Equipa de 5 escolhida com todos os jogadores do dia (sem bónus), capitão com mais 50 %:');
  const comMu = jog.filter((x) => x.mu !== null);
  function escolhe(valor) {
    const usados = new Set(), eq = [];
    for (const p of ['Goalkeeper', 'Defender', 'Midfielder', 'Forward']) {
      const a = comMu.filter((x) => x.pos === p && !usados.has(x.s)).sort((x, y) => valor(y) - valor(x))[0];
      eq.push(a); usados.add(a.s);
    }
    eq.push(comMu.filter((x) => x.pos !== 'Goalkeeper' && !usados.has(x.s)).sort((x, y) => valor(y) - valor(x))[0]);
    let cap = 0; eq.forEach((x, i) => { if (valor(x) > valor(eq[cap])) cap = i; });
    const real = eq.reduce((s, x, i) => s + x.pts * (i === cap ? 1.5 : 1), 0);
    const prev = eq.reduce((s, x, i) => s + valor(x) * (i === cap ? 1.5 : 1), 0);
    return { eq, cap, real, prev };
  }
  const mostra = (t, r) => log('  ' + t + ': ' + r.eq.map((x, i) => nome(x.s) + ' (' + POS_PT[x.pos] + (i === r.cap ? ', capitão' : '') + ', titular previsto ' + pc(x.p) + ', ' + (x.tit ? 'titular' : x.min > 0 ? 'suplente' : 'não jogou') + ', ' + Math.round(x.pts) + ')').join('; ') +
    (r.ideal ? '. Total ' : '. Previsto ' + Math.round(r.prev) + ', real ') + Math.round(r.real) + '.');
  mostra('Só pela previsão do Sorare, sem olhar à titularidade', escolhe((x) => x.proj));
  mostra('Modelo com a probabilidade de titular pelo histórico', escolhe((x) => x.p * x.mu));
  const ideal = escolhe((x) => x.pts); ideal.ideal = true;
  mostra('Melhor possível, sabendo os resultados', ideal);

  // 4. Kone
  const k = jog.find((x) => x.s === 'abdoul-kone');
  if (k) {
    log('');
    log('4. Abdoul Koné: titular pelo histórico ' + pc(k.p) + ' (convocado em ' + k.nConv + ' e titular em ' + k.nTit + ' dos ' + k.n + ' anteriores). ' +
      (k.tit ? 'Foi titular' : k.min > 0 ? 'Entrou como suplente' : k.cv ? 'Ficou no banco sem jogar' : 'Não foi convocado') + ', com ' + k.min + ' minutos e ' + Math.round(k.pts) + ' pontos. Previsão do Sorare ' + k.proj + '.');
  }
  require('fs').writeFileSync(require('path').join(__dirname, '..', 'dados', 'resultado-dia-' + dia + '.json'), JSON.stringify({ dia, texto: linhas }, null, 1));
}

if (require.main === module) principal();
