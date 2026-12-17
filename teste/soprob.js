// Verifica as funcoes do modo de teste do SoProb, tiradas do codigo fonte. Uso: node teste/soprob.js
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'otimizador-arcade.js'), 'utf8');
const ini = src.indexOf('  var MEM_SOPROB'), f = src.indexOf('  var r1 = function', ini);
assert(ini > 0 && f > ini);
const M = new Function(src.slice(ini, f) + '; return { validarSoprob, indiceSoprob, previsaoSoprob, cenariosSoprob };')();
const t = Date.now(), H = 3600000;
const ok = { s: 'joao-silva', dj: t + 5 * H, ps: 60, st: 80, q: 78, p7: 33, p8: 15, ds: 40 };
const val = (j, quando) => M.validarSoprob(JSON.stringify({ saoSoprob: 1, t: quando || t, j }), t);
assert.strictEqual(val([ok]).dados.j.length, 1);
assert(M.validarSoprob('qualquer coisa', t).erro);
assert(val([ok], t - 25 * H).erro, 'dados velhos');
assert(val([]).erro);
assert(val([{ ...ok, s: '<img>' }, { ...ok, ps: 'x' }, { ...ok, ps: 400 }]).erro, 'linhas invalidas');
const ix = M.indiceSoprob(val([ok]).dados);
assert(M.previsaoSoprob(ix, 'joao-silva', t + 5 * H));
assert.strictEqual(M.previsaoSoprob(ix, 'joao-silva', t + 30 * H), null, 'outro jogo');
assert.strictEqual(M.previsaoSoprob(ix, 'constructor', t), null);
// cenarios: 70 % titular, media e percentil 80 pedidos, resto intacto
const N = 20000, base = new Float32Array(N), tit = new Uint8Array(N);
for (let k = 0; k < N; k++) {
  tit[k] = k % 10 < 7 ? 1 : 0;
  const z = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  base[k] = tit[k] ? Math.min(100, Math.max(0, 48 + 17 * z)) : (k % 10 === 7 ? 38 : 0);
}
[[60, 78], [42, 55], [57, 74], [68, 85]].forEach(([ps, q]) => {
  const r = M.cenariosSoprob(base, tit, { ps, q }), v = Array.from(r).filter((x, k) => tit[k]).sort((a, b) => a - b);
  const m = v.reduce((a, b) => a + b, 0) / v.length, q80 = v[Math.floor(0.8 * v.length)];
  assert(Math.abs(m - ps) < 0.5, 'media ' + m); assert(Math.abs(q80 - q) < 1.5, 'q80 ' + q80 + ' pedido ' + q);
  assert(v[0] >= 0 && v[v.length - 1] <= 100);
  for (let k = 0; k < N; k++) if (!tit[k]) assert.strictEqual(r[k], base[k]);
});
console.log('SoProb: todas as verificações passaram.');
