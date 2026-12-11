// Testa tres ajustes a media do titular, a partir da versao 5.3:
//   somaEur: pontos a somar em jogos das tacas europeias (competicoes uefa-...);
//   somaCasa / somaFora: pontos a somar em casa / fora;
//   kForma: peso da forma recente (media de pontos acima da previsao do Sorare nas titularidades anteriores, encolhida).
// Afina no treino, confirma na validacao (jogadores e equipas) e mostra o efeito de cada ajuste sozinho.
// Uso: node teste/extras.js
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./avaliar');
const M = require('./modelo');
const E = require('./equipas');

const d = (x, c) => x.toFixed(c === undefined ? 3 : c).replace('.', ',');
const linhas = [];
const log = (t) => { console.log(t); linhas.push(t); };
const res = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'dados', 'resultado-teste.json'), 'utf8'));
const { jogos, porJogador } = A.carregar();
const alvos = A.construirAlvos(jogos, porJogador);
const treino = alvos.slice(0, res.treino), valid = alvos.slice(res.treino);
const corte = valid[0].t;

// diagnostico simples: real menos media prevista da 5.3, por grupo
function vies(l, th) { const r = A.avaliar(l, th); return d(-r.vies, 1) + ' (n ' + l.length + ')'; }
const v53 = M.PARAM_V53;
log('Real menos previsto pela 5.3 (positivo: o modelo prevê a menos):');
log('  Taças europeias: ' + vies(alvos.filter((a) => a.europa), v53) + '. Ligas: ' + vies(alvos.filter((a) => !a.europa), v53) + '.');
log('  Casa: ' + vies(alvos.filter((a) => a.ehCasa), v53) + '. Fora: ' + vies(alvos.filter((a) => !a.ehCasa), v53) + '.');
const forma = (a) => a.pr.sF / (a.pr.nF + 3);
log('  Forma recente acima de +5: ' + vies(alvos.filter((a) => forma(a) > 5), v53) + '. Abaixo de -5: ' + vies(alvos.filter((a) => forma(a) < -5), v53) + '.');

function equipas(th, nome) {
  const eqs = E.montarEquipas(alvos, E.medias(alvos, th));
  const r = E.testar(eqs.filter((e) => e.t >= corte), th, nome, () => {});
  return r;
}
function linha(nome, th) {
  const rv = A.avaliar(valid, th), re = equipas(th, nome);
  log(nome + ': CRPS dos jogadores na validação ' + d(rv.crps) + '; Brier das equipas na validação ' + d(re.brier, 4) + ', previsto menos real ' + d(re.vies, 1) + '.');
  return { crps: rv.crps, brierEq: re.brier };
}

log('');
log('Afinação no treino, a partir da 5.3:');
const GRELHA = {
  somaEur: [-2, 0, 1, 2, 3, 4, 5, 6],
  somaCasa: [-2, -1, 0, 1, 2],
  somaFora: [-2, -1, 0, 1, 2],
  kForma: [0, 0.1, 0.2, 0.3, 0.4, 0.5],
  nForma: [3, 6, 10],
};
const thX = A.afinar(treino, v53, GRELHA, log);
log('');
const base = linha('Versão 5.3', v53);
const tudo = linha('5.3 com todos os ajustes afinados', thX);
const sozinhos = {};
for (const k of ['somaEur', 'somaCasa', 'somaFora', 'kForma']) {
  if (thX[k] === v53[k]) continue;
  const t = A.definir(v53, k, thX[k]);
  if (k === 'kForma') t.nForma = thX.nForma;
  sozinhos[k] = linha('5.3 só com ' + k + ' = ' + thX[k], t);
}
fs.writeFileSync(path.join(__dirname, '..', 'dados', 'resultado-extras.json'), JSON.stringify({ parametros: thX, base, tudo, sozinhos, texto: linhas }, null, 1));
log('Resultado guardado em dados/resultado-extras.json.');
