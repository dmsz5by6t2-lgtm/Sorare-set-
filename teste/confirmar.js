// Confirma, nos jogos de validacao (os mais recentes, fora da afinacao), o efeito de cada mudanca afinada:
// parte dos parametros afinados e volta a por cada um no valor da 5.1, um de cada vez.
// Uso: node teste/confirmar.js   (depois de node teste/avaliar.js)
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./avaliar');
const M = require('./modelo');
const res = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'dados', 'resultado-teste.json'), 'utf8'));
const thA = res.afinado.parametros, v51 = M.PARAM_V51;
const { jogos, porJogador } = A.carregar();
const alvos = A.construirAlvos(jogos, porJogador);
const valid = alvos.slice(res.treino);
const alto = valid.filter((a) => a.proj >= 50);
const d = (x) => x.toFixed(3).replace('.', ',');
const base = A.avaliar(valid, thA).crps, baseAlto = A.avaliar(alto, thA).crps;
console.log('Afinado na validação: CRPS ' + d(base) + '; com previsão de 50 ou mais: ' + d(baseAlto) + '.');
const grupos = { 'correção por posição': ['soma'], inclin: ['inclin'], escDisp: ['escDisp'], pesoReal: ['pesoReal'], kPasse: ['kPasse'] };
for (const g of Object.keys(grupos)) {
  const t = JSON.parse(JSON.stringify(thA));
  grupos[g].forEach((k) => { t[k] = JSON.parse(JSON.stringify(v51[k])); });
  const r = A.avaliar(valid, t).crps, ra = A.avaliar(alto, t).crps;
  console.log('Sem a mudança em ' + g + ': CRPS ' + d(r) + ' (piora ' + d(r - base) + '); previsão 50 ou mais: ' + d(ra) + ' (piora ' + d(ra - baseAlto) + ').');
}
