// Compara o que o otimizador previu com o que aconteceu.
// 1. No Sorare, corre o marcador e carrega em "Copiar registo de previsoes".
// 2. No Terminal, dentro da pasta do projeto:  pbpaste > registo/$(date +%F-%H%M).json
// 3. node teste/registo.js
// Junta todos os ficheiros de registo/, vai buscar os resultados dos jogos ja terminados a API publica
// (guardados em dados/jogos, para nao os pedir outra vez) e mede, por semana:
//   - probabilidade de titular: prevista contra a frequencia real, por faixas, e Brier;
//   - pontos: media prevista contra a real (todos os jogadores e so os titulares);
//   - equipas propostas: probabilidade prevista de passar o alvo contra o que aconteceu.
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

const d = (x, c) => (x === null || isNaN(x)) ? 'sem dados' : x.toFixed(c === undefined ? 1 : c).replace('.', ',');
const pc = (x) => (x === null || isNaN(x)) ? 'sem dados' : Math.round(x * 100) + ' %';
function semana(t) {
  const dt = new Date(t); const dia = (dt.getUTCDay() + 6) % 7;
  const seg = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - dia));
  return 'semana de ' + seg.toISOString().slice(0, 10);
}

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
    (r.eq || []).forEach((e) => { eq[e.t + '|' + e.tipo] = e; });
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
    linhas.push(Object.assign({}, x, { real: r ? r.pts : 0, tit: r ? r.tit : false, jogou: r ? r.min > 0 : false, sem: semana(x.dj) }));
  }
  const out = [];
  const log = (t) => { console.log(t); out.push(t); };
  log('Previsões com resultado conhecido: ' + linhas.length + '.');
  if (!linhas.length) { fs.writeFileSync(path.join(PASTA_REG, 'resumo.json'), JSON.stringify({ texto: out }, null, 1)); return; }

  function bloco(l, titulo) {
    log('');
    log(titulo + ': ' + l.length + ' previsões.');
    const brier = l.reduce((s, x) => s + (x.pTit - (x.tit ? 1 : 0)) ** 2, 0) / l.length;
    const base = l.reduce((s, x) => s + (x.tit ? 1 : 0), 0) / l.length;
    const brierBase = l.reduce((s, x) => s + (base - (x.tit ? 1 : 0)) ** 2, 0) / l.length;
    log('Titular: previsto em média ' + pc(l.reduce((s, x) => s + x.pTit, 0) / l.length) + ', real ' + pc(base) +
      '. Brier ' + d(brier, 3) + ' (sem modelo, sempre a mesma probabilidade: ' + d(brierBase, 3) + ').');
    const faixas = [[0, 0.2], [0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 0.9], [0.9, 1.01]];
    faixas.forEach(([a, b]) => {
      const f = l.filter((x) => x.pTit >= a && x.pTit < b);
      if (!f.length) return;
      log('  Previsto entre ' + Math.round(a * 100) + ' e ' + Math.min(100, Math.round(b * 100)) + ' %: ' + f.length + ' casos, previsto ' +
        pc(f.reduce((s, x) => s + x.pTit, 0) / f.length) + ', titular de facto ' + pc(f.filter((x) => x.tit).length / f.length) + '.');
    });
    const semOdds = l.filter((x) => x.start == null);
    if (semOdds.length) log('  Sem probabilidade do Sorare (estimada pelo histórico): ' + semOdds.length + ' casos, titular de facto ' + pc(semOdds.filter((x) => x.tit).length / semOdds.length) + '.');
    // peso da probabilidade do Sorare face ao historico (versao 5.9 em diante: o registo guarda pHist)
    const ambos = l.filter((x) => x.start != null && typeof x.pHist === 'number' && x.start < 9900);
    if (ambos.length >= 30) {
      const res = [0, 0.25, 0.5, 0.75, 1].map((w) => [w, ambos.reduce((s, x) => s + (w * x.start / 10000 + (1 - w) * x.pHist - (x.tit ? 1 : 0)) ** 2, 0) / ambos.length]);
      log('  Peso do Sorare contra o histórico (' + ambos.length + ' casos), Brier: ' + res.map(([w, b]) => Math.round(w * 100) + ' % ' + d(b, 3)).join('; ') + '. O otimizador usa 50 %.');
    }
    const vies = l.reduce((s, x) => s + x.media - x.real, 0) / l.length;
    const tits = l.filter((x) => x.tit);
    const viesT = tits.length ? tits.reduce((s, x) => s + x.mu - x.real, 0) / tits.length : NaN;
    log('Pontos: média prevista menos real ' + d(vies) + ' em todos; nos titulares, média de titular prevista menos real ' + d(viesT) + ' (n ' + tits.length + ').');
    return { n: l.length, brier, brierBase, base, vies, viesT };
  }
  const resumo = { total: bloco(linhas, 'Total'), semanas: {} };
  Array.from(new Set(linhas.map((x) => x.sem))).sort().forEach((s) => { resumo.semanas[s] = bloco(linhas.filter((x) => x.sem === s), 'Na ' + s); });

  // equipas
  const eqRes = [];
  for (const e of eq) {
    let tot = 0, completo = true;
    for (const c of e.cartas) {
      const g = await jogo(c.jogo, cache);
      if (!g) { completo = false; break; }
      const r = g.jog.find((p) => p.s === c.slug);
      tot += (r ? r.pts : 0) * (c.bonus + (c.cap ? 0.5 : 0));
    }
    if (completo) eqRes.push({ tipo: e.tipo, p: e.p, media: e.media, real: tot, passou: tot >= e.alvo, alvo: e.alvo });
  }
  if (eqRes.length) {
    log('');
    const pm = eqRes.reduce((s, x) => s + x.p, 0) / eqRes.length, pr = eqRes.filter((x) => x.passou).length / eqRes.length;
    log('Equipas propostas com resultado: ' + eqRes.length + '. Probabilidade prevista de passar em média ' + pc(pm) + ', passaram ' + pc(pr) +
      '. Pontuação prevista menos real: ' + d(eqRes.reduce((s, x) => s + x.media - x.real, 0) / eqRes.length) + '.');
    log('Nota: são as equipas propostas, mesmo que não as tenhas submetido.');
  }
  resumo.equipas = eqRes;
  resumo.texto = out;
  fs.writeFileSync(path.join(PASTA_REG, 'resumo.json'), JSON.stringify(resumo, null, 1));
  console.log('');
  console.log('Resumo guardado em registo/resumo.json.');
}

principal().catch((e) => { console.error('ERRO: ' + (e && e.stack || e)); process.exit(1); });
