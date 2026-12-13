// Modelo de pontuacao de um titular, copia fiel do otimizador (otimizador-arcade.js, funcao titular e ancoragem da media),
// com os parametros expostos para o teste. Com PARAM_V51 da exatamente o modelo da versao 5.1.
// Diferenca unica: aqui o gerador aleatorio tem semente, para que todas as avaliacoes usem os mesmos cenarios.
'use strict';

const PRIOR = {
  Goalkeeper: { g90: 0, a90: 0.01, wgc: -5 },
  Defender: { g90: 0.05, a90: 0.06, wgc: -3 },
  Midfielder: { g90: 0.12, a90: 0.12, wgc: -2 },
  Forward: { g90: 0.30, a90: 0.12, wgc: -1 },
};
const GOLOS_LIGA = 1.35;

// Parametros da versao 5.1 (os do otimizador). wProj, inclin, kSot, kBcm, kBcc, priorMin e piso
// estao fixos no otimizador com estes valores; aqui ficam abertos para afinar.
const PARAM_V51 = {
  soma: { Goalkeeper: 5, Defender: 6.5, Midfielder: 8, Forward: 6.5 },
  escDisp: 1.2, pesoReal: 0.35, kPasse: 0.12, golosComuns: 0.7,
  somaEur: 0, somaCasa: 0, somaFora: 0, kForma: 0, nForma: 3,
  wProj: 1, inclin: 0, kSot: 0.30, kBcm: 0.35, kBcc: 0.20, priorMin: 450, piso: 0.5, sdAA0: 14, nAA0: 5,
};

// Parametros da versao 5.2 (afinados e confirmados na validacao em 11/12/2026).
const PARAM_V52 = Object.assign({}, PARAM_V51, {
  soma: { Goalkeeper: -2, Defender: 1, Midfielder: 2, Forward: 2 }, inclin: -0.2, escDisp: 1.0, golosComuns: 0.85,
});

// Parametros da versao 5.3: desconto por posicao nas previsoes altas (guarda-redes -0,6), confirmado no teste de equipas.
const PARAM_V53 = Object.assign({}, PARAM_V52, {
  inclin: { Goalkeeper: -0.6, Defender: -0.2, Midfielder: -0.2, Forward: -0.2 },
});

// Parametros da versao 5.8: efeito dos golos sofridos reforcado por posicao (ligacao entre jogadores do mesmo jogo).
const PARAM_V58 = Object.assign({}, PARAM_V53, { kWgc: { Goalkeeper: 1.6, Defender: 2, Midfielder: 2, Forward: 1 } });

let semente = 1;
function semear(s) { semente = s; }
function rnd() { semente |= 0; semente = semente + 0x6D2B79F5 | 0; let t = Math.imul(semente ^ semente >>> 15, 1 | semente); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
function normal() { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function poisson(l) { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > L && k < 12); return k - 1; }
function binom(n, p) { let k = 0; for (let i = 0; i < n; i++) if (rnd() < p) k++; return k; }
function media(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0; }
function desvio(a) { if (a.length < 2) return 0; const m = media(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function encolhe(m, n, m0, n0) { return (m * n + m0 * n0) / (n + n0); }
function clip(x) { return x < 0 ? 0 : (x > 100 ? 100 : x); }
function escada(k) { if (k <= -3) return 0; if (k === -2) return 5; if (k === -1) return 15; if (k === 0) return 35; return Math.min(100, 60 + 10 * (k - 1)); }
function lambdaSofridos(odd) { if (!odd || odd <= 1) return 1.35; const p = Math.min(0.85, Math.max(0.03, 0.95 / odd)); return -Math.log(p); }

// Prepara o que nao depende dos parametros afinados (acelera a afinacao).
// alvo: { pos, proj, ehCasa, csEq, csAdv, ant: [historico anterior, mais recente primeiro] }
function preparar(alvo) {
  const h = alvo.ant;
  const jogou = h.filter((x) => x.min > 0);
  const titJ = jogou.filter((x) => x.tit);
  const M = jogou.reduce((s, x) => s + x.min, 0);
  const soma = (c) => jogou.reduce((s, x) => s + (x[c] || 0), 0);
  const P = PRIOR[alvo.pos];
  const pesos = h.map((x) => x.wgc).filter((w) => typeof w === 'number' && w < 0);
  const aaT = titJ.map((x) => x.pts - (typeof x.dec === 'number' ? x.dec : 35));
  const l10 = jogou.length ? media(jogou.map((x) => x.pts)) : 40;
  return {
    P, M, jogou: jogou.length,
    sg: soma('g'), sa: soma('a'), ssot: soma('sot'), sbcm: soma('bcm'), skp: soma('kp'), sbcc: soma('bcc'),
    pNeg: encolhe(jogou.length ? soma('neg') / jogou.length : 0.03, jogou.length, 0.03, 5),
    wgc: pesos.length ? pesos[0] : P.wgc,
    fmT: titJ.length ? Math.min(1, media(titJ.map((x) => x.min)) / 90) : 0.9,
    aaT, dAA: desvio(aaT), mAA: media(aaT), l10,
    mTit: titJ.length ? media(titJ.map((x) => x.pts)) : l10,
    // forma: quanto o jogador pontuou acima da previsao do Sorare nas titularidades anteriores
    nF: titJ.filter((x) => x.proj > 0).length,
    sF: titJ.filter((x) => x.proj > 0).reduce((s, x) => s + x.pts - x.proj, 0),
    // golos esperados: a equipa do jogador marca contra a odd de baliza a zeros do adversario
    lFor: lambdaSofridos(alvo.csAdv), lAg: lambdaSofridos(alvo.csEq),
    gr: alvo.pos === 'Goalkeeper',
  };
}

// Devolve as pontuacoes simuladas de um titular (ordenadas se ordenar=true).
// golos (opcional): { m: Int8Array, s: Int8Array } golos partilhados com colegas do mesmo jogo.
function preverTitular(alvo, pr, th, sims, golos, ordenar) {
  const P = pr.P;
  let g90 = P.g90, a90 = P.a90;
  if (pr.M > 0) {
    const gObs = pr.sg * 90 / pr.M, gProxy = (th.kSot * pr.ssot + th.kBcm * pr.sbcm) * 90 / pr.M;
    const aObs = pr.sa * 90 / pr.M, aProxy = (th.kPasse * pr.skp + th.kBcc * pr.sbcc) * 90 / pr.M;
    g90 = encolhe(th.pesoReal * gObs + (1 - th.pesoReal) * gProxy, pr.M, P.g90, th.priorMin);
    a90 = encolhe(th.pesoReal * aObs + (1 - th.pesoReal) * aProxy, pr.M, P.a90, th.priorMin);
  }
  const sG = Math.min(0.6, g90 / GOLOS_LIGA), sA = Math.min(0.5, a90 / GOLOS_LIGA);
  const n = pr.aaT.length;
  const base = pr.l10 - 38;
  const muAA = n >= 3 ? pr.mAA : encolhe(n ? pr.mAA : base, n, base, 2);
  const sdAA = th.escDisp * Math.sqrt((n * Math.pow(pr.dAA || th.sdAA0, 2) + th.nAA0 * th.sdAA0 * th.sdAA0) / (n + th.nAA0));
  const { lFor, lAg, wgc, fmT, pNeg, gr } = pr;
  // dominio do jogo (opcional): fator comum ao jogo, com sinal + para a casa e - para os visitantes;
  // th.dom[pos] e o peso desse fator na parte geral; a variancia individual baixa na mesma medida
  const dom = th.dom ? (th.dom[alvo.pos] || 0) : 0;
  // kWgc (opcional): multiplica o efeito dos golos sofridos na parte geral (numero ou por posicao)
  const kW = th.kWgc === undefined ? 1 : (typeof th.kWgc === 'object' ? (th.kWgc[alvo.pos] === undefined ? 1 : th.kWgc[alvo.pos]) : th.kWgc);
  const sdInd0 = Math.sqrt(Math.max(sdAA * sdAA - kW * kW * wgc * wgc * lAg, th.piso * sdAA * sdAA));
  const sdInd = Math.sqrt(Math.max(sdInd0 * sdInd0 - dom * dom, 0.25 * sdAA * sdAA));
  const nG = golos ? golos.m.length : 0;
  const zz = golos && golos.z ? golos.z : null;
  function um(aj, k) {
    let marcou, sofreu;
    if (golos && rnd() <= th.golosComuns) { marcou = golos.m[k % nG]; sofreu = golos.s[k % nG]; }
    else { marcou = poisson(lFor); sofreu = poisson(lAg); }
    const g = binom(marcou, sG * fmT);
    const a = binom(marcou - g, sA * fmT);
    const cs = (gr && sofreu === 0 && fmT >= 0.66) ? 1 : 0;
    const kk = g + a + cs - (rnd() < pNeg ? 1 : 0);
    const zd = dom ? (zz ? zz[k % nG] : normal()) : 0;
    const aa = muAA + aj + kW * wgc * (sofreu - lAg) + dom * zd + sdInd * normal();
    return clip(escada(kk) + (kk > 0 ? Math.max(aa, 0) : aa));
  }
  let piloto = 0;
  const NP = 300;
  for (let i = 0; i < NP; i++) piloto += um(0, i);
  piloto /= NP;
  // media do titular: previsao do Sorare (opcionalmente misturada com a media do historico) + correcao por posicao
  const proj = alvo.proj;
  const base2 = th.wProj * proj + (1 - th.wProj) * pr.mTit;
  const inc = typeof th.inclin === 'object' ? th.inclin[alvo.pos] : th.inclin;
  const extra = (alvo.europa ? th.somaEur : 0) + (alvo.ehCasa ? th.somaCasa : th.somaFora) + th.kForma * pr.sF / (pr.nF + th.nForma);
  // kDif (opcional, por posicao): pontos por golo de diferenca esperada entre a equipa e o adversario (favoritos pontuam acima da previsao)
  const kDif = th.kDif ? (th.kDif[alvo.pos] || 0) * (pr.lFor - pr.lAg) : 0;
  const alvoMedia = base2 + th.soma[alvo.pos] + inc * (proj - 50) + extra + kDif;
  const aj = alvoMedia - piloto;
  const arr = new Float64Array(sims);
  for (let k = 0; k < sims; k++) arr[k] = um(aj, k);
  if (ordenar !== false) arr.sort();
  return arr;
}

module.exports = { PRIOR, PARAM_V51, PARAM_V52, PARAM_V53, PARAM_V58, semear, rnd, normal, poisson, media, desvio, clip, lambdaSofridos, preparar, preverTitular };
