// Constroi o marcador e a pagina de instalacao a partir do codigo fonte.
// Uso: node construir.js
// Le otimizador-arcade.js e modelo-pagina.html; escreve compacto.js, bookmarklet.txt e index.html.
const fs = require('fs');

let src = fs.readFileSync('otimizador-arcade.js', 'utf8');
src = src.replace(/\/\*[\s\S]*?\*\//g, '');
const linhas = [];
for (let l of src.split('\n')) {
  let t = l.trim().replace(/([;{},)])\s*\/\/[^'"]*$/, '$1').trim();
  if (!t || t.startsWith('//')) continue;
  linhas.push(t);
}
const compacto = linhas.join('\n');
fs.writeFileSync('compacto.js', compacto);

const marcador = 'javascript:' + encodeURIComponent(compacto);
fs.writeFileSync('bookmarklet.txt', marcador);

// marcador que se atualiza sozinho (carregador.js)
function compactar(texto) {
  texto = texto.replace(/\/\*[\s\S]*?\*\//g, '');
  const ls = [];
  for (let l of texto.split('\n')) {
    let t = l.trim().replace(/([;{},)])\s*\/\/[^'"]*$/, '$1').trim();
    if (!t || t.startsWith('//')) continue;
    ls.push(t);
  }
  return ls.join('\n');
}
const carregador = 'javascript:' + encodeURIComponent(compactar(fs.readFileSync('carregador.js', 'utf8')));
fs.writeFileSync('bookmarklet-auto.txt', carregador);
const escAuto = carregador.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const esc = marcador.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
let pagina = fs.readFileSync('modelo-pagina.html', 'utf8');
const n = pagina.split('__BOOKMARKLET__').length - 1;
pagina = pagina.split('__BOOKMARKLET__').join(esc);
const nAuto = pagina.split('__CARREGADOR__').length - 1;
pagina = pagina.split('__CARREGADOR__').join(escAuto);
fs.writeFileSync('index.html', pagina);

const ok = decodeURIComponent(marcador.slice('javascript:'.length)) === compacto;
console.log('Marcador que se atualiza sozinho: ' + nAuto + ' na pagina, ' + carregador.length + ' caracteres.');
console.log('Marcadores na pagina: ' + n + '. Descodificacao igual: ' + ok + '. Tamanho: ' + compacto.length + ' caracteres.');
