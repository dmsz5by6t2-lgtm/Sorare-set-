// Marcador que se atualiza sozinho: vai buscar ao GitHub a ultima versao do otimizador (compacto.js do ramo main) e corre-a.
// construir.js transforma este ficheiro em bookmarklet-auto.txt e poe-no na pagina de instalacao (__CARREGADOR__).
// So descarrega codigo publico do repositorio; nao envia nada.
(function () {
  var REPO = 'dmsz5by6t2-lgtm/Sorare-set-';
  function falhou(motivo) {
    alert('O marcador que se atualiza sozinho não conseguiu abrir o otimizador: ' + motivo + '. Usa o marcador normal, que está na página do otimizador.');
  }
  // alternativa: o mesmo ficheiro servido como script pelo jsDelivr (pode ter ate 12 horas de atraso)
  function alternativa(motivo) {
    var s = document.createElement('script');
    s.charset = 'utf-8';
    s.src = 'https://cdn.jsdelivr.net/gh/' + REPO + '@main/compacto.js';
    s.onerror = function () { falhou(motivo); };
    document.head.appendChild(s);
  }
  fetch('https://raw.githubusercontent.com/' + REPO + '/main/compacto.js?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('resposta ' + r.status); return r.text(); })
    .then(function (codigo) {
      if (codigo.indexOf('Otimizador Arcade') < 0) { falhou('o código recebido não é o do otimizador'); return; }
      try { (0, eval)(codigo); } catch (e) { alternativa('o Sorare não deixou correr o código descarregado'); }
    }, function () { alternativa('não consegui descarregar o código do GitHub'); });
})();
