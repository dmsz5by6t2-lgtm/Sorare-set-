// Compara o que o otimizador previu com o que aconteceu.
// 1. No Sorare, corre o marcador e carrega em "Copiar registo de previsoes".
// 2. No Terminal, dentro da pasta do projeto:  pbpaste > registo/$(date +%F-%H%M).json
// 3. node teste/registo.js
// Junta todos os ficheiros de registo/, vai buscar os resultados dos jogos ja terminados a API publica
// (guardados em dados/jogos, para nao os pedir outra vez) e mede, por semana:
//   - probabilidade de titular: prevista contra a frequencia real, por faixas, Brier e log loss,
//     pesos do Sorare contra o historico e separacao por fase (perto do jogo / antes);
//   - pontos: media prevista contra a real (todos e so titulares), vies por posicao e por faixa
//     da previsao do Sorare, PIT a partir dos quantis guardados e desvio dos erros padronizados;
//   - equipas propostas: probabilidade prevista de passar o alvo contra o que aconteceu e,
//     com os registos novos, calibracao a 400, 440 e 480 (pAlvos), PIT e sdz do total;
//   - candidatas do top 20 (registos novos): analise separada, deduplicadas por equipa e capitao,
//     calibracao a 400, 440 e 480. Candidatas da mesma corrida sobrepoem-se muito: nao sao
//     observacoes independentes, por isso os numeros servem para comparar, nao como amostra grande.
// Compativel com registos antigos (sem pAlvos, quantis, fase nem candidatas): essas partes sao omitidas.
// Escreve o resumo no ecra e em registo/resumo.json.
'use strict';
const fs = require('fs');
const path = require('path');
const { pedirJogo } = require('./recolher');

const RAIZ = path.join(__dirname, '..');
const PASTA_REG = path.join(RAIZ, 'registo');
const PASTA_JOGOS = path.join(RAIZ, 'dados', 'jogos');
fs.mkdirSync(PASTA_REG, { recursive: true });
fs.mkdirSync(PASTA_JOGOS, { recursive: true });

const d = (x, c) => (x === null || x === undefined || isNaN(x)) ? 'sem dados' : x.toFixed(c === undefined ? 1 : c).replace('.', ',');
const pc = (x) => (x === null || x === undefined || isNaN(x)) ? 'sem dados' : Math.round(x * 100) + ' %';
const media = (l, f) => l.length ? l.reduce((s, x) => s + f(x), 0) / l.length : NaN;
function semana(t) {
  const dt = new Date(t); const dia = (dt.getUTCDay() + 6) % 7;
  const seg = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - dia));
  return 'semana de ' + seg.toISOString().slice(0, 10);
}
// pares [probabilidade prevista, aconteceu 0/1]
const brierDe = (pares) => media(pares, ([p, y]) => (p - y) ** 2);
// as probabilidades guardadas vem arredondadas a 3 casas; limitar a [0,0005, 0,9995]
// evita log loss infinito por um 0 ou 1 que e apenas arredondamento
const logLossDe = (pares) => media(pares, ([p, y]) => {
  const q = Math.min(0.9995, Math.max(0.0005, p));
  return -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
});
function metricasBinarias(pares) {
  if (!pares.length) return null;
  return {
    n: pares.length,
    previsto: media(pares, ([p]) => p),
    real: media(pares, ([, y]) => y),
    brier: brierDe(pares),
    logLoss: logLossDe(pares),
  };
}
// PIT aproximado a partir dos quantis guardados (q10..q90), por interpolacao linear entre eles
// e extrapolacao com o declive do primeiro/ultimo troco, limitado a [0, 1]
function pitDe(quantis, real) {
  if (!quantis) return null;
  const pontos = [[0.1, quantis.q10], [0.25, quantis.q25], [0.5, quantis.q50], [0.75, quantis.q75], [0.9, quantis.q90]]
    .filter(([, q]) => typeof q === 'number' && !isNaN(q));
  if (pontos.length < 2) return null;
  for (let i = 0; i < pontos.length - 1; i++) {
    const [p1, q1] = pontos[i], [p2, q2] = pontos[i + 1];
    if (real <= q2 || i === pontos.length - 2) {
      if (q2 === q1) return real <= q1 ? p1 : p2;
      const pit = p1 + (p2 - p1) * (real - q1) / (q2 - q1);
      return Math.min(1, Math.max(0, pit));
    }
  }
  return null;
}
const quantisDe = (x) => x.quantis || (typeof x.q10 === 'number' ? { q10: x.q10, q25: x.q25, q50: x.q50, q75: x.q75, q90: x.q90 } : null);
function resumoPit(l, realDe) {
  const pits = l.map((x) => pitDe(quantisDe(x), realDe(x))).filter((x) => x !== null);
  if (!pits.length) return null;
  return {
    n: pits.length,
    media: media(pits, (x) => x),
    abaixo10: pits.filter((x) => x <= 0.1).length / pits.length,
    acima90: pits.filter((x) => x >= 0.9).length / pits.length,
  };
}
function resumoSdz(l, realDe) {
  const zs = l.filter((x) => typeof x.dp === 'number' && x.dp > 0 && typeof x.media === 'number')
    .map((x) => (realDe(x) - x.media) / x.dp);
  if (!zs.length) return null;
  const m = media(zs, (x) => x);
  return { n: zs.length, media: m, desvio: Math.sqrt(media(zs, (z) => (z - m) ** 2)) };
}
const assinaturaEq = (e) => (e.cartas || []).map((c) => c.slug + '|' + c.jogo + '|' + c.bonus + (c.cap ? '|cap' : '')).sort().join(',');

function lerRegistos() {
  const jog = {}, eq = {};
  const ficheiros = fs.readdirSync(PASTA_REG).filter((f) => f.endsWith('.json') && f !== 'resumo.json');
  for (const f of ficheiros) {
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(PASTA_REG, f), 'utf8')); } catch (e) { console.log('Aviso: ' + f + ' não é JSON válido, ignorado.'); continue; }
    Object.values(r.jog || {}).forEach((x) => {
      if (x.t >= x.dj) return; // so previsoes feitas antes do jogo
      const k = x.slug + '|' + x.jogo;
      if (!jog[k] || jog[k].t < x.t) jog[k] = x; // fica a ultima previsao antes do jogo
    });
    // as candidatas da mesma corrida tem o mesmo t e tipo: a chave tem de incluir ordem e equipa
    (r.eq || []).forEach((e) => { eq[e.t + '|' + e.tipo + '|' + (e.ordem || '') + '|' + assinaturaEq(e)] = e; });
  }
  return { jog: Object.values(jog), eq: Object.values(eq), ficheiros: ficheiros.length };
}

async function jogo(id, cache) {
  if (cache[id] !== undefined) return cache[id];
  const f = path.join(PASTA_JOGOS, id + '.json');
  let g = null;
  if (fs.existsSync(f)) g = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!g || g.estado !== 'played') {
    try { g = await pedirJogo(id); } catch (e) { console.log('Aviso: ' + e.message); g = null; }
    if (g && g.estado === 'played') fs.writeFileSync(f, JSON.stringify(g));
  }
  cache[id] = g && g.estado === 'played' ? g : null;
  return cache[id];
}

async function principal() {
  const { jog, eq, ficheiros } = lerRegistos();
  console.log('Ficheiros de registo: ' + ficheiros + '. Previsões de jogadores: ' + jog.length + '. Equipas: ' + eq.length + '.');
  if (!jog.length) { console.log('Ainda não há previsões. Vê as instruções no início deste ficheiro ou no LEIA-ME.'); return; }
  const agora = Date.now(), cache = {};
  const ids = Array.from(new Set(jog.filter((x) => x.dj < agora - 3 * 3600000).map((x) => x.jogo)));
  console.log('Jogos já terminados a verificar: ' + ids.length + '.');
  for (const id of ids) await jogo(id, cache);

  // resultados de cada previsao
  const linhas = [];
  for (const x of jog) {
    const g = cache[x.jogo];
    if (!g) continue;
    const r = g.jog.find((p) => p.s === x.slug);
    // jogador fora da convocatoria: nao foi titular, 0 pontos
    linhas.push(Object.assign({}, x, { real: r ? r.pts : 0, tit: r ? r.tit : false, jogou: r ? r.min > 0 : false, min: r ? r.min : 0, sem: semana(x.dj) }));
  }
  const out = [];
  const log = (t) => { console.log(t); out.push(t); };
  log('Previsões com resultado conhecido: ' + linhas.length + '.');
  if (!linhas.length) { fs.writeFileSync(path.join(PASTA_REG, 'resumo.json'), JSON.stringify({ texto: out }, null, 1)); return; }

  function bloco(l, titulo, detalhe) {
    log('');
    log(titulo + ': ' + l.length + ' previsões.');
    const pares = l.map((x) => [x.pTit, x.tit ? 1 : 0]);
    const mt = metricasBinarias(pares);
    const paresBase = l.map((x) => [mt.real, x.tit ? 1 : 0]);
    log('Titular: previsto em média ' + pc(mt.previsto) + ', real ' + pc(mt.real) +
      '. Brier ' + d(mt.brier, 3) + ' (sem modelo: ' + d(brierDe(paresBase), 3) + '), log loss ' + d(mt.logLoss, 3) +
      ' (sem modelo: ' + d(logLossDe(paresBase), 3) + ').');
    const faixas = [[0, 0.2], [0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 0.9], [0.9, 1.01]];
    faixas.forEach(([a, b]) => {
      const f = l.filter((x) => x.pTit >= a && x.pTit < b);
      if (!f.length) return;
      log('  Previsto entre ' + Math.round(a * 100) + ' e ' + Math.min(100, Math.round(b * 100)) + ' %: ' + f.length + ' casos, previsto ' +
        pc(media(f, (x) => x.pTit)) + ', titular de facto ' + pc(media(f, (x) => x.tit ? 1 : 0)) + '.');
    });
    const semOdds = l.filter((x) => x.start == null);
    if (semOdds.length) log('  Sem probabilidade do Sorare (estimada pelo histórico): ' + semOdds.length + ' casos, titular de facto ' + pc(media(semOdds, (x) => x.tit ? 1 : 0)) + '.');
    // peso da probabilidade do Sorare face ao historico (versao 5.9 em diante: o registo guarda pHist;
    // a 5.11 guarda tambem pSorare normalizada, mas start/10000 da o mesmo nos registos antigos)
    const pSorareDe = (x) => typeof x.pSorare === 'number' ? x.pSorare : (x.start != null ? x.start / 10000 : null);
    const ambos = l.filter((x) => pSorareDe(x) !== null && typeof x.pHist === 'number' && pSorareDe(x) < 0.99);
    let pesosSorare = null;
    if (ambos.length >= 30) {
      pesosSorare = [0, 0.25, 0.5, 0.75, 1].map((w) => {
        const m = metricasBinarias(ambos.map((x) => [w * pSorareDe(x) + (1 - w) * x.pHist, x.tit ? 1 : 0]));
        return { peso: w, n: m.n, brier: m.brier, logLoss: m.logLoss };
      });
      log('  Peso do Sorare contra o histórico (' + ambos.length + ' casos): ' +
        pesosSorare.map((r) => Math.round(r.peso * 100) + ' % Brier ' + d(r.brier, 3) + '/log loss ' + d(r.logLoss, 3)).join('; ') + '. O otimizador usa 50 %.');
    }
    // fase da previsao (registos da 5.11 em diante): perto do jogo, com onzes ou quase, contra antes
    let fases = null;
    const comFase = l.filter((x) => x.fase === 'perto-do-jogo' || x.fase === 'antes');
    if (comFase.length) {
      fases = {};
      ['perto-do-jogo', 'antes'].forEach((fase) => {
        const f = comFase.filter((x) => x.fase === fase);
        if (!f.length) return;
        const m = metricasBinarias(f.map((x) => [x.pTit, x.tit ? 1 : 0]));
        fases[fase] = m;
        log('  Fase ' + fase + ': ' + m.n + ' casos, previsto ' + pc(m.previsto) + ', real ' + pc(m.real) +
          ', Brier ' + d(m.brier, 3) + ', log loss ' + d(m.logLoss, 3) + '.');
      });
    }
    const vies = media(l, (x) => x.media - x.real);
    const tits = l.filter((x) => x.tit);
    const viesT = tits.length ? media(tits, (x) => x.mu - x.real) : NaN;
    log('Pontos: média prevista menos real ' + d(vies) + ' em todos; nos titulares, média de titular prevista menos real ' + d(viesT) + ' (n ' + tits.length + ').');
    const resultado = { n: l.length, brier: mt.brier, logLoss: mt.logLoss, brierBase: brierDe(paresBase), logLossBase: logLossDe(paresBase), base: mt.real, vies, viesT, pesosSorare, fases };
    if (detalhe) {
      const porPosicao = {};
      Array.from(new Set(l.map((x) => x.pos))).sort().forEach((pos) => {
        const f = l.filter((x) => x.pos === pos), ft = f.filter((x) => x.tit);
        porPosicao[pos] = {
          n: f.length, vies: media(f, (x) => x.media - x.real),
          nTit: ft.length, viesTit: ft.length ? media(ft, (x) => x.mu - x.real) : null,
        };
        log('  Pontos ' + pos + ': viés ' + d(porPosicao[pos].vies) + ' (n ' + f.length + '), nos titulares ' + d(porPosicao[pos].viesTit) + ' (n ' + ft.length + ').');
      });
      const faixasProj = [[0, 40], [40, 50], [50, 60], [60, Infinity]];
      const porFaixaProj = faixasProj.map(([a, b]) => {
        const f = l.filter((x) => typeof x.proj === 'number' && x.proj >= a && x.proj < b);
        if (!f.length) return null;
        const ft = f.filter((x) => x.tit);
        const r = { faixa: a + '-' + (b === Infinity ? '+' : b), n: f.length, vies: media(f, (x) => x.media - x.real), nTit: ft.length, viesTit: ft.length ? media(ft, (x) => x.mu - x.real) : null };
        log('  Pontos com proj ' + r.faixa + ': viés ' + d(r.vies) + ' (n ' + r.n + '), nos titulares ' + d(r.viesTit) + ' (n ' + r.nTit + ').');
        return r;
      }).filter(Boolean);
      // quantis so existem para jogadores das equipas guardadas/top 20: amostra selecionada, nao todos
      const pit = resumoPit(l, (x) => x.real);
      if (pit) log('  PIT dos pontos (quantis guardados, jogadores das equipas guardadas/top 20): n ' + pit.n + ', média ' + d(pit.media, 3) +
        ' (ideal 0,5), abaixo de 0,1 em ' + pc(pit.abaixo10) + ' e acima de 0,9 em ' + pc(pit.acima90) + ' (ideal 10 % cada).');
      const sdz = resumoSdz(l, (x) => x.real);
      if (sdz) log('  Erros padronizados dos pontos: n ' + sdz.n + ', média ' + d(sdz.media, 3) + ', desvio ' + d(sdz.desvio, 3) + ' (ideal 1; acima disso, dispersão subestimada).');
      resultado.pontos = { porPosicao, porFaixaProj, pit, sdz };
    }
    return resultado;
  }
  const resumo = { total: bloco(linhas, 'Total', true), semanas: {} };
  Array.from(new Set(linhas.map((x) => x.sem))).sort().forEach((s) => { resumo.semanas[s] = bloco(linhas.filter((x) => x.sem === s), 'Na ' + s, false); });

  // equipas: propostas (melhor/vidas) e candidatas do top 20, sempre separadas
  const eqRes = [];
  for (const e of eq) {
    let tot = 0, completo = true, inicio = Infinity;
    for (const c of e.cartas) {
      const g = await jogo(c.jogo, cache);
      if (!g) { completo = false; break; }
      const r = g.jog.find((p) => p.s === c.slug);
      tot += (r ? r.pts : 0) * (c.bonus + (c.cap ? 0.5 : 0));
      const dj = typeof c.dj === 'number' ? c.dj : Date.parse(g.data);
      if (!isNaN(dj) && dj < inicio) inicio = dj;
    }
    if (completo) eqRes.push(Object.assign({}, e, { real: tot, passou: tot >= e.alvo, inicio: inicio === Infinity ? null : inicio, assinatura: assinaturaEq(e) }));
  }
  const propostas = eqRes.filter((e) => e.tipo !== 'candidata' && e.tipo !== 'soprob');
  // candidatas deduplicadas por equipa e capitao: fica a previsao mais recente antes do primeiro jogo
  const candPorAssinatura = {};
  eqRes.filter((e) => e.tipo === 'candidata').forEach((e) => {
    if (e.inicio !== null && e.t >= e.inicio) return;
    const atual = candPorAssinatura[e.assinatura];
    if (!atual || atual.t < e.t) candPorAssinatura[e.assinatura] = e;
  });
  const candidatas = Object.values(candPorAssinatura);
  function porAlvos(l) {
    const r = {};
    [400, 440, 480].forEach((alvo) => {
      const f = l.filter((e) => e.pAlvos && typeof e.pAlvos[String(alvo)] === 'number');
      if (f.length) r[String(alvo)] = metricasBinarias(f.map((e) => [e.pAlvos[String(alvo)], e.real >= alvo ? 1 : 0]));
    });
    return r;
  }
  function linhaAlvos(titulo, r) {
    Object.keys(r).forEach((alvo) => {
      const m = r[alvo];
      log('  ' + titulo + ' a ' + alvo + ': n ' + m.n + ', probabilidade média prevista ' + pc(m.previsto) + ', passaram ' + pc(m.real) +
        ', Brier ' + d(m.brier, 3) + ', log loss ' + d(m.logLoss, 3) + '.');
    });
  }
  if (propostas.length) {
    log('');
    const pm = media(propostas, (x) => x.p), pr = media(propostas, (x) => x.passou ? 1 : 0);
    log('Equipas propostas com resultado: ' + propostas.length + '. Probabilidade prevista de passar em média ' + pc(pm) + ', passaram ' + pc(pr) +
      '. Pontuação prevista menos real: ' + d(media(propostas, (x) => x.media - x.real)) + '.');
    log('Nota: são as equipas propostas, mesmo que não as tenhas submetido.');
    linhaAlvos('Propostas', porAlvos(propostas));
    const pitEq = resumoPit(propostas, (x) => x.real);
    if (pitEq) log('  PIT do total das propostas: n ' + pitEq.n + ', média ' + d(pitEq.media, 3) + ' (ideal 0,5), abaixo de 0,1 em ' + pc(pitEq.abaixo10) + ', acima de 0,9 em ' + pc(pitEq.acima90) + '.');
    const sdzEq = resumoSdz(propostas, (x) => x.real);
    if (sdzEq) log('  Erros padronizados do total das propostas: n ' + sdzEq.n + ', média ' + d(sdzEq.media, 3) + ', desvio ' + d(sdzEq.desvio, 3) + ' (ideal 1).');
    resumo.equipasDistribuicao = { pit: pitEq, sdz: sdzEq };
  }
  if (candidatas.length) {
    log('');
    log('Candidatas do top 20 com resultado, deduplicadas por equipa e capitão: ' + candidatas.length + '.');
    log('Aviso: candidatas da mesma corrida sobrepõem-se muito (jogadores e jogos repetidos) e não são observações independentes; usa estes números para comparar calibração, não como se fossem ' + candidatas.length + ' equipas independentes.');
    linhaAlvos('Candidatas', porAlvos(candidatas));
  }
  // SoProb em teste (5.32): previsao do Sorare corrigida (mu) contra PS, nos mesmos titulares com 45 minutos ou mais,
  // e a equipa do SoProb contra a recomendada da mesma corrida
  const comSp = linhas.filter((x) => x.sp && typeof x.sp.ps === 'number');
  if (comSp.length) {
    const t = comSp.filter((x) => x.tit && x.min >= 45);
    log('');
    log('SoProb em teste: ' + comSp.length + ' previsões com resultado, ' + t.length + ' de titulares com 45 minutos ou mais.');
    const erro = (f) => ({ vies: media(t, (x) => f(x) - x.real), erroMedio: media(t, (x) => Math.abs(f(x) - x.real)) });
    const sp = { n: t.length, otimizador: erro((x) => x.mu), soprob: erro((x) => x.sp.ps) };
    if (t.length) {
      log('  Otimizador: viés ' + d(sp.otimizador.vies) + ', erro médio ' + d(sp.otimizador.erroMedio, 2) + '. SoProb: viés ' + d(sp.soprob.vies) + ', erro médio ' + d(sp.soprob.erroMedio, 2) + '.');
      const q = t.filter((x) => typeof x.sp.q === 'number');
      if (q.length) { sp.q80 = media(q, (x) => x.real <= x.sp.q ? 1 : 0); log('  Ficaram abaixo do Q80 do SoProb ' + pc(sp.q80) + ' (ideal 80 %).'); }
    }
    const st = comSp.filter((x) => typeof x.sp.st === 'number');
    if (st.length) {
      sp.titular = { n: st.length, otimizador: brierDe(st.map((x) => [x.pTit, x.tit ? 1 : 0])), soprob: brierDe(st.map((x) => [x.sp.st / 100, x.tit ? 1 : 0])) };
      log('  Titularidade, Brier: otimizador ' + d(sp.titular.otimizador, 3) + ', SoProb ' + d(sp.titular.soprob, 3) + ' (n ' + st.length + ').');
    }
    // corridas repetidas da mesma comparacao contam uma vez: fica a ultima antes do primeiro jogo
    const pares = {};
    eqRes.filter((e) => e.tipo === 'soprob').forEach((s) => {
      const n = eqRes.find((e) => e.tipo === 'melhor' && e.t === s.t);
      if (!n || (n.inicio !== null && s.t >= n.inicio)) return;
      const k = n.assinatura + '##' + s.assinatura;
      if (!pares[k] || pares[k].s.t < s.t) pares[k] = { s, n };
    });
    const l = Object.values(pares), dif = l.filter((p) => p.s.assinatura !== p.n.assinatura);
    sp.equipas = { n: l.length, diferentes: dif.length };
    if (l.length) log('  Comparações de equipas: ' + l.length + ', com equipa ou capitão diferente em ' + dif.length + '.');
    if (dif.length) {
      Object.assign(sp.equipas, { pontosNormal: media(dif, (p) => p.n.real), pontosSoprob: media(dif, (p) => p.s.real), passouNormal: media(dif, (p) => p.n.passou ? 1 : 0), passouSoprob: media(dif, (p) => p.s.passou ? 1 : 0) });
      log('  Nas diferentes: otimizador ' + d(sp.equipas.pontosNormal) + ' pontos e passou ' + pc(sp.equipas.passouNormal) + '; SoProb ' + d(sp.equipas.pontosSoprob) + ' pontos e passou ' + pc(sp.equipas.passouSoprob) + '.');
    }
    log('  Com poucas semanas, diferenças pequenas podem ser acaso.');
    resumo.soprob = sp;
  }
  const simplifica = (l) => l.map((e) => ({
    t: e.t, tipo: e.tipo, ordem: e.ordem || null, alvo: e.alvo, p: e.p, pAlvos: e.pAlvos || null,
    media: e.media, dp: e.dp || null, quantis: quantisDe(e), real: e.real, passou: e.passou,
  }));
  resumo.equipas = simplifica(propostas);
  resumo.equipasPorAlvo = porAlvos(propostas);
  resumo.candidatas = simplifica(candidatas);
  resumo.candidatasPorAlvo = porAlvos(candidatas);
  resumo.texto = out;
  fs.writeFileSync(path.join(PASTA_REG, 'resumo.json'), JSON.stringify(resumo, null, 1));
  console.log('');
  console.log('Resumo guardado em registo/resumo.json.');
}

principal().catch((e) => { console.error('ERRO: ' + (e && e.stack || e)); process.exit(1); });
