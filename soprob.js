// Marcador SoProb: corre na pagina Set Players do SoProb, com a sessao do utilizador, e copia as previsoes para a area
// de transferencia, para colar no painel do otimizador (modo de teste da versao 5.32).
// So le as tabelas que a pagina mostra, passando as paginas com os botoes dela. Nao faz pedidos nem envia nada.
// construir.js transforma este ficheiro em bookmarklet-soprob.txt e poe-no na pagina de instalacao (__SOPROB__).
(async function () {
  'use strict';
  var antigo = document.getElementById('sao-soprob');
  if (antigo) antigo.remove();
  var cx = document.createElement('div');
  cx.id = 'sao-soprob';
  cx.setAttribute('role', 'dialog');
  cx.setAttribute('aria-label', 'Dados do SoProb para o otimizador');
  cx.style.cssText = 'position:fixed;top:12px;right:12px;width:min(440px,94vw);z-index:2147483647;background:#000;color:#f7f4ec;border:2px solid #f2c94c;border-radius:16px;padding:20px;font:17px/1.5 -apple-system,sans-serif';
  var tit = document.createElement('h2');
  tit.textContent = 'Dados do SoProb para o otimizador';
  tit.tabIndex = -1;
  tit.style.cssText = 'font:700 19px/1.3 -apple-system,sans-serif;margin:0 0 10px;color:#f2c94c';
  var msg = document.createElement('p');
  msg.setAttribute('role', 'status');
  msg.style.cssText = 'margin:0 0 12px;color:#f7f4ec';
  cx.appendChild(tit); cx.appendChild(msg);
  function botao(texto, aoCarregar) {
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = texto; b.onclick = aoCarregar;
    b.style.cssText = 'font:700 16px/1.2 -apple-system,sans-serif;background:#f2c94c;color:#000;border:0;border-radius:10px;padding:13px 16px;min-height:44px;margin:0 10px 10px 0;cursor:pointer';
    cx.appendChild(b);
    return b;
  }
  document.body.appendChild(cx);
  tit.focus();
  function fim(texto) { msg.textContent = texto; botao('Fechar', function () { cx.remove(); }); }

  if (!/(^|\.)soprob\.com$/.test(location.hostname) || !/\/setplayers\/?$/.test(location.pathname)) {
    fim('Este marcador só funciona na página Set Players do SoProb. No menu Set, abre Set Players e volta a abrir o marcador.');
    return;
  }
  msg.textContent = 'A ler as tabelas. Demora alguns segundos.';

  function numero(t) {
    var m = String(t || '').replace(/\s+/g, ' ').trim().match(/^-?\d+(?:[.,]\d+)?/);
    return m ? parseFloat(m[0].replace(',', '.')) : null;
  }
  function limpo(t) { return String(t || '').replace(/\s+/g, ' ').trim().toUpperCase(); }
  // sem o bonus da carta (RAW), porque o otimizador ja soma o bonus
  var COLUNAS = { st: 'START %', ps: 'PS / AA RAW', q: 'PS Q80 RAW', p7: 'P70%', p8: 'P80%', ds: 'DS %' };
  function colunasDe(tabela) {
    var cab = Array.from(tabela.querySelectorAll('thead th')).map(function (x) { return limpo(x.textContent); });
    var semEsp = cab.map(function (x) { return x.replace(/ /g, ''); }), r = {}, ok = true;
    Object.keys(COLUNAS).forEach(function (k) { r[k] = semEsp.indexOf(COLUNAS[k].replace(/ /g, '')); if (r[k] < 0) ok = false; });
    return ok ? r : null;
  }
  // rodape de paginas da tabela: "Pagina 1 / 3" e um ou dois botoes (anterior, seguinte)
  function paginador(tabela) {
    var p = tabela.parentElement;
    while (p && p !== document.body && p.querySelectorAll('table').length === 1) {
      var bs = Array.from(p.querySelectorAll('button')).filter(function (b) {
        return !b.closest('table') && /\d+\s*\/\s*\d+/.test(b.parentElement.textContent) && b.parentElement.textContent.length < 60;
      });
      if (bs.length) {
        var m = bs[0].parentElement.textContent.match(/(\d+)\s*\/\s*(\d+)/);
        return { pag: +m[1], total: +m[2], primeiro: bs[0], ultimo: bs[bs.length - 1] };
      }
      p = p.parentElement;
    }
    return null;
  }
  async function irPara(tabela, pagina) {
    for (var volta = 0; volta < 60; volta++) {
      var pg = paginador(tabela);
      if (!pg) return pagina === 1;
      if (pg.pag === pagina) return true;
      var antes = pg.pag;
      (pg.pag < pagina ? pg.ultimo : pg.primeiro).click();
      for (var esp = 0; esp < 40; esp++) {
        await new Promise(function (r) { setTimeout(r, 50); });
        var novo = paginador(tabela);
        if (novo && novo.pag !== antes) break;
      }
      if (esp === 40) return false;
    }
    return false;
  }
  function lerLinhas(tabela, col, destino) {
    Array.from(tabela.querySelectorAll('tbody tr')).forEach(function (tr) {
      var a = tr.querySelector('a[href*="/players/"]');
      if (!a) return;
      var cel = tr.children;
      // data e hora no fuso deste computador, o mesmo em que a pagina as escreve: 19.12.26 20:00
      var d = limpo(cel[0].innerText).match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})\D+(\d{1,2}):(\d{2})/);
      var ps = numero(cel[col.ps].innerText), st = numero(cel[col.st].innerText);
      if (!d || ps === null) return;
      var ano = +d[3] < 100 ? 2000 + +d[3] : +d[3];
      var j = { s: a.pathname.replace(/\/$/, '').split('/').pop(), dj: new Date(ano, d[2] - 1, +d[1], +d[4], +d[5]).getTime(), ps: ps, st: st };
      ['q', 'p7', 'p8', 'ds'].forEach(function (k) { j[k] = numero(cel[col[k]].innerText); });
      destino[j.s + '|' + j.dj] = j;
    });
  }
  var dados = {}, falhas = 0, lidas = 0;
  var tabelas = Array.from(document.querySelectorAll('table'));
  for (var i = 0; i < tabelas.length; i++) {
    var col = colunasDe(tabelas[i]);
    if (!col) continue;
    lidas++;
    if (!await irPara(tabelas[i], 1)) { falhas++; continue; }
    var pg0 = paginador(tabelas[i]), total = pg0 ? pg0.total : 1;
    for (var n = 1; n <= total; n++) {
      if (!await irPara(tabelas[i], n)) { falhas++; break; }
      lerLinhas(tabelas[i], col, dados);
      msg.textContent = 'A ler a tabela ' + lidas + ', página ' + n + ' de ' + total + '.';
    }
    await irPara(tabelas[i], 1);
  }
  var lista = Object.keys(dados).map(function (k) { return dados[k]; });
  if (!lidas || !lista.length) {
    fim('Não encontrei as tabelas de jogadores. Espera que a página acabe de carregar e confirma que as colunas Start, PS Raw, PS Q80 Raw, P70, P80 e DS estão visíveis.');
    return;
  }
  var texto = JSON.stringify({ saoSoprob: 1, t: Date.now(), j: lista });
  var resumo = lista.length + ' previsões lidas em ' + lidas + ' tabelas.' +
    (lidas < 4 ? ' Aviso: esperava 4 tabelas, uma por posição.' : '') +
    (falhas ? ' Aviso: ' + falhas + ' tabelas ficaram incompletas.' : '');
  window.__saoSoprob = texto;
  // a copia precisa de um toque: alguns browsers recusam copiar sem um clique recente
  var bc = botao('Copiar dados do SoProb', function () {
    function feito() { msg.textContent = 'Copiado. Agora abre o otimizador no Sorare e, na secção SoProb em teste, carrega em Colar dados do SoProb.'; }
    function alternativa() {
      var ta = document.createElement('textarea');
      ta.value = texto; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px';
      document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      if (ok) feito(); else msg.textContent = 'Não consegui copiar. Tenta outra vez.';
      bc.focus();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(feito, alternativa);
    else alternativa();
  });
  fim(resumo + ' Carrega em Copiar dados do SoProb.');
  bc.focus();
})();
