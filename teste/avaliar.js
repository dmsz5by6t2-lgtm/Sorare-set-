// Teste historico e afinacao, em Node, sobre os jogos guardados em dados/jogos (ver recolher.js).
// Substitui backtest.js e avaliacao2.js, que corriam na consola do Sorare.
// Uso: node teste/avaliar.js
// Para cada titularidade com previsao do Sorare e odds, preve a pontuacao so com informacao anterior ao jogo
// (10 jogos anteriores, previsao e odds da altura) e compara com a real.
// Separacao no tempo: afina com os jogos mais antigos (treino) e confirma nos mais recentes (validacao).
// Escreve o resumo no ecra e em dados/resultado-teste.json.
'use strict';
const fs = require('fs');
const path = require('path');
const M = require('./modelo');

const S = 1000;          // cenarios por previsao
const N_HIST = 10;       // jogos anteriores usados (o otimizador usa os ultimos 10)
const MIN_HIST = 6;      // historico minimo para avaliar
const FRACAO_TREINO = 0.65;
const PASTA = path.join(__dirname, '..', 'dados');

// ---------- 1. carregar jogos e construir o historico de cada jogador ----------
function carregar() {
  const pasta = path.join(PASTA, 'jogos');
  const jogos = {};
  for (const f of fs.readdirSync(pasta)) {
    if (!f.endsWith('.json')) continue;
    const g = JSON.parse(fs.readFileSync(path.join(pasta, f), 'utf8'));
    if (g.estado === 'played') jogos[g.id] = g;
  }
  const porJogador = {};
  Object.values(jogos).forEach((g) => {
    g.jog.forEach((x) => {
      (porJogador[x.s] = porJogador[x.s] || []).push(Object.assign({ id: g.id, t: new Date(g.data).getTime() }, x));
    });
  });
  Object.values(porJogador).forEach((l) => l.sort((a, b) => b.t - a.t));
  return { jogos, porJogador };
}

function construirAlvos(jogos, porJogador) {
  const alvos = [];
  Object.keys(porJogador).forEach((slug) => {
    const l = porJogador[slug];
    for (let i = 0; i < l.length; i++) {
      const x = l[i];
      if (!x.tit || !(x.proj > 0) || !x.pos) continue;
      const ant = l.slice(i + 1, i + 1 + N_HIST);
      if (ant.length < MIN_HIST) continue;
      const g = jogos[x.id];
      if (!g || !g.csC || !g.csF) continue;
      const ehCasa = g.casa === x.eq;
      if (!ehCasa && g.fora !== x.eq) continue;
      const alvo = { slug, pos: x.pos, proj: x.proj, y: x.pts, id: x.id, eq: x.eq, t: x.t, ehCasa, europa: /^uefa-/.test(g.comp || ''),
        csEq: ehCasa ? g.csC : g.csF, csAdv: ehCasa ? g.csF : g.csC, ant };
      alvo.pr = M.preparar(alvo);
      alvos.push(alvo);
    }
  });
  alvos.sort((a, b) => a.t - b.t);
  return alvos;
}

// ---------- 2. medidas ----------
// CRPS a partir de amostras ordenadas: E|X-y| - 0.5 E|X-X'|
function crps(arr, y) {
  const n = arr.length; let s1 = 0, s2 = 0;
  for (let i = 0; i < n; i++) { s1 += Math.abs(arr[i] - y); s2 += arr[i] * (2 * i + 1 - n); }
  return s1 / n - s2 / (n * n);
}
const LIMIARES = [50, 60, 70, 80];
function avaliar(alvos, th) {
  M.semear(12345);
  let tot = 0, vies = 0, cob = 0;
  const br = {}; LIMIARES.forEach((t) => { br[t] = 0; });
  const pit = new Array(10).fill(0);
  const pos = {};
  for (const a of alvos) {
    const arr = M.preverTitular(a, a.pr, th, S);
    const y = a.y, n = arr.length;
    const c = crps(arr, y);
    tot += c;
    let m = 0; for (let i = 0; i < n; i++) m += arr[i]; m /= n;
    vies += m - y;
    const p = pos[a.pos] = pos[a.pos] || { n: 0, v: 0, c: 0 };
    p.n++; p.v += m - y; p.c += c;
    for (const t of LIMIARES) {
      let k = 0; for (let i = 0; i < n; i++) if (arr[i] >= t) k++;
      const q = k / n, o = y >= t ? 1 : 0; br[t] += (q - o) * (q - o);
    }
    let ab = 0; for (let i = 0; i < n; i++) if (arr[i] < y) ab++;
    pit[Math.min(9, Math.floor(ab / n * 10))]++;
    if (y >= arr[Math.floor(0.1 * n)] && y <= arr[Math.floor(0.9 * n)]) cob++;
  }
  const N = alvos.length;
  LIMIARES.forEach((t) => { br[t] /= N; });
  Object.values(pos).forEach((p) => { p.v /= p.n; p.c /= p.n; });
  return { n: N, crps: tot / N, vies: vies / N, brier: br, cob80: cob / N, pit: pit.map((c) => Math.round(100 * c / N)), pos };
}
function referencia(alvos) {
  M.semear(12345);
  let tot = 0;
  for (const a of alvos) {
    const arr = new Float64Array(S);
    for (let k = 0; k < S; k++) arr[k] = M.clip(a.proj + 18 * M.normal());
    arr.sort();
    tot += crps(arr, a.y);
  }
  return tot / alvos.length;
}
const d = (x, c) => x.toFixed(c === undefined ? 3 : c).replace('.', ',');
function fmt(r) {
  return 'CRPS ' + d(r.crps) + ', viés ' + d(r.vies, 1) + ', Brier a 60, 70 e 80 pontos: ' + d(r.brier[60], 4) + ', ' + d(r.brier[70], 4) + ', ' + d(r.brier[80], 4) +
    ', cobertura 10-90: ' + Math.round(r.cob80 * 100) + ' %.';
}
function fmtPos(r) {
  const nomes = { Goalkeeper: 'GR', Defender: 'DEF', Midfielder: 'MED', Forward: 'AV' };
  return Object.keys(nomes).filter((k) => r.pos[k]).map((k) => nomes[k] + ' ' + d(r.pos[k].v, 1) + ' (n ' + r.pos[k].n + ')').join('; ');
}

// ---------- 3. afinacao: um parametro de cada vez, duas passagens, so no treino ----------
function copia(th) { return JSON.parse(JSON.stringify(th)); }
function definir(th, nome, v) {
  const t = copia(th);
  const [a, b] = nome.split('.');
  if (b) { if (typeof t[a] !== 'object') { const x = t[a]; t[a] = { Goalkeeper: x, Defender: x, Midfielder: x, Forward: x }; } t[a][b] = v; } else t[nome] = v;
  return t;
}
function ler(th, nome) { const [a, b] = nome.split('.'); return b ? (typeof th[a] === 'object' ? th[a][b] : th[a]) : th[nome]; }
function afinar(treino, th0, grelha, log) {
  let th = copia(th0), atual = avaliar(treino, th);
  for (let passagem = 0; passagem < 2; passagem++) {
    for (const nome of Object.keys(grelha)) {
      let melhorV = ler(th, nome), melhorR = atual;
      for (const v of grelha[nome]) {
        if (v === ler(th, nome)) continue;
        const r = avaliar(treino, definir(th, nome, v));
        if (r.crps < melhorR.crps - 0.002) { melhorR = r; melhorV = v; }
      }
      if (melhorV !== ler(th, nome)) {
        log('  ' + nome + ': ' + ler(th, nome) + ' para ' + melhorV + ' (CRPS de treino ' + d(atual.crps) + ' para ' + d(melhorR.crps) + ')');
        th = definir(th, nome, melhorV); atual = melhorR;
      }
    }
  }
  return th;
}

// ---------- 4. correlacao entre colegas do mesmo jogo ----------
function corr(x, y) { const mx = M.media(x), my = M.media(y); let sxy = 0, sx = 0, sy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return sxy / Math.sqrt(sx * sy); }
function correlacoes(alvos, th) {
  M.semear(777);
  const grupos = {};
  alvos.forEach((a) => { const k = a.id + '|' + a.eq; (grupos[k] = grupos[k] || []).push(a); });
  const px = [], py = [];
  const medias = new Map();
  alvos.forEach((a) => { const arr = M.preverTitular(a, a.pr, th, 400); medias.set(a, M.media(Array.from(arr))); });
  Object.values(grupos).forEach((l) => { for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { px.push(l[i].y - medias.get(l[i])); py.push(l[j].y - medias.get(l[j])); } });
  const real = px.length ? corr(px, py) : NaN;
  const cm = [];
  Object.values(grupos).filter((l) => l.length >= 2).slice(0, 300).forEach((l) => {
    const a = l[0], b = l[1], NS = 1500, go = { m: new Int8Array(NS), s: new Int8Array(NS) };
    for (let i = 0; i < NS; i++) { go.m[i] = M.poisson(a.pr.lFor); go.s[i] = M.poisson(a.pr.lAg); }
    cm.push(corr(Array.from(M.preverTitular(a, a.pr, th, NS, go, false)), Array.from(M.preverTitular(b, b.pr, th, NS, go, false))));
  });
  return { real, pares: px.length, modelo: cm.length ? M.media(cm) : NaN };
}

// ---------- principal ----------
function principal() {
  const linhas = [];
  const log = (t) => { console.log(t); linhas.push(t); };
  const { jogos, porJogador } = carregar();
  const alvos = construirAlvos(jogos, porJogador);
  if (!alvos.length) { log('Sem titularidades para avaliar. Corre primeiro: node teste/recolher.js'); return; }
  const corte = Math.floor(alvos.length * FRACAO_TREINO);
  const treino = alvos.slice(0, corte), valid = alvos.slice(corte);
  const dia = (t) => new Date(t).toISOString().slice(0, 10);
  log('Jogos guardados: ' + Object.keys(jogos).length + '. Titularidades avaliadas: ' + alvos.length + ', de ' + dia(alvos[0].t) + ' a ' + dia(alvos[alvos.length - 1].t) + '.');
  log('Treino: ' + treino.length + ' titularidades até ' + dia(treino[treino.length - 1].t) + '. Validação: ' + valid.length + ' titularidades depois disso.');
  log('');
  log('Referência, só a previsão do Sorare com desvio 18: CRPS em todos os jogos ' + d(referencia(alvos)) + ', na validação ' + d(referencia(valid)) + '.');
  const v51 = M.PARAM_V51;
  const rTodos = avaliar(alvos, v51), rValid51 = avaliar(valid, v51);
  log('Versão 5.1, todos os jogos: ' + fmt(rTodos));
  log('Viés por posição na 5.1, previsto menos real: ' + fmtPos(rTodos) + '.');
  log('Versão 5.1, validação: ' + fmt(rValid51));
  // sem correcao por posicao, para ver o vies cru
  const semSoma = definir(definir(definir(definir(v51, 'soma.Goalkeeper', 0), 'soma.Defender', 0), 'soma.Midfielder', 0), 'soma.Forward', 0);
  const rCru = avaliar(alvos, semSoma);
  log('Sem correção por posição (só a previsão do Sorare como média): ' + fmt(rCru));
  log('Viés por posição sem correção: ' + fmtPos(rCru) + '.');
  log('');
  log('Afinação no treino:');
  const GRELHA = {
    'soma.Goalkeeper': [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 8],
    'soma.Defender': [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 6.5, 8],
    'soma.Midfielder': [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 8],
    'soma.Forward': [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 6.5, 8],
    'inclin.Goalkeeper': [-1, -0.8, -0.7, -0.6, -0.5, -0.4, -0.3, -0.2, 0],
    'inclin.Defender': [-0.4, -0.3, -0.2, -0.1, 0, 0.1],
    'inclin.Midfielder': [-0.4, -0.3, -0.2, -0.1, 0, 0.1],
    'inclin.Forward': [-0.4, -0.3, -0.2, -0.1, 0, 0.1],
    wProj: [0.7, 0.8, 0.9, 1],
    escDisp: [0.8, 0.9, 1, 1.1, 1.2, 1.3],
    piso: [0.3, 0.5, 0.7],
    pesoReal: [0.2, 0.35, 0.5, 0.65],
    kPasse: [0.08, 0.12, 0.16],
  };
  const thA = afinar(treino, v51, GRELHA, log);
  const rTreinoA = avaliar(treino, thA), rValidA = avaliar(valid, thA);
  log('Afinado, treino: ' + fmt(rTreinoA));
  log('Afinado, validação: ' + fmt(rValidA));
  log('Viés por posição do afinado na validação: ' + fmtPos(rValidA) + '.');
  const melhora = rValid51.crps - rValidA.crps;
  const alto = valid.filter((a) => a.proj >= 50);
  const rAlto51 = avaliar(alto, v51), rAltoA = avaliar(alto, thA);
  log('Só previsão de 50 ou mais, validação (' + alto.length + ' titularidades). 5.1: ' + fmt(rAlto51));
  log('Só previsão de 50 ou mais, validação. Afinado: ' + fmt(rAltoA));
  log('Viés por posição do afinado, previsão de 50 ou mais: ' + fmtPos(rAltoA) + '.');
  log('Diferença na validação (5.1 menos afinado): ' + d(melhora) + ' de CRPS. ' + (melhora > 0.01 ? 'O afinado é melhor.' : 'Sem melhoria clara.'));
  log('');
  const co = correlacoes(alvos, thA);
  log('Correlação real entre colegas do mesmo jogo (resíduos): ' + d(co.real) + ' em ' + co.pares + ' pares. Modelo com golosComuns ' + thA.golosComuns + ': ' + d(co.modelo) + '.');
  co.alternativas = {};
  [0.4, 1].forEach((gcm) => { const c2 = correlacoes(alvos, definir(thA, 'golosComuns', gcm)); co.alternativas[gcm] = c2.modelo; log('Modelo com golosComuns ' + gcm + ': ' + d(c2.modelo) + '.'); });
  const res = { data: new Date().toISOString(), titularidades: alvos.length, treino: treino.length, validacao: valid.length,
    referencia: referencia(valid), v51: { todos: rTodos, validacao: rValid51 }, semCorrecao: rCru,
    afinado: { parametros: thA, treino: rTreinoA, validacao: rValidA, alto51: rAlto51, altoAfinado: rAltoA }, correlacao: co, texto: linhas };
  fs.writeFileSync(path.join(PASTA, 'resultado-teste.json'), JSON.stringify(res, null, 1));
  log('Resultado guardado em dados/resultado-teste.json.');
}

if (require.main === module) principal();
module.exports = { carregar, construirAlvos, avaliar, crps, correlacoes, afinar, definir };
