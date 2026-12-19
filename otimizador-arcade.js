/* Otimizador Arcade Sorare - v5.33
   Corre dentro da pagina do Sorare, no compositor de equipa de um nivel do Arcade.
   - Cartas elegiveis, bonus, previsoes e titularidade: lidos pela propria pagina (sempre atualizados, incluindo cartas novas de packs).
   - Historico detalhado dos ultimos 10 jogos (pontos, parte decisiva, minutos, titular, golos, assistencias,
     remates a baliza, grandes oportunidades, passes para remate, erros) e odds de cada jogo: dados publicos do Sorare.
   - Golos esperados de cada equipa: derivados das odds de baliza a zeros (modelo de Poisson).
   - Pontuacao = parte decisiva (escada do Sorare: 35 de base, 60 com 1 acao positiva, +10 por cada outra, 15/5/0 com negativas)
     + parte geral. Golos e assistencias de cada jogador saem dos golos simulados da equipa e do peso dele no ataque.
     Baliza a zeros sobe o nivel decisivo so ao guarda-redes (60 minutos ou mais). Golos sofridos descontam na parte geral
     o valor que o Sorare aplica a cada jogador.
   - A media de cada jogador fica ancorada na previsao do Sorare; o modelo decide a forma da distribuicao e a correlacao.
   - Escolhe a equipa com maior probabilidade de passar o alvo, e um plano de 4 vidas sem repetir cartas.
   - Avisa quando a melhor equipa esta abaixo do limiar de submissao adaptativo do nivel
     (base 30/15/6/2% nos alvos 360/400/440/480, multiplicada por vidas restantes e folga de prazo;
     teste de campanha de 16/12/2026) e esconde o plantel abaixo do limiar.
   - Conselho de decidir tarde realista: o prazo e o primeiro jogo da equipa; esperar pela
     politica sequencial vale cerca de +1/+2/0 pontos percentuais a 360/400/440 (teste de 16/12/2026).
   - Vidas, prazo/janelas, equipas submetidas e regras oficiais lidos da API na query do compositor
     (fragmentos ThresholdPickerTask/CareerStep), sempre com recuo automatico para a query original se falhar.
   - Pre-visualizacao oficial da equipa recomendada (previewSo5Lineup), so acima do limiar: valida a
     equipa e mostra bonus/multiplicador oficiais; falha ou demora nao bloqueia a recomendacao.
   - Estrutura da campanha (group.campaigns/parentTask), probabilidade oficial de completar
     (postSnapshotCompletionProbability, enum) e recomendacao do Sorare (topRecommendations) para
     calibracao, e suspensoes ativas do banco excluidas da pre-selecao (v5.29, autorizacao de Fabio
     para adicionar mais-valias explicando o porque); locked so e contado, semantica ambigua.
   - Registo da equipa submetida (chave sao-submissoes): marca de um toque antes de construir,
     confirmacao automatica pelo desaparecimento das cartas do pool e fusao com as equipas
     submetidas lidas da API, desfecho calculado pelo analisador.
   - Identidade visual «noite dourada» (v5.30, pedido de Fabio): fundo sempre preto, ouro como
     identidade, menta/ambar/vermelho suave para estados sempre com texto, medidor probabilidade
     vs limiar, selo de decisao, chips de titularidade e tempos dos jogos (so visuais, aria-hidden
     quando duplicam texto). Zero mudancas ao modelo, procura, limiares, API ou registo.
   - Quarta opcao, sem filtro de dias: todos os jogos elegiveis, com a percentagem de passar o nivel atual
     e as cartas recomendadas (tambem escondidas abaixo do limiar, como nas outras opcoes). */
(async function () {
  'use strict';
  var SIMS = 20000;
  var HORIZONTES = [
    { horas: 12, nome: 'Jogos nas próximas 12 horas' },
    { horas: 36, nome: 'Jogos até amanhã à noite' },
    { horas: 84, nome: 'Jogos nos próximos 3 dias e meio' },
    { horas: Infinity, nome: 'Sem filtro de dias' }
  ];
  var POS = { Goalkeeper: 'guarda-redes', Defender: 'defesa', Midfielder: 'médio', Forward: 'avançado' };
  var ROT = ['Guarda-redes', 'Defesa', 'Médio', 'Avançado', 'Extra'];
  // Valores iniciais por posicao (golos e assistencias por 90 minutos; pontos por golo sofrido na parte geral),
  // usados quando o jogador tem poucos minutos no historico
  var PRIOR = {
    Goalkeeper: { g90: 0, a90: 0.01, wgc: -5 },
    Defender: { g90: 0.05, a90: 0.06, wgc: -3 },
    Midfielder: { g90: 0.12, a90: 0.12, wgc: -2 },
    Forward: { g90: 0.30, a90: 0.12, wgc: -1 }
  };
  var GOLOS_LIGA = 1.35; // golos medios de uma equipa por jogo
  // valores afinados no teste em Node (teste/avaliar.js) com 10614 titularidades das 5 grandes ligas e taças europeias,
  // de setembro a dezembro de 2026, confirmados nos jogos mais recentes (validação). Versão 5.2.
  // Média do titular = previsão do Sorare + soma[posição] + inclin * (previsão - 50)
  // Versão 5.3: desconto maior nas previsões altas dos guarda-redes (teste de equipas, teste/equipas.js).
  var AFINADO = { soma: { Goalkeeper: -1, Defender: 1, Midfielder: 3, Forward: 3 } /* +1 face a 5.11 (noite 12/12/2026), exceto defesas: 2 para 1 em 16/12/2026, ganho no replay historico (11667 titularidades) e no registo de previsoes */, inclin: { Goalkeeper: -0.6, Defender: -0.2, Midfielder: -0.2, Forward: -0.2 }, escDisp: 1.0, pesoReal: 0.35, kPasse: 0.12, golosComuns: 0.85,
    kWgc: { Goalkeeper: 1.6, Defender: 2, Midfielder: 2, Forward: 1 } };
  function escada(k) {
    if (k <= -3) return 0;
    if (k === -2) return 5;
    if (k === -1) return 15;
    if (k === 0) return 35;
    return Math.min(100, 60 + 10 * (k - 1));
  }

  // ---------- painel acessivel: identidade «noite dourada» (v5.30, pedido de Fabio) ----------
  // Fundo sempre preto (#000). Acentos: ouro #f2c94c (identidade), menta #63e6a4 (submeter),
  // ambar #ffb454 (esperar/avisos), vermelho suave #ff9d94 (alertas), violeta #c4b5fd (detalhes).
  // Estado nunca so por cor: selos e avisos trazem sempre texto; elementos so visuais vao aria-hidden.
  var CSS = [
    '#sao-painel{position:fixed;top:12px;right:12px;bottom:12px;z-index:2147483647;width:min(860px,96vw);overflow:auto;',
    'background:#000;color:#f7f4ec;',
    'font:15px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Arial,sans-serif;border:1px solid #33302a;border-radius:22px;',
    'box-shadow:0 30px 90px rgba(0,0,0,.85),0 0 0 1px rgba(242,201,76,.12),inset 0 1px 0 rgba(255,255,255,.05);padding:0 24px 30px;box-sizing:border-box;-webkit-font-smoothing:antialiased}',
    '#sao-painel *{box-sizing:border-box}',
    '#sao-painel ::selection{background:#f2c94c;color:#000}',
    '#sao-painel .sao-topo{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 -24px;',
    'padding:14px 24px;background:rgba(0,0,0,.94);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border-bottom:1px solid #26241f;z-index:3}',
    '#sao-painel .sao-marca{font:700 18px/1.2 "Avenir Next",-apple-system,sans-serif;letter-spacing:.01em;display:flex;align-items:center;gap:9px;color:#fff}',
    '#sao-painel .sao-marca::before{content:"";width:11px;height:11px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#ffe9a8,#f2c94c 60%,#b8860b);box-shadow:0 0 12px rgba(242,201,76,.75)}',
    '#sao-painel .sao-marca span{color:#000;background:linear-gradient(135deg,#ffe9a8,#f2c94c 55%,#d9a441);padding:4px 10px;border-radius:999px;font-size:13px;font-weight:800}',
    '#sao-painel button{font:600 15px/1.2 -apple-system,sans-serif;color:#f7f4ec;background:#171712;border:1px solid #4a463c;',
    'border-radius:13px;padding:11px 17px;min-height:44px;cursor:pointer;transition:background .15s ease,border-color .15s ease}',
    '#sao-painel button:hover{background:#221f18;border-color:#f2c94c}',
    '#sao-painel button:active{transform:translateY(1px)}',
    '#sao-painel button:disabled{opacity:.55;cursor:default;transform:none}',
    '#sao-painel button.sao-primario{background:linear-gradient(135deg,#ffe9a8,#f2c94c 60%,#e0aa3e);color:#000;border-color:#f2c94c;font-weight:800}',
    '#sao-painel button.sao-primario:hover{background:linear-gradient(135deg,#fff3c4,#ffd968 60%,#f2c94c)}',
    '#sao-painel button:focus-visible,#sao-painel summary:focus-visible,#sao-painel select:focus-visible{outline:3px solid #f2c94c;outline-offset:3px}',
    '#sao-painel .sao-politica{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px 18px;align-items:end;margin-top:8px}',
    '#sao-painel .sao-politica label{display:flex;flex-direction:column;gap:5px;font-weight:600;color:#e8e2d4;font-size:13px;letter-spacing:.02em}',
    '#sao-painel select{font:600 15px/1 -apple-system,sans-serif;color:#fff;background:#171712;border:1px solid #4a463c;border-radius:12px;padding:11px 12px;min-height:44px}',
    '#sao-painel .sao-acoes{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px;margin-top:10px}',
    '#sao-painel .sao-acoes-col{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}',
    '#sao-painel .sao-status{grid-column:1/-1;color:#ffd98a;font-weight:600;max-width:none;min-height:1.2em}',
    '#sao-painel .sao-pergunta{border:1px solid #8a6420;background:#141007;border-radius:16px;padding:16px 18px;margin-top:18px}',
    '#sao-painel .sao-pergunta p{color:#ffe3ae;font-weight:600;max-width:none}',
    '#sao-painel h2:focus{outline:none}',
    '#sao-painel h2{display:flex;align-items:center;gap:10px;font:800 13px/1.3 -apple-system,sans-serif;letter-spacing:.11em;text-transform:uppercase;margin:34px 0 12px;color:#f2c94c;padding-top:20px;border-top:1px solid #26241f}',
    '#sao-painel h2::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgba(242,201,76,.45),transparent)}',
    '#sao-painel h3{font:600 15px/1.45 -apple-system,sans-serif;margin:14px 0 6px;color:#fff}',
    '#sao-painel p{margin:0 0 10px;color:#ddd6c6;max-width:68ch}',
    '#sao-painel p.sao-nota{background:#141007;border:1px solid #8a6420;border-left:5px solid #ffb454;border-radius:13px;padding:11px 15px;color:#ffe3ae;max-width:none}',
    '#sao-painel .sao-estado{padding:56px 0;font-size:17px;color:#e8e2d4}',
    '#sao-painel .sao-resumo{position:relative;display:grid;grid-template-columns:auto 1fr;gap:10px 26px;align-items:center;margin-top:20px;overflow:hidden;',
    'padding:24px 24px 22px;border-radius:20px;background:radial-gradient(120% 160% at 0% 0%,rgba(242,201,76,.14),transparent 55%),#0a0a08;border:1px solid #4a3d1c;box-shadow:inset 0 1px 0 rgba(255,255,255,.05)}',
    '#sao-painel .sao-grande{font:800 62px/1 "Avenir Next",-apple-system,sans-serif;color:#f2c94c;font-variant-numeric:tabular-nums;letter-spacing:-.03em;text-shadow:0 0 26px rgba(242,201,76,.35)}',
    '#sao-painel .sao-grande small{font-size:30px;margin-left:2px;font-weight:700;color:#ffe9a8}',
    '#sao-painel .sao-selo{display:inline-flex;align-items:center;gap:7px;font:800 12px/1 -apple-system,sans-serif;letter-spacing:.09em;text-transform:uppercase;border-radius:999px;padding:7px 12px;margin-bottom:9px;border:1px solid}',
    '#sao-painel .sao-selo::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}',
    '#sao-painel .sao-selo.submeter{color:#63e6a4;border-color:#2f7d57;background:rgba(99,230,164,.10)}',
    '#sao-painel .sao-selo.esperar{color:#ffb454;border-color:#8a6420;background:rgba(255,180,84,.10)}',
    '#sao-painel .sao-medidor{grid-column:1/-1;margin-top:6px}',
    '#sao-painel .sao-barra{position:relative;height:12px;border-radius:999px;background:#1c1a15;border:1px solid #33302a}',
    '#sao-painel .sao-barra i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#b8860b,#f2c94c 70%,#ffe9a8);box-shadow:0 0 14px rgba(242,201,76,.45)}',
    '#sao-painel .sao-barra.acima i{background:linear-gradient(90deg,#1f9d63,#63e6a4 75%,#c8ffe2);box-shadow:0 0 14px rgba(99,230,164,.45)}',
    '#sao-painel .sao-barra.abaixo i{background:linear-gradient(90deg,#b8641b,#ffb454 75%,#ffe3ae);box-shadow:0 0 14px rgba(255,180,84,.40)}',
    '#sao-painel .sao-marca-limiar{position:absolute;top:-4px;bottom:-4px;width:3px;border-radius:2px;background:#fff;box-shadow:0 0 0 1px #000,0 0 10px rgba(255,255,255,.65)}',
    '#sao-painel .sao-medidor-legenda{display:flex;justify-content:space-between;gap:12px;margin-top:6px;font-size:12px;color:#c9c2ae;font-variant-numeric:tabular-nums}',
    '#sao-painel .sao-resumo h2{margin:0 0 5px;font:800 21px/1.25 "Avenir Next",-apple-system,sans-serif;letter-spacing:0;text-transform:none;color:#fff;padding:0;border:0}',
    '#sao-painel .sao-resumo h2::after{display:none}',
    '#sao-painel .sao-meta{color:#ddd6c6}',
    '#sao-painel .sao-rodape{color:#c9c2ae;font-size:13px;margin-top:10px}',
    '#sao-painel .sao-resumo p{margin:0}',
    '#sao-painel .sao-conselho{grid-column:1/-1;margin-top:2px;padding-top:11px;border-top:1px solid #2c281c;color:#f7f4ec;font-weight:600;max-width:none}',
    '#sao-painel .sao-limiar{grid-column:1/-1;margin-top:6px;border-radius:13px;padding:12px 15px;font-weight:700;max-width:none}',
    '#sao-painel .sao-limiar.abaixo{background:#1a0d0b;border:1px solid #a34a42;border-left:5px solid #ff9d94;color:#ffe3df}',
    '#sao-painel .sao-limiar.acima{background:#07150d;border:1px solid #2f7d57;border-left:5px solid #63e6a4;color:#dcffec}',
    '#sao-painel p.sao-par{color:#e8e2d4;font-weight:500;margin:0 0 8px}',
    '#sao-painel .sao-linha{display:inline-block;color:#000;background:linear-gradient(135deg,#ffe9a8,#f2c94c);font-weight:800;border-radius:999px;padding:6px 14px;font-size:14px;margin-bottom:14px;font-variant-numeric:tabular-nums}',
    '#sao-painel .sao-tempos{display:flex;flex-wrap:wrap;gap:7px;list-style:none;padding:0;margin:0 0 12px}',
    '#sao-painel .sao-tempos li{font:600 12px/1 -apple-system,sans-serif;color:#e8e2d4;background:#12110d;border:1px solid #33302a;border-radius:999px;padding:7px 11px;font-variant-numeric:tabular-nums}',
    '#sao-painel .sao-tempos li::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:#c4b5fd;margin-right:7px;vertical-align:1px}',
    '#sao-painel ul.sao-cartas{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(142px,1fr));gap:10px}',
    '#sao-painel li.sao-carta{position:relative;display:flex;flex-direction:column;background:#0d0d0b;border:1px solid #33302a;border-top:3px solid #4a463c;border-radius:16px;padding:11px;font-size:13px;line-height:1.45;color:#ddd6c6;min-width:0;overflow-wrap:anywhere}',
    '#sao-painel li.sao-carta.pos-gr{border-top-color:#63e6a4}',
    '#sao-painel li.sao-carta.pos-def{border-top-color:#7dd3fc}',
    '#sao-painel li.sao-carta.pos-med{border-top-color:#c4b5fd}',
    '#sao-painel li.sao-carta.pos-av{border-top-color:#ffb454}',
    '#sao-painel li.sao-carta.cap{border-color:#f2c94c;box-shadow:0 0 0 1px #f2c94c,0 14px 34px rgba(242,201,76,.18)}',
    '#sao-painel .sao-foto{position:relative;margin-bottom:9px}',
    '#sao-painel li.sao-carta img{display:block;width:100%;height:132px;object-fit:contain;border-radius:11px;background:#000}',
    '#sao-painel .sao-etq{position:absolute;top:5px;font:800 11px/1 -apple-system,sans-serif;letter-spacing:.05em;padding:6px 8px;border-radius:999px}',
    '#sao-painel .sao-etq.cap{left:5px;background:#000;color:#f2c94c;border:1px solid #f2c94c}',
    '#sao-painel li.sao-carta strong{display:block;color:#fff;font-size:15px;line-height:1.25}',
    '#sao-painel li.sao-carta .papel{display:block;color:#f2c94c;font-weight:700;margin:2px 0 4px}',
    '#sao-painel li.sao-carta span{display:block}',
    '#sao-painel .sao-jogo{color:#c9c2ae;margin-bottom:8px}',
    '#sao-painel .sao-chip{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;font:700 12px/1 -apple-system,sans-serif;border-radius:999px;padding:6px 10px;margin-bottom:9px;border:1px solid}',
    '#sao-painel .sao-chip::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}',
    '#sao-painel .sao-chip.alta{color:#63e6a4;border-color:#2f7d57;background:rgba(99,230,164,.09)}',
    '#sao-painel .sao-chip.media{color:#ffb454;border-color:#8a6420;background:rgba(255,180,84,.09)}',
    '#sao-painel .sao-chip.baixa{color:#ff9d94;border-color:#a34a42;background:rgba(255,157,148,.09)}',
    '#sao-painel .sao-previsto{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;margin:2px 0 8px;padding:9px 0 2px;border-top:1px solid #2c281c}',
    '#sao-painel .sao-num{font:800 38px/1 "Avenir Next",-apple-system,sans-serif;color:#f2c94c;font-variant-numeric:tabular-nums;letter-spacing:-.02em}',
    '#sao-painel .sao-extra{font:800 12px/1 -apple-system,sans-serif;color:#000;background:linear-gradient(135deg,#ffe9a8,#f2c94c);border-radius:12px;padding:6px 9px;white-space:normal;display:inline-block;max-width:100%;line-height:1.25;overflow-wrap:anywhere}',
    '#sao-painel .sao-extra.sem{background:transparent;color:#c9c2ae;border:1px solid #4a463c;font-weight:600}',
    '#sao-painel .sao-rotulo{display:block;font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:#c9c2ae;margin:-4px 0 9px}',
    '#sao-painel .sao-aviso{color:#ffe3ae;background:#141007;border:1px solid #8a6420;border-radius:10px;padding:7px 9px;font-size:12px;margin:0 0 9px}',
    '#sao-painel dl{margin:auto 0 0;display:grid;gap:0}',
    '#sao-painel dl div{display:grid;grid-template-columns:1fr auto;align-items:baseline;gap:6px;border-top:1px solid #2c281c;padding:5px 0}',
    '#sao-painel dl div.longo{grid-template-columns:1fr}',
    '#sao-painel dl div.longo dd{text-align:left;font-weight:500;font-size:12px}',
    '#sao-painel dt{color:#c9c2ae}',
    '#sao-painel dd{margin:0;color:#fff;font-weight:700;font-variant-numeric:tabular-nums;text-align:right}',
    '#sao-painel details{margin-top:28px;border-top:1px solid #26241f;padding-top:8px}',
    '#sao-painel summary{cursor:pointer;font-weight:700;color:#e8e2d4;min-height:44px;display:flex;align-items:center}',
    '@media (prefers-reduced-motion:reduce){#sao-painel *{transition:none!important;animation:none!important}#sao-painel button:active{transform:none}}',
    '@media (forced-colors:active){#sao-painel li.sao-carta,#sao-painel .sao-resumo,#sao-painel p.sao-nota,#sao-painel .sao-limiar,#sao-painel .sao-chip,#sao-painel .sao-selo{border:1px solid CanvasText}#sao-painel .sao-medidor{display:none}}',
    '@media (max-width:560px){#sao-painel{left:6px;right:6px;top:6px;bottom:6px;width:auto;padding:0 14px 22px;border-radius:18px}#sao-painel .sao-topo{margin:0 -14px;padding:12px 14px}#sao-painel .sao-resumo{grid-template-columns:1fr;padding:20px 18px}#sao-painel .sao-grande{font-size:50px}#sao-painel ul.sao-cartas{grid-template-columns:repeat(2,minmax(0,1fr))}}'
  ].join('');
  var VERSAO = '5.33';
  // titular no jogo seguinte a partir dos 10 jogos anteriores da equipa (regressao logistica afinada em 17171 casos, versao 5.10):
  // titular em quantos, titular em que proporcao dos jogos em que foi convocado, convocado em quantos,
  // titular e convocado nos 3 ultimos, convocado no ultimo. Nao ser convocado (lesao, castigo) pesa menos do que ficar no banco.
  var TIT_COEF = { c0: -4.92, k: -0.37, kc: 3.21, c: 0.19, k3: 1.04, c3: 0.72, l1: 2.10 };
  function titHist(h) { // h: do mais recente para o mais antigo
    var n = h.length, k = 0, c = 0, kc = 0, k3 = 0, c3 = 0;
    h.forEach(function (x, i) {
      if (x.tit) k++;
      if (x.cv) { c++; if (x.tit) kc++; }
      if (i < 3) { if (x.tit) k3++; if (x.cv) c3++; }
    });
    var n3 = Math.min(3, n);
    var z = TIT_COEF.c0 + TIT_COEF.k * k / n + TIT_COEF.kc * (c ? kc / c : 0) + TIT_COEF.c * c / n +
      TIT_COEF.k3 * k3 / n3 + TIT_COEF.c3 * c3 / n3 + TIT_COEF.l1 * (h[0].cv ? 1 : 0);
    return 1 / (1 + Math.exp(-z));
  }
  // peso da probabilidade do Sorare face ao historico, afinado com o registo de previsoes
  var PESO_SORARE = 0.75; // 0,5 para 0,75 em 16/12/2026: registo de previsoes (360 casos) mostrou a titularidade subestimada; Brier 0,122 a 50%, 0,114 a 75%, 0,111 a 100%
  // regra do par do mesmo clube (versao 5.15): desligada na 5.16, porque o teste (teste/par.js) mostrou que nao ajuda a passar
  var PAR_OBRIGATORIO = false;
  // sem adversarios (versao 5.33, pedido do utilizador): a equipa nao junta cartas de equipas que se defrontam no mesmo jogo.
  // O teste de 13/12 (teste/regras.js) deu esta regra como neutra; so se aceitam adversarios se nao houver outra equipa possivel.
  var SEM_ADVERSARIOS = true;
  // limiares de submissao adaptativos (16/12/2026, teste de campanha com 20000 campanhas):
  // base por alvo (440/480 baixam de 8/3% para 6/2%) x multiplicador de vidas restantes x multiplicador
  // de folga (folga = janelas ate ao fim - vidas restantes). Muitas vidas: submeter mais cedo;
  // ultima vida: proteger e esperar; prazo a apertar: baixar; folga <= 0: ultima oportunidade, limiar 0.
  var LIMIARES_BASE = { 360: 0.30, 400: 0.15, 440: 0.06, 480: 0.02 };
  var MULT_VIDAS = { 4: 0.6, 3: 0.85, 2: 1.15, 1: 1.5 };
  var NIVEIS = { 360: 3, 400: 4, 440: 5, 480: 6 };
  var politicaAtual = { vidas: 4, janelas: 10 }; // substituida apos ler o alvo (sao-politica/submissoes)
  var contextoCorrida = { alvo: null, taskHash: null, tCorrida: null };
  var marcasCorrida = {}; // assinatura+alvo -> id, para a marca ser idempotente na mesma corrida
  function multFolga(folga) { return folga >= 5 ? 1.25 : folga >= 3 ? 1 : folga === 2 ? 0.75 : folga === 1 ? 0.5 : 0; }
  function limiarAdaptativo(alvoLim, vidas, janelas) {
    if (!Object.prototype.hasOwnProperty.call(LIMIARES_BASE, alvoLim)) return null;
    var base = LIMIARES_BASE[alvoLim];
    var folga = janelas - vidas;
    if (folga <= 0) return { lim: 0, base: base, folga: folga, mult: 0 };
    var mult = (MULT_VIDAS[vidas] || 1) * multFolga(folga);
    return { lim: base * mult, base: base, folga: folga, mult: mult };
  }
  function limiarInfoDe(alvoLim) { return limiarAdaptativo(alvoLim, politicaAtual.vidas, politicaAtual.janelas); }
  function limiarDe(alvoLim) { var i = limiarInfoDe(alvoLim); return i ? i.lim : null; }
  function pctLimiar(x) { return (Math.round(x * 1000) / 10).toFixed(1).replace('.', ',').replace(',0', '') + ' %'; }
  function textoLimiar(alvoLim, pLim) {
    var info = limiarInfoDe(alvoLim);
    if (!info) return null;
    var nivel = NIVEIS[alvoLim];
    var detalhe = 'nível ' + nivel + '; base ' + pctLimiar(info.base) + ' × vidas/folga';
    if (info.lim === 0) return { acima: true, texto: 'Última oportunidade: limiar de 0 % (' + detalhe + '). Submete a melhor equipa.' };
    if (pLim >= info.lim) return { acima: true, texto: 'Acima do limiar de ' + pctLimiar(info.lim) + ' (' + detalhe + '). Podes submeter.' };
    return { acima: false, texto: 'Não submeter ainda: ' + pctLimiar(pLim) + ' está abaixo do limiar de ' + pctLimiar(info.lim) + ' (' + detalhe + '). Plantel escondido; espera por onzes confirmados ou uma jornada melhor.' };
  }
  function mostrarPlantel(alvoLim, pLim) { var lim = limiarDe(alvoLim); return lim === null || pLim >= lim; }

  // ---------- registo da equipa submetida (sao-submissoes) ----------
  // Marca de um toque antes de construir; confirmacao depois pelo desaparecimento das cartas do pool
  // (includeUsed: false). So slugs de cartas/jogadores, bonus e hash da tarefa: nunca o taskId cru.
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }
  function purgarSubmissoes(lista, agoraMs) {
    var limAnulada = agoraMs - 30 * 24 * 3600000, limResto = agoraMs - 365 * 24 * 3600000;
    return (lista || []).filter(function (sub) {
      return sub && (sub.estado === 'anulada' ? sub.tMarca >= limAnulada : sub.tMarca >= limResto);
    });
  }
  function lerSubmissoes() {
    try {
      var lista = JSON.parse(localStorage.getItem('sao-submissoes') || '[]');
      return purgarSubmissoes(Array.isArray(lista) ? lista : [], Date.now());
    } catch (e) { return []; }
  }
  function gravarSubmissoes(lista) { // lanca em caso de falha: quem chama anuncia, nunca silencio
    localStorage.setItem('sao-submissoes', JSON.stringify(purgarSubmissoes(lista, Date.now())));
  }
  function assinaturaSub(cartas) {
    if (!cartas || !cartas.length) return 'outra';
    var cap = cartas.filter(function (c) { return c.cap; })[0];
    return cartas.map(function (c) { return c.carta; }).sort().join(',') + '|' + (cap ? cap.carta : '');
  }
  function horaCurta(t) {
    return new Date(t).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
  }
  function dataHora(t) {
    return new Date(t).toLocaleString('pt-PT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
  }
  // [teste-puro-inicio] prazo/janelas e fusao de equipas submetidas da API (v5.27)
  // janela de campanha = 3,5 dias; sem prazo futuro valido devolve null e nada muda
  function janelasDePrazo(expiresAtMs, agoraMs) {
    if (!expiresAtMs || !isFinite(expiresAtMs) || expiresAtMs <= agoraMs) return null;
    var diasRestantes = (expiresAtMs - agoraMs) / 86400000;
    return Math.max(1, Math.min(14, Math.ceil(diasRestantes / 3.5)));
  }
  function cartasDeLineupApi(lineup) {
    return (lineup.taskAppearances || []).map(function (a) {
      var jogador = a.anyPlayer || {}, carta = a.anyCard || {}, jogo = a.game || {};
      var dj = jogo.date ? Date.parse(jogo.date) : NaN;
      return { carta: carta.slug || jogador.slug || null, slug: jogador.slug || null,
        nome: jogador.displayName || null, pos: a.position || null,
        jogo: jogo.id ? String(jogo.id).replace('Game:', '') : null,
        dj: isFinite(dj) ? dj : null, bonus: typeof a.bonus === 'number' ? a.bonus : null,
        cap: !!a.captain, pontos: typeof a.score === 'number' ? a.score : null };
    });
  }
  // Funde taskLineups da API na lista sao-submissoes. ctx: {alvo, nivel, taskHash, agora, versao}.
  // Drafts ignorados; CANCELLED so marca anulada se casar com registo existente; identidade por
  // hash do id da lineup (apiHash, nunca o id cru); casa com marca manual pela assinatura de cartas.
  function fundirLineupsApi(lista, lineups, ctx) {
    var resumo = { total: 0, prontas: 0, falhadas: 0, passadas: 0, expiradas: 0, freeCancelAte: null };
    var alterou = false;
    (lineups || []).forEach(function (lineup) {
      if (!lineup || lineup.draft || !lineup.id) return;
      var estadoApi = lineup.aasmState || null;
      if (estadoApi !== 'CANCELLED') {
        resumo.total++;
        if (estadoApi === 'READY') resumo.prontas++;
        else if (estadoApi === 'FAILED') resumo.falhadas++;
        else if (estadoApi === 'SUCCESSFUL') resumo.passadas++;
        else if (estadoApi === 'EXPIRED') resumo.expiradas++;
        var fc = lineup.freeCancelEndsAt ? Date.parse(lineup.freeCancelEndsAt) : NaN;
        if (isFinite(fc) && fc > ctx.agora && (!resumo.freeCancelAte || fc > resumo.freeCancelAte)) resumo.freeCancelAte = fc;
      }
      var apiHash = fnv1a(String(lineup.id));
      var cartas = cartasDeLineupApi(lineup);
      var assinatura = assinaturaSub(cartas);
      var existente = null, manual = null;
      lista.forEach(function (sub) {
        if (sub.apiHash === apiHash) existente = sub;
        else if (!manual && sub.estado !== 'anulada' && sub.tipo !== 'api' && sub.cartas && sub.cartas.length &&
            assinaturaSub(sub.cartas) === assinatura &&
            (!ctx.taskHash || !sub.taskHash || sub.taskHash === ctx.taskHash)) manual = sub;
      });
      var alvoReg = existente || manual;
      var freeCancelMs = lineup.freeCancelEndsAt ? Date.parse(lineup.freeCancelEndsAt) : NaN;
      var camposApi = {
        apiHash: apiHash, pontosApi: typeof lineup.score === 'number' ? lineup.score : null,
        estadoApi: estadoApi, freeCancelEndsAt: isFinite(freeCancelMs) ? freeCancelMs : null,
        deletable: !!lineup.deletable, forfeitable: !!lineup.forfeitable, hasLiveGames: !!lineup.hasLiveGames
      };
      if (alvoReg) {
        Object.keys(camposApi).forEach(function (k) {
          if (alvoReg[k] !== camposApi[k]) { alvoReg[k] = camposApi[k]; alterou = true; }
        });
        var novoEstado = estadoApi === 'CANCELLED' ? 'anulada' : 'confirmada-api';
        if (alvoReg.estado !== novoEstado) { alvoReg.estado = novoEstado; alvoReg.tEstado = ctx.agora; alterou = true; }
        return;
      }
      if (estadoApi === 'CANCELLED') return; // cancelada sem registo nosso: nao cria entrada
      var anteriores = lista.filter(function (sub) {
        return sub.estado !== 'anulada' && (ctx.taskHash ? sub.taskHash === ctx.taskHash : sub.alvo === ctx.alvo);
      }).length;
      var entrada = {
        id: 'api-' + apiHash,
        tMarca: ctx.agora, tDescoberta: ctx.agora, marcaFonte: 'api', tCorrida: null,
        alvo: ctx.alvo, nivel: ctx.nivel || null,
        limiar: null, limiarBase: null, vidas: null, janelas: null,
        p: null, pAlvos: null, media: null, dp: null, quantis: null,
        tipo: 'api', horizonte: null,
        vidaInferida: 1 + anteriores, vidaFonte: 'api',
        taskHash: ctx.taskHash, abaixoLimiar: null,
        estado: 'confirmada-api', v: ctx.versao, cartas: cartas
      };
      Object.keys(camposApi).forEach(function (k) { entrada[k] = camposApi[k]; });
      lista.push(entrada);
      alterou = true;
    });
    return { alterou: alterou, resumo: resumo };
  }

  // Regras oficiais e pre-visualizacao da equipa (v5.28). Funcoes puras para poderem ser
  // exercitadas fora da pagina; o pedido em si nunca bloqueia a recomendacao.
  function formatarPercentagemFracao(x) {
    if (typeof x !== 'number' || !isFinite(x)) return null;
    // engineConfiguration.captain e uma fracao (0,5 = +50%); se vier ja em percentagem, nao multiplicar outra vez
    var percentagem = Math.abs(x) > 2 ? x : x * 100;
    return (Math.round(percentagem * 10) / 10).toFixed(1).replace('.', ',').replace(',0', '') + ' %';
  }
  function normalizarRegrasApi(task) {
    if (!task || (!task.engineConfiguration && !Array.isArray(task.displayedTypedRules))) return null;
    var engine = task.engineConfiguration || {};
    var titulos = [], vistos = {};
    (task.displayedTypedRules || []).forEach(function (regra) {
      ((regra && regra.descriptions) || []).forEach(function (descricao) {
        var candidatos = [descricao && descricao.title];
        ((descricao && descricao.items) || []).forEach(function (item) { candidatos.push(item && item.title); });
        candidatos.forEach(function (titulo) {
          if (typeof titulo !== 'string') return;
          titulo = titulo.trim();
          var chave = titulo.toLocaleLowerCase('pt-PT');
          if (titulo && !vistos[chave]) { vistos[chave] = 1; titulos.push(titulo); }
        });
      });
    });
    return {
      captain: typeof engine.captain === 'number' && isFinite(engine.captain) ? engine.captain : null,
      collection: typeof engine.collection === 'boolean' ? engine.collection : null,
      boost: typeof engine.boost === 'number' && isFinite(engine.boost) ? engine.boost : null,
      xpMultiplier: typeof engine.xpMultiplier === 'number' && isFinite(engine.xpMultiplier) ? engine.xpMultiplier : null,
      titulos: titulos
    };
  }
  function textoRegrasOficiais(regras) {
    if (!regras) return null;
    var partes = [];
    if (regras.captain !== null) partes.push('capitão +' + formatarPercentagemFracao(regras.captain));
    if (regras.collection !== null) partes.push('coleção ' + (regras.collection ? 'sim' : 'não'));
    var aviso = null;
    if (regras.captain !== null && Math.abs(regras.captain - 0.5) > 0.000001) {
      aviso = 'Atenção: o Sorare indica capitão de ' + formatarPercentagemFracao(regras.captain) +
        ' e o modelo assume 50 %.';
    }
    return { linha: partes.length ? 'Regras oficiais: ' + partes.join(', ') + '.' : null, aviso: aviso };
  }
  function interpretarPreviewApi(preview) {
    if (!preview || !Array.isArray(preview.feedbackRules)) return null;
    var invalidas = preview.feedbackRules.filter(function (regra) { return regra && regra.state === 'INVALID'; });
    var bonus = (Array.isArray(preview.bonuses) ? preview.bonuses : []).filter(function (b) {
      return b && typeof b.bonusBasisPoints === 'number' && isFinite(b.bonusBasisPoints) && b.bonusBasisPoints !== 0;
    }).map(function (b) {
      return { key: b.key || null, title: b.title || b.key || 'Bónus',
        percentagem: b.bonusBasisPoints / 100,
        maxPercentagem: typeof b.maxBonusBasisPoints === 'number' ? b.maxBonusBasisPoints / 100 : null,
        description: b.description || null };
    });
    var rewardMultiplier = typeof preview.rewardMultiplier === 'number' && isFinite(preview.rewardMultiplier)
      ? preview.rewardMultiplier : null;
    var valida = invalidas.length === 0;
    var texto;
    if (valida) {
      texto = 'Pré-visualização oficial: equipa válida';
      if (bonus.length) {
        texto += ' · bónus ' + bonus.map(function (b) {
          return b.title + ' +' + formatarPercentagemFracao(b.percentagem / 100);
        }).join(', ');
      }
      if (rewardMultiplier !== null && Math.abs(rewardMultiplier - 1) > 0.000001) {
        texto += ' · multiplicador de recompensa ×' +
          String(Math.round(rewardMultiplier * 100) / 100).replace('.', ',');
      }
      texto += '.';
    } else {
      texto = 'Pré-visualização oficial: equipa inválida — ' + invalidas.map(function (regra) {
        return regra.message || regra.ruleName || 'regra inválida';
      }).join('; ') + '. Não submetas sem corrigir.';
    }
    return { valida: valida, rewardMultiplier: rewardMultiplier, bonus: bonus,
      bonusKeys: bonus.map(function (b) { return b.key; }).filter(Boolean),
      invalidas: invalidas.map(function (regra) {
        return { ruleName: regra.ruleName || null, message: regra.message || null };
      }), texto: texto };
  }
  function construirQueryPreview() {
    function nome(valor) { return { kind: 'Name', value: valor }; }
    function campo(nomeCampo, argumentos, subcampos) {
      var f = { kind: 'Field', name: nome(nomeCampo), arguments: argumentos || [] };
      if (subcampos) f.selectionSet = { kind: 'SelectionSet', selections: subcampos };
      return f;
    }
    function tipoNomeado(valor) { return { kind: 'NamedType', name: nome(valor) }; }
    function variavel(valor) { return { kind: 'Variable', name: nome(valor) }; }
    function argumento(nomeArg, valor) { return { kind: 'Argument', name: nome(nomeArg), value: valor }; }
    function selecoesPreview() {
      return [campo('previewSo5Lineup', [argumento('appearances', variavel('apps'))], [
        campo('rewardMultiplier'),
        campo('feedbackRules', null, [campo('ruleName'), campo('state'), campo('message')]),
        campo('bonuses', null, [
          campo('key'), campo('title'), campo('bonusBasisPoints'),
          campo('maxBonusBasisPoints'), campo('description')
        ])
      ])];
    }
    function fragmento(tipo) {
      return { kind: 'InlineFragment', typeCondition: tipoNomeado(tipo),
        selectionSet: { kind: 'SelectionSet', selections: selecoesPreview() } };
    }
    return {
      kind: 'Document',
      definitions: [{
        kind: 'OperationDefinition', operation: 'query',
        variableDefinitions: [
          { kind: 'VariableDefinition', variable: variavel('taskId'),
            type: { kind: 'NonNullType', type: tipoNomeado('ID') } },
          { kind: 'VariableDefinition', variable: variavel('apps'),
            type: { kind: 'NonNullType', type: { kind: 'ListType', type: { kind: 'NonNullType', type: tipoNomeado('So5AppearanceInput') } } } }
        ],
        selectionSet: { kind: 'SelectionSet', selections: [
          campo('currentUser', null, [
            campo('task', [argumento('id', variavel('taskId'))], [
              fragmento('ThresholdPickerTask'), fragmento('CareerStep')
            ])
          ])
        ] }
      }]
    };
  }
  function appsPreview(res) {
    return res.eq.map(function (c, t) {
      return { cardSlug: c.carta, captain: t === res.cap, index: t };
    });
  }
  async function pedirPreviewOficial(clientPreview, taskId, res, timeoutMs) {
    if (!clientPreview || !taskId || !res || !Array.isArray(res.eq)) return { indisponivel: true };
    var limite = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 8000;
    var temporizador = null;
    try {
      var pedido = clientPreview.query({
        query: construirQueryPreview(), fetchPolicy: 'network-only',
        variables: { taskId: taskId, apps: appsPreview(res) }
      });
      var resposta = await Promise.race([
        pedido,
        new Promise(function (resolve) { temporizador = setTimeout(function () { resolve(null); }, limite); })
      ]);
      if (temporizador) clearTimeout(temporizador);
      var task = resposta && resposta.data && resposta.data.currentUser && resposta.data.currentUser.task;
      var interpretada = interpretarPreviewApi(task && task.previewSo5Lineup);
      return interpretada || { indisponivel: true };
    } catch (e) {
      if (temporizador) clearTimeout(temporizador);
      return { indisponivel: true };
    }
  }
  // Campanha, calibracao oficial e suspensoes (v5.29). Funcoes puras; pedidos com recuo/falha silenciosa.
  function normalizarCampanhaApi(task, alvoAtual) {
    if (!task) return null;
    var campanhas = task.group && Array.isArray(task.group.campaigns) ? task.group.campaigns : [];
    if (!campanhas.length && task.myTask && task.myTask.group && Array.isArray(task.myTask.group.campaigns)) {
      campanhas = task.myTask.group.campaigns;
    }
    var melhor = null;
    campanhas.forEach(function (c) {
      if (!c || !Array.isArray(c.steps)) return;
      var alvos = c.steps.map(function (st) { return st && st.target; })
        .filter(function (t) { return typeof t === 'number' && isFinite(t); });
      if (!alvos.length) return;
      var endMs = c.endDate ? Date.parse(c.endDate) : NaN;
      var cand = { nome: c.name || null, endMs: isFinite(endMs) ? endMs : null, alvos: alvos };
      // preferir a campanha que contem o alvo atual; entre essas, a que acaba mais cedo
      var contem = alvos.indexOf(alvoAtual) >= 0;
      if (!melhor || (contem && !melhor.contem) ||
          (contem === melhor.contem && cand.endMs && (!melhor.endMs || cand.endMs < melhor.endMs))) {
        cand.contem = contem; melhor = cand;
      }
    });
    var pai = task.parentTask || task.myTask || null;
    var nivel = typeof task.level === 'number' ? task.level : null;
    if (!melhor && !pai && nivel === null) return null;
    return { nome: melhor ? melhor.nome : null, endMs: melhor ? melhor.endMs : null,
      alvos: melhor ? melhor.alvos : [], nivel: nivel,
      paiTitulo: pai && pai.title ? pai.title : null,
      paiAlvo: pai && typeof pai.target === 'number' ? pai.target : null };
  }
  function textoCampanhaApi(camp, alvoAtual, formatarData) {
    if (!camp) return null;
    var partes = [];
    if (camp.alvos && camp.alvos.length) {
      var idx = camp.alvos.indexOf(alvoAtual);
      var rotulos = camp.alvos.map(function (t, i) { return t + (i === idx ? ' (atual)' : ''); });
      partes.push('níveis ' + rotulos.join(' → '));
      if (idx >= 0 && idx + 1 < camp.alvos.length) partes.push('próximo alvo ' + camp.alvos[idx + 1]);
    } else if (camp.nivel !== null) {
      partes.push('nível ' + camp.nivel + ', alvo ' + alvoAtual);
    }
    if (camp.endMs && formatarData) partes.push('fim em ' + formatarData(camp.endMs));
    if (!partes.length) return null;
    return 'Campanha' + (camp.nome ? ' ' + camp.nome : '') + ': ' + partes.join('; ') + '.';
  }
  function textoProbabilidadeOficial(valor, pNossa) {
    var mapa = { IMPOSSIBLE: 'impossível', POSSIBLE: 'possível', UNLIKELY: 'improvável' };
    if (!valor || !mapa[valor]) return null;
    var texto = 'Sorare diz que completar este nível é «' + mapa[valor] + '»';
    if (typeof pNossa === 'number' && isFinite(pNossa)) {
      texto += '; a nossa estimativa para a equipa recomendada é ' +
        String(Math.round(pNossa * 1000) / 10).replace('.', ',') + ' %';
    }
    return texto + '.';
  }
  function compararRecomendacaoOficial(recomendacoes, eqNossa) {
    if (!Array.isArray(recomendacoes) || !recomendacoes.length || !Array.isArray(eqNossa)) return null;
    var oficiais = recomendacoes.slice().sort(function (a, b) {
      return ((a && a.ranking) || 99) - ((b && b.ranking) || 99);
    }).slice(0, 5).map(function (r) {
      var jogador = (r && r.anyPlayer) || {};
      return { slug: jogador.slug || r.playerSlug || null, nome: jogador.displayName || r.playerSlug || '?' };
    }).filter(function (r) { return r.slug; });
    if (!oficiais.length) return null;
    var nossos = {};
    eqNossa.forEach(function (c) { nossos[c.slug] = 1; });
    var diferentes = oficiais.filter(function (r) { return !nossos[r.slug]; });
    if (!diferentes.length) return 'A recomendação do Sorare coincide com a nossa equipa.';
    return 'Recomendação do Sorare difere em ' + diferentes.length + ' de ' + oficiais.length +
      ': ' + diferentes.map(function (r) { return r.nome; }).join(', ') + '.';
  }
  function suspensoAtivo(noBanco) {
    return !!(noBanco && Array.isArray(noBanco.activeSuspensions) &&
      noBanco.activeSuspensions.some(function (susp) { return susp && susp.active; }));
  }
  function construirQueryRecomendacoes(campoNome, motor) {
    function nome(valor) { return { kind: 'Name', value: valor }; }
    function campo(n, argumentos, subcampos) {
      var f = { kind: 'Field', name: nome(n), arguments: argumentos || [] };
      if (subcampos) f.selectionSet = { kind: 'SelectionSet', selections: subcampos };
      return f;
    }
    function tipoNomeado(valor) { return { kind: 'NamedType', name: nome(valor) }; }
    function variavel(valor) { return { kind: 'Variable', name: nome(valor) }; }
    function argumentoEnum(n, valor) {
      return { kind: 'Argument', name: nome(n), value: { kind: 'EnumValue', value: valor } };
    }
    function selecoesRec() {
      return [campo(campoNome, [argumentoEnum('recommendationEngine', motor), argumentoEnum('sport', 'FOOTBALL')], [
        campo('ranking'), campo('playerSlug'),
        campo('anyPlayer', null, [campo('slug'), campo('displayName')])
      ])];
    }
    function fragmento(tipo) {
      return { kind: 'InlineFragment', typeCondition: tipoNomeado(tipo),
        selectionSet: { kind: 'SelectionSet', selections: selecoesRec() } };
    }
    return { kind: 'Document', definitions: [{
      kind: 'OperationDefinition', operation: 'query',
      variableDefinitions: [{ kind: 'VariableDefinition', variable: variavel('taskId'),
        type: { kind: 'NonNullType', type: tipoNomeado('ID') } }],
      selectionSet: { kind: 'SelectionSet', selections: [
        campo('currentUser', null, [
          campo('task', [{ kind: 'Argument', name: nome('id'), value: variavel('taskId') }],
            [fragmento('ThresholdPickerTask'), fragmento('CareerStep')])
        ])
      ] }
    }] };
  }
  async function pedirRecomendacaoOficial(clientRec, taskId, eqNossa, timeoutMs) {
    if (!clientRec || !taskId || !Array.isArray(eqNossa)) return null;
    var limite = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 8000;
    var tentativas = [['topRecommendations', 'HOT_STREAK'], ['topRecommendations', 'BEST_F2P'],
      ['highlightedRecommendations', 'HOT_STREAK']];
    for (var i = 0; i < tentativas.length; i++) {
      var temporizador = null;
      try {
        var pedido = clientRec.query({ query: construirQueryRecomendacoes(tentativas[i][0], tentativas[i][1]),
          fetchPolicy: 'network-only', variables: { taskId: taskId } });
        var resposta = await Promise.race([pedido,
          new Promise(function (resolve) { temporizador = setTimeout(function () { resolve(null); }, limite); })]);
        if (temporizador) clearTimeout(temporizador);
        var task = resposta && resposta.data && resposta.data.currentUser && resposta.data.currentUser.task;
        var texto = task && compararRecomendacaoOficial(task[tentativas[i][0]], eqNossa);
        if (texto) return texto;
      } catch (e) {
        if (temporizador) clearTimeout(temporizador);
        // motor/campo recusado: tenta o seguinte; falha total e silenciosa
      }
    }
    return null;
  }
  // [teste-puro-fim]
  // ---------- SoProb em modo de teste (versao 5.32) ----------
  // Previsoes copiadas pelo marcador soprob.js e coladas no painel. Ficam so neste Chrome (chave sao-soprob) e
  // nunca mudam a recomendacao: servem para calcular uma segunda equipa e comparar as duas no registo.
  var MEM_SOPROB = 24 * 3600000;
  function validarSoprob(texto, agoraMs) {
    var o;
    try { o = JSON.parse(texto); } catch (e) { return { erro: 'O texto não é o dos dados do SoProb.' }; }
    if (!o || o.saoSoprob !== 1 || !Array.isArray(o.j) || typeof o.t !== 'number') return { erro: 'O texto não é o dos dados do SoProb.' };
    if (agoraMs - o.t > MEM_SOPROB || o.t > agoraMs + 600000) return { erro: 'Estes dados têm mais de 24 horas. Volta a copiá-los no SoProb.' };
    var entre = function (x) { return typeof x === 'number' && x >= 0 && x <= 100 ? x : null; };
    var lista = o.j.slice(0, 5000).filter(function (x) {
      return x && typeof x.s === 'string' && /^[a-z0-9-]{1,120}$/.test(x.s) && typeof x.dj === 'number' && isFinite(x.dj) && entre(x.ps) !== null && x.ps > 0;
    }).map(function (x) {
      return { s: x.s, dj: x.dj, ps: x.ps, st: entre(x.st), q: entre(x.q), p7: entre(x.p7), p8: entre(x.p8), ds: entre(x.ds) };
    });
    if (!lista.length) return { erro: 'Os dados do SoProb vieram vazios.' };
    return { dados: { saoSoprob: 1, t: o.t, j: lista } };
  }
  function lerSoprob() {
    try { return validarSoprob(localStorage.getItem('sao-soprob') || '', Date.now()).dados || null; } catch (e) { return null; }
  }
  function indiceSoprob(dados) {
    var m = Object.create(null);
    ((dados && dados.j) || []).forEach(function (x) { (m[x.s] = m[x.s] || []).push(x); });
    return m;
  }
  function previsaoSoprob(indice, slug, tJogo) { // mesmo jogador e mesmo jogo (hora igual, com folga de 2 horas)
    return (indice[slug] || []).filter(function (x) { return Math.abs(x.dj - tJogo) <= 2 * 3600000; })[0] || null;
  }
  // Mesmos cenarios, com os pontos de titular levados para a media (PS) e para o percentil 80 (Q80) do SoProb.
  // O PS ja vem sem enviesamento: nao leva a correcao por posicao que se aplica a previsao do Sorare.
  // Titularidade, suplentes e ligacao entre jogadores do mesmo jogo ficam iguais.
  function cenariosSoprob(base, ehTit, sp) {
    var tit = [], n = base.length, k, soma = 0;
    for (k = 0; k < n; k++) if (ehTit[k]) { tit.push(base[k]); soma += base[k]; }
    if (tit.length < 50) return base;
    var m = soma / tit.length, f = 1;
    if (sp.q !== null && sp.q > sp.ps) {
      var ord = Float32Array.from(tit).sort(), q80 = ord[Math.floor(0.8 * (ord.length - 1))];
      if (q80 > m) f = Math.min(1.5, Math.max(0.6, (sp.q - sp.ps) / (q80 - m)));
    }
    // o corte em 0 e 100 desloca a media: corrige-se em poucas voltas
    var centro = sp.ps;
    for (var volta = 0; volta < 4; volta++) {
      var s2 = 0;
      for (k = 0; k < tit.length; k++) s2 += Math.min(100, Math.max(0, centro + f * (tit[k] - m)));
      centro += sp.ps - s2 / tit.length;
    }
    var r = new Float32Array(n);
    for (k = 0; k < n; k++) r[k] = ehTit[k] ? Math.min(100, Math.max(0, centro + f * (base[k] - m))) : base[k];
    return r;
  }

  var r1 = function (x) { return Math.round(x * 1000) / 1000; };
  function quantisDist(arr) {
    var ord = Float32Array.from(arr).sort();
    var q = function (f) {
      var pos = f * (ord.length - 1), i = Math.floor(pos);
      return r1(ord[i] + (ord[Math.min(i + 1, ord.length - 1)] - ord[i]) * (pos - i));
    };
    return { q10: q(0.1), q25: q(0.25), q50: q(0.5), q75: q(0.75), q90: q(0.9) };
  }
  // distribuicao do total de uma equipa (pAlvos/dp/quantis), partilhada pelo registo de previsoes
  // e pelos handlers de marca de submissao
  function distEquipa(e) {
    var tot = new Float32Array(SIMS), n400 = 0, n440 = 0, n480 = 0, soma = 0, soma2 = 0;
    for (var k = 0; k < SIMS; k++) {
      var t = 0;
      for (var i = 0; i < 5; i++) { var c = e.eq[i]; t += c.base[k] * (c.bonus + (i === e.cap ? 0.5 : 0)); }
      tot[k] = t; soma += t; soma2 += t * t;
      if (t >= 400) n400++;
      if (t >= 440) n440++;
      if (t >= 480) n480++;
    }
    var mediaTot = soma / SIMS;
    return { pAlvos: { '400': r1(n400 / SIMS), '440': r1(n440 / SIMS), '480': r1(n480 / SIMS) },
      dp: r1(Math.sqrt(Math.max(0, soma2 / SIMS - mediaTot * mediaTot))), quantis: quantisDist(tot) };
  }
  function cartasRegisto(e) {
    return e.eq.map(function (c, t) {
      return { carta: c.carta, slug: c.slug, pos: c.pos, jogo: String(c.g.id).replace('Game:', ''),
        dj: c.g.data.getTime(), bonus: c.bonus, cap: t === e.cap, proj: c.g.proj,
        start: c.g.start == null ? null : c.g.start,
        pSorare: c.m.pSorare === null ? null : r1(c.m.pSorare),
        pHist: c.m.pHist === null ? null : r1(c.m.pHist), pTit: r1(c.m.pTit),
        mu: r1(c.m.mu), media: r1(c.mb), dp: r1(Math.sqrt(c.vb)) };
    });
  }
  // desc: {tipo, res (equipa escolhida; para 'outra', a recomendacao recusada), horizonteIdx}
  function registarSubmissao(desc) {
    var alvoSub = contextoCorrida.alvo, taskHash = contextoCorrida.taskHash;
    var cartas = desc.tipo === 'outra' ? [] : cartasRegisto(desc.res);
    var chave = assinaturaSub(cartas) + '|' + alvoSub;
    var lista = lerSubmissoes();
    var existente = null;
    lista.forEach(function (sub) {
      if (sub.estado !== 'anulada' && sub.tCorrida === contextoCorrida.tCorrida &&
          assinaturaSub(sub.cartas) + '|' + sub.alvo === chave) existente = sub;
    });
    if (existente) { marcasCorrida[chave] = existente.id; return { sub: existente, jaExistia: true }; }
    var anteriores = lista.filter(function (sub) {
      return sub.estado !== 'anulada' && (taskHash ? sub.taskHash === taskHash : sub.alvo === alvoSub);
    }).length;
    var info = limiarInfoDe(alvoSub);
    var dist = distEquipa(desc.res);
    var horiz = HORIZONTES[desc.horizonteIdx] || HORIZONTES[0];
    var sub = {
      id: 'sub-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      tMarca: Date.now(), tCorrida: contextoCorrida.tCorrida,
      alvo: alvoSub, nivel: NIVEIS[alvoSub] || null,
      limiar: info ? r1(info.lim) : null, limiarBase: info ? info.base : null,
      vidas: politicaAtual.vidas, janelas: politicaAtual.janelas,
      p: r1(desc.res.p), pAlvos: dist.pAlvos, media: r1(desc.res.media), dp: dist.dp, quantis: dist.quantis,
      tipo: desc.tipo,
      horizonte: { idx: desc.horizonteIdx, nome: horiz.nome, horas: horiz.horas === Infinity ? null : horiz.horas },
      vidaInferida: 1 + anteriores, vidaFonte: taskHash ? 'contagem-task' : 'contagem-alvo',
      taskHash: taskHash,
      abaixoLimiar: info ? desc.res.p < info.lim : false,
      estado: 'marcada', v: VERSAO, cartas: cartas
    };
    lista.push(sub);
    gravarSubmissoes(lista);
    marcasCorrida[chave] = sub.id;
    return { sub: sub, jaExistia: false };
  }
  function mudarEstadoSubmissao(id, estado) {
    var lista = lerSubmissoes(), achou = null;
    lista.forEach(function (sub) { if (sub.id === id) { sub.estado = estado; sub.tEstado = Date.now(); achou = sub; } });
    if (achou) gravarSubmissoes(lista);
    return achou;
  }
  // confirmacao automatica: submissoes marcadas deste taskHash, jogos ainda futuros;
  // nenhuma carta no pool -> confirmada-auto; todas presentes -> pergunta; parcial/comecado -> nada
  function avaliarConfirmacoes(lista, poolCartas, taskHash, agoraMs) {
    var confirmadas = [], perguntas = [], alterou = false;
    if (!taskHash) return { confirmadas: confirmadas, perguntas: perguntas, alterou: false };
    lista.forEach(function (sub) {
      if (sub.estado !== 'marcada' || sub.taskHash !== taskHash || !sub.cartas || !sub.cartas.length) return;
      if (sub.cartas.some(function (c) { return c.dj <= agoraMs; })) return;
      var presentes = sub.cartas.filter(function (c) { return poolCartas[c.carta]; }).length;
      if (presentes === 0) {
        sub.estado = 'confirmada-auto'; sub.tEstado = agoraMs; alterou = true; confirmadas.push(sub);
      } else if (presentes === sub.cartas.length) perguntas.push(sub);
    });
    return { confirmadas: confirmadas, perguntas: perguntas, alterou: alterou };
  }
  // politica guardada (sao-politica {vidas, janelas, alvo}: so se aplica ao mesmo alvo);
  // sem politica para este alvo, vidas por omissao = max(1, 4 - submissoes nao anuladas deste
  // taskHash/alvo) e janelas = 10
  function carregarPolitica(alvoPol, taskHash, lista) {
    try {
      var guardada = JSON.parse(localStorage.getItem('sao-politica') || 'null');
      if (guardada && guardada.alvo === alvoPol &&
          guardada.vidas >= 1 && guardada.vidas <= 4 && guardada.janelas >= 1 && guardada.janelas <= 14) {
        return { vidas: guardada.vidas, janelas: guardada.janelas };
      }
    } catch (e) { /* politica ilegivel: usa omissoes */ }
    var contagem = (lista || []).filter(function (sub) {
      return sub.estado !== 'anulada' && (taskHash ? sub.taskHash === taskHash : sub.alvo === alvoPol);
    }).length;
    return { vidas: Math.max(1, 4 - contagem), janelas: 10 };
  }
  function parDoClube(eq) {
    for (var a = 0; a < 5; a++) for (var b = a + 1; b < 5; b++) {
      var x = eq[a], y = eq[b];
      if (x.g.id !== y.g.id || x.g.eq !== y.g.eq) continue;
      var ps = [x.pos, y.pos].sort().join('+');
      if (ps === 'Defender+Goalkeeper' || ps === 'Forward+Midfielder' || ps === 'Forward+Forward') return [x, y];
    }
    return null;
  }
  function painel() {
    // o estilo e sempre recarregado, para nunca ficar o de uma versao anterior
    var st = document.getElementById('sao-estilo');
    if (!st) { st = document.createElement('style'); st.id = 'sao-estilo'; document.head.appendChild(st); }
    if (st.textContent !== CSS) st.textContent = CSS;
    var el = document.getElementById('sao-painel');
    if (el && el.getAttribute('data-versao') === VERSAO) return el;
    if (el) el.remove(); // painel de uma versao anterior ainda aberto: substitui
    el = document.createElement('div');
    el.id = 'sao-painel';
    el.setAttribute('data-versao', VERSAO);
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Otimizador Arcade');
    var topo = document.createElement('div');
    topo.className = 'sao-topo';
    var marca = document.createElement('div');
    marca.className = 'sao-marca';
    marca.appendChild(document.createTextNode('Otimizador '));
    var m2 = document.createElement('span');
    m2.textContent = 'Arcade ' + VERSAO;
    marca.appendChild(m2);
    var fechar = document.createElement('button');
    fechar.type = 'button';
    fechar.textContent = 'Fechar otimizador';
    fechar.onclick = function () { el.remove(); };
    topo.appendChild(marca);
    topo.appendChild(fechar);
    var corpo = document.createElement('div');
    corpo.id = 'sao-corpo';
    el.appendChild(topo);
    el.appendChild(corpo);
    document.body.appendChild(el);
    return el;
  }
  function estado(texto) {
    painel();
    var c = document.getElementById('sao-corpo');
    c.innerHTML = '';
    var p = document.createElement('p');
    p.className = 'sao-estado';
    p.setAttribute('role', 'status');
    p.textContent = texto;
    c.appendChild(p);
  }
  function no(tag, classe, texto) {
    var e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  function cartaTile(c, papel, capitao) {
    var classePos = { Goalkeeper: ' pos-gr', Defender: ' pos-def', Midfielder: ' pos-med', Forward: ' pos-av' }[c.pos] || '';
    var li = no('li', 'sao-carta' + classePos + (capitao ? ' cap' : ''));
    var b = Math.round((c.bonus - 1) * 100);
    var foto = no('div', 'sao-foto');
    foto.setAttribute('aria-hidden', 'true');
    if (c.foto) {
      var img = document.createElement('img');
      img.src = c.foto;
      img.alt = '';
      img.loading = 'lazy';
      foto.appendChild(img);
    }
    if (capitao) foto.appendChild(no('span', 'sao-etq cap', 'Capitão'));
    li.appendChild(foto);
    li.appendChild(no('strong', '', c.nome));
    li.appendChild(no('span', 'papel', papel + (capitao ? ', capitão' : '')));
    li.appendChild(no('span', 'sao-jogo', (c.g.casa ? 'Em casa contra ' : 'Fora contra ') + c.g.vs + ', ' + hora(c.g.data)));
    // chip visual de titularidade (duplica a linha «Titular» da lista: escondido do leitor)
    var chipTit = no('span', 'sao-chip ' + (c.m.pTit >= 0.8 ? 'alta' : c.m.pTit >= 0.5 ? 'media' : 'baixa'),
      'Titular ' + pct(c.m.pTit));
    chipTit.setAttribute('aria-hidden', 'true');
    li.appendChild(chipTit);
    // pontuacao prevista na equipa, em numero grande, com a percentagem extra ao lado:
    // contributo medio ja com risco de nao ser titular, bonus da carta e extra de capitao
    var previsto = Math.round(c.mb * (c.bonus + (capitao ? 0.5 : 0)));
    var blocoNum = no('div', 'sao-previsto');
    blocoNum.appendChild(no('span', 'sao-num', String(previsto)));
    var extra = b ? '+' + b + ' % bónus' : 'sem bónus';
    if (capitao) extra += ' · capitão +50 %';
    blocoNum.appendChild(no('span', 'sao-extra' + (b || capitao ? '' : ' sem'), extra));
    li.appendChild(blocoNum);
    li.appendChild(no('span', 'sao-rotulo', 'pontos previstos na equipa'));
    var dl = no('dl');
    function linha(rotulo, valor, classe) { var d = no('div', classe); d.appendChild(no('dt', '', rotulo)); d.appendChild(no('dd', '', valor)); dl.appendChild(d); }
    linha('Titular', pct(c.m.pTit));
    linha('Se titular', String(Math.round(c.m.mu)));
    if (c.pos === 'Goalkeeper') { if (c.m.temOdds) linha('Baliza a zeros', pct(c.m.pCs)); }
    else linha('Golo ou assist.', pct(c.m.pDec));
    // 70 pontos ou mais se for titular, sem bonus da carta (versao 5.33, ideia do P70 % do SoProb)
    linha('70+ se titular', pct(c.m.p70));
    if (c.m.pSorare !== null && c.m.pHist !== null && c.m.pSorare - c.m.pHist >= 0.3)
      li.appendChild(no('p', 'sao-aviso', 'Titularidade incerta: Sorare ' + pct(c.m.pSorare) + ', histórico ' + pct(c.m.pHist) + '. Usei ' + pct(c.m.pTit) + '.'));
    li.appendChild(dl);
    return li;
  }
  // probabilidade de passar o alvo com cada uma das 5 cartas como capitao
  function opcoesCapitao(eq) {
    return eq.map(function (cc, t) {
      var ok = 0;
      for (var k = 0; k < SIMS; k++) {
        var tot = 0;
        for (var u = 0; u < 5; u++) tot += eq[u].base[k] * (eq[u].bonus + (u === t ? 0.5 : 0));
        if (tot >= alvo) ok++;
      }
      return { t: t, p: ok / SIMS };
    }).sort(function (a, b) { return b.p - a.p; });
  }
  function textoCapitao(eq, cap) {
    var opc = opcoesCapitao(eq);
    var capC = eq[cap], seg = opc.filter(function (o) { return o.t !== cap; })[0];
    var bCap = Math.round((capC.bonus - 1) * 100);
    return 'Capitão: ' + capC.nome + (bCap ? ' (+' + bCap + ' % de bónus)' : '') +
      (seg ? '. Alternativa: ' + eq[seg.t].nome + ' (' + pct(seg.p) + ').' : '.');
  }
  // botao de marca de submissao: um toque, confirmacao em role=status, desfazer no mesmo no
  function criarBotaoMarca(desc, statusEl) {
    var bt = no('button', '', desc.texto);
    bt.type = 'button';
    bt.setAttribute('aria-label', desc.aria);
    var idMarcado = null;
    bt.onclick = function () {
      if (idMarcado) {
        try {
          mudarEstadoSubmissao(idMarcado, 'anulada');
          Object.keys(marcasCorrida).forEach(function (k) { if (marcasCorrida[k] === idMarcado) delete marcasCorrida[k]; });
          idMarcado = null;
          bt.textContent = desc.texto;
          bt.setAttribute('aria-label', desc.aria);
          statusEl.textContent = 'Registo anulado.';
        } catch (e) {
          statusEl.textContent = 'Não consegui anular o registo (sem espaço no Chrome?). Tenta outra vez.';
        }
        return;
      }
      try {
        var r = registarSubmissao(desc);
        idMarcado = r.sub.id;
        bt.textContent = 'Desfazer este registo';
        bt.setAttribute('aria-label', 'Desfazer este registo de submissão');
        statusEl.textContent = r.jaExistia
          ? 'Esta equipa já estava registada às ' + horaCurta(r.sub.tMarca) + '.'
          : 'Registado às ' + horaCurta(r.sub.tMarca) + ': ' + desc.rotuloConfirmacao + '. Se não chegares a submeter, carrega em Desfazer este registo.';
      } catch (e) {
        statusEl.textContent = 'Não consegui registar a submissão (sem espaço no Chrome?). Tenta outra vez.';
      }
    };
    return bt;
  }
  function ariaMarca(prefixo, nomeOpcao, res, alvoAria) {
    var info = limiarInfoDe(alvoAria);
    var texto = prefixo + ': ' + nomeOpcao + ', ' + pctLimiar(res.p) + ' de passar o alvo de ' + alvoAria +
      ', capitão ' + res.eq[res.cap].nome;
    if (info && res.p < info.lim) texto += ', abaixo do limiar de ' + pctLimiar(info.lim);
    return texto + '.';
  }
  function secaoSoprob(v) {
    var sec = no('section');
    sec.appendChild(no('h2', '', 'SoProb em teste'));
    v.textos.forEach(function (t) { sec.appendChild(no('p', '', t)); });
    var est = no('p', 'sao-status', '');
    est.setAttribute('role', 'status');
    var rotulo = no('label', '', 'Cola aqui os dados com Command V');
    var cx = document.createElement('textarea');
    cx.rows = 3; cx.style.cssText = 'display:block;width:100%;margin:6px 0 10px;background:#171712;color:#fff;border:1px solid #4a463c;border-radius:12px;padding:10px';
    rotulo.appendChild(cx);
    rotulo.hidden = true;
    function guardar(texto) {
      var r = validarSoprob(texto, Date.now());
      if (r.erro) { est.textContent = r.erro; return false; }
      try { localStorage.setItem('sao-soprob', JSON.stringify(r.dados)); }
      catch (e) { est.textContent = 'Não consegui guardar (sem espaço no Chrome?).'; return false; }
      est.textContent = r.dados.j.length + ' previsões guardadas. Volta a correr o marcador para as comparar.';
      rotulo.hidden = true; cx.value = '';
      return true;
    }
    function pedirColagem(aviso) { rotulo.hidden = false; est.textContent = aviso; cx.focus(); }
    cx.oninput = function () { if (cx.value.trim()) guardar(cx.value); };
    var bt = no('button', '', 'Colar dados do SoProb');
    bt.type = 'button';
    bt.onclick = function () {
      if (!navigator.clipboard || !navigator.clipboard.readText) { pedirColagem('Cola os dados na caixa de texto com Command V.'); return; }
      navigator.clipboard.readText().then(function (t) {
        if (!guardar(t)) pedirColagem(est.textContent + ' Também os podes colar na caixa de texto.');
      }, function () { pedirColagem('O Chrome não deixou ler a área de transferência. Cola os dados na caixa de texto com Command V.'); });
    };
    sec.appendChild(bt); sec.appendChild(rotulo); sec.appendChild(est);
    return sec;
  }
  function render(blocos) {
    painel();
    var c = document.getElementById('sao-corpo');
    c.innerHTML = '';
    blocos.forEach(function (b) {
      var tipo = b[0], v = b[1];
      if (tipo === 'resumo') {
        var r = no('section', 'sao-resumo');
        r.setAttribute('aria-labelledby', 'sao-tit-resumo');
        var grande = no('div', 'sao-grande');
        grande.setAttribute('aria-hidden', 'true');
        grande.appendChild(document.createTextNode(pctLimiar(v.p).replace(' %', '')));
        grande.appendChild(no('small', '', '%'));
        var txt = no('div');
        var infoSelo = limiarInfoDe(v.alvo);
        if (infoSelo) {
          var selo = no('span', 'sao-selo ' + (v.p >= infoSelo.lim ? 'submeter' : 'esperar'),
            v.p >= infoSelo.lim ? 'Acima do limiar' : 'Abaixo do limiar');
          selo.setAttribute('aria-hidden', 'true'); // o aviso de limiar logo abaixo diz o mesmo em texto
          txt.appendChild(selo);
        }
        var h = no('h2', '', 'Alvo de ' + v.alvo + ' pontos');
        h.id = 'sao-tit-resumo';
        txt.appendChild(h);
        txt.appendChild(no('p', 'sao-meta', pctLimiar(v.p) + ' de passar · média esperada ' + v.media + ' · ' + v.quando + '.'));
        r.appendChild(grande);
        r.appendChild(txt);
        // medidor visual probabilidade vs limiar (escondido do leitor: a meta e o aviso dizem os numeros)
        var medidor = no('div', 'sao-medidor');
        medidor.setAttribute('aria-hidden', 'true');
        var infoMed = limiarInfoDe(v.alvo);
        var barra = no('div', 'sao-barra' + (infoMed ? (v.p >= infoMed.lim ? ' acima' : ' abaixo') : ''));
        var enche = no('i');
        enche.style.width = Math.max(2, Math.min(100, Math.round(v.p * 100))) + '%';
        barra.appendChild(enche);
        if (infoMed && infoMed.lim > 0) {
          var marcaLim = no('span', 'sao-marca-limiar');
          marcaLim.style.left = 'calc(' + Math.min(100, Math.round(infoMed.lim * 100)) + '% - 1px)';
          barra.appendChild(marcaLim);
        }
        medidor.appendChild(barra);
        var legenda = no('div', 'sao-medidor-legenda');
        legenda.appendChild(no('span', '', 'Probabilidade ' + pctLimiar(v.p)));
        if (infoMed) legenda.appendChild(no('span', '', 'Limiar ' + pctLimiar(infoMed.lim)));
        medidor.appendChild(legenda);
        r.appendChild(medidor);
        var avisoLimiar = textoLimiar(v.alvo, v.p);
        if (avisoLimiar) {
          var pLimiar = no('p', 'sao-limiar ' + (avisoLimiar.acima ? 'acima' : 'abaixo'), avisoLimiar.texto);
          pLimiar.setAttribute('role', 'alert');
          r.appendChild(pLimiar);
        }
        if (mostrarPlantel(v.alvo, v.p)) r.appendChild(no('p', 'sao-conselho', textoCapitao(v.eq, v.cap)));
        if (v.conselhoTarde) r.appendChild(no('p', 'sao-conselho', v.conselhoTarde));
        (v.confirmacoes || []).forEach(function (textoConf) { r.appendChild(no('p', 'sao-conselho', textoConf)); });
        if (v.vidasApi) {
          r.appendChild(no('p', 'sao-conselho', 'Vidas lidas do Sorare: ' + v.vidasApi.restantes + ' restantes' +
            (typeof v.vidasApi.pendentes === 'number' && v.vidasApi.pendentes ? ', ' + v.vidasApi.pendentes + ' em jogo' : '') +
            (typeof v.vidasApi.maximo === 'number' ? ' (máximo ' + v.vidasApi.maximo + ')' : '') + '.'));
        }
        if (v.prazoApi && v.prazoApi.expiresAtMs) {
          r.appendChild(no('p', 'sao-conselho', 'Prazo lido do Sorare: expira em ' + dataHora(v.prazoApi.expiresAtMs) +
            ', ' + v.prazoApi.diasElegiveis + ' dias elegíveis; janelas até ao fim: ' +
            (v.janelasApi || politicaAtual.janelas) + '.'));
        }
        var campanhaTexto = textoCampanhaApi(v.campanhaApi, v.alvo, dataHora);
        if (campanhaTexto) r.appendChild(no('p', 'sao-conselho', campanhaTexto));
        var probTexto = textoProbabilidadeOficial(v.probOficialApi, v.p);
        if (probTexto) r.appendChild(no('p', 'sao-conselho', probTexto));
        if (v.recOficialTexto) r.appendChild(no('p', 'sao-conselho', v.recOficialTexto));
        if (v.nSuspensas) r.appendChild(no('p', 'sao-conselho',
          v.nSuspensas + (v.nSuspensas === 1 ? ' carta excluída' : ' cartas excluídas') + ' por suspensão ativa.'));
        if (v.nPresas) r.appendChild(no('p', 'sao-conselho',
          v.nPresas + (v.nPresas === 1 ? ' carta assinalada' : ' cartas assinaladas') +
          ' como presa(s) pela API (semântica por confirmar; não excluídas).'));
        var regrasTexto = textoRegrasOficiais(v.regrasApi);
        if (regrasTexto && regrasTexto.linha) r.appendChild(no('p', 'sao-conselho', regrasTexto.linha));
        if (regrasTexto && regrasTexto.aviso) {
          var avisoCapitao = no('p', 'sao-limiar abaixo', regrasTexto.aviso);
          avisoCapitao.setAttribute('role', 'alert');
          r.appendChild(avisoCapitao);
        }
        if (v.previewApi && v.previewApi.indisponivel) {
          r.appendChild(no('p', 'sao-conselho', 'Pré-visualização oficial indisponível.'));
        } else if (v.previewApi && v.previewApi.texto) {
          if (v.previewApi.valida) r.appendChild(no('p', 'sao-conselho', v.previewApi.texto));
          else {
            var avisoPreview = no('p', 'sao-limiar abaixo', v.previewApi.texto);
            avisoPreview.setAttribute('role', 'alert');
            r.appendChild(avisoPreview);
          }
        }
        if (v.resumoLineups && v.resumoLineups.total > 0) {
          var rl = v.resumoLineups;
          var partes = [];
          if (rl.prontas) partes.push(rl.prontas + ' prontas/em jogo');
          if (rl.falhadas) partes.push(rl.falhadas + ' falhadas');
          if (rl.passadas) partes.push(rl.passadas + ' passadas');
          if (rl.expiradas) partes.push(rl.expiradas + ' expiradas');
          r.appendChild(no('p', 'sao-conselho', 'Equipas submetidas lidas do Sorare: ' + rl.total +
            (partes.length ? ' (' + partes.join(', ') + ')' : '') + '.' +
            (rl.freeCancelAte ? ' Podes cancelar sem perder a vida até ' + dataHora(rl.freeCancelAte) + '.' : '')));
        }
        var statusResumo = no('p', 'sao-status', '');
        statusResumo.setAttribute('role', 'status');
        if (limiarInfoDe(v.alvo)) {
          var divPol = no('div', 'sao-politica');
          var fazerSelect = function (rotulo, valores, atual, aoMudar) {
            var lab = no('label', '', rotulo);
            var sel = document.createElement('select');
            valores.forEach(function (val) {
              var op = document.createElement('option');
              op.value = String(val); op.textContent = String(val);
              if (val === atual) op.selected = true;
              sel.appendChild(op);
            });
            sel.onchange = function () { aoMudar(parseInt(sel.value, 10)); };
            lab.appendChild(sel);
            return lab;
          };
          var guardarPolitica = function () {
            try {
              localStorage.setItem('sao-politica', JSON.stringify(
                { vidas: politicaAtual.vidas, janelas: politicaAtual.janelas, alvo: v.alvo }));
              statusResumo.textContent = 'Guardado. Volta a correr o marcador para aplicar o novo limiar.';
            } catch (e) {
              statusResumo.textContent = 'Não consegui guardar (sem espaço no Chrome?).';
            }
          };
          divPol.appendChild(fazerSelect('Vidas restantes neste nível', [1, 2, 3, 4], politicaAtual.vidas,
            function (val) { politicaAtual.vidas = val; guardarPolitica(); }));
          divPol.appendChild(fazerSelect('Janelas de jogos até ao fim',
            [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], politicaAtual.janelas,
            function (val) { politicaAtual.janelas = val; guardarPolitica(); }));
          r.appendChild(divPol);
        }
        var acoes = no('div', 'sao-acoes');
        var acimaLimiar = mostrarPlantel(v.alvo, v.p);
        var btPrincipal = criarBotaoMarca({
          texto: acimaLimiar ? 'Submeti a equipa recomendada' : 'Submeti mesmo assim a equipa recomendada',
          aria: ariaMarca('Submeti a equipa recomendada', HORIZONTES[v.horizonteIdx].nome.toLowerCase(), v.res, v.alvo),
          tipo: 'melhor', res: v.res, horizonteIdx: v.horizonteIdx,
          rotuloConfirmacao: 'equipa recomendada para o alvo de ' + v.alvo + ', capitão ' + v.res.eq[v.res.cap].nome
        }, statusResumo);
        btPrincipal.className = 'sao-primario';
        acoes.appendChild(btPrincipal);
        acoes.appendChild(criarBotaoMarca({
          texto: 'Submeti outra equipa',
          aria: 'Submeti outra equipa, diferente da recomendada de ' + pctLimiar(v.p) + ' de passar o alvo de ' + v.alvo + '.',
          tipo: 'outra', res: v.res, horizonteIdx: v.horizonteIdx,
          rotuloConfirmacao: 'outra equipa para o alvo de ' + v.alvo + ' (recomendação era ' + pctLimiar(v.p) + ')'
        }, statusResumo));
        r.appendChild(acoes);
        r.appendChild(statusResumo);
        c.appendChild(r);
      } else if (tipo === 'equipa') {
        var par = PAR_OBRIGATORIO && parDoClube(v.eq);
        if (par) c.appendChild(no('p', 'sao-par', 'Par do mesmo clube: ' + par[0].nome + ' e ' + par[1].nome + '.'));
        // linha de tempos dos jogos da equipa, so visual (cada carta diz o seu jogo em texto)
        var tempos = v.eq.map(function (cc) { return cc.g.data; }).sort(function (a, b) { return a - b; })
          .filter(function (d, i, arr) { return i === 0 || d.getTime() !== arr[i - 1].getTime(); });
        if (tempos.length > 1) {
          var ulTempos = no('ul', 'sao-tempos');
          ulTempos.setAttribute('aria-hidden', 'true');
          tempos.forEach(function (d) { ulTempos.appendChild(no('li', '', hora(d))); });
          c.appendChild(ulTempos);
        }
        var ul = no('ul', 'sao-cartas');
        v.eq.forEach(function (cc, t) {
          ul.appendChild(cartaTile(cc, ROT[t] + (t === 4 ? ' (' + POS[cc.pos] + ')' : ''), t === v.cap));
        });
        c.appendChild(ul);
        var ultimo = new Date(Math.max.apply(null, v.eq.map(function (cc) { return cc.g.data.getTime(); })));
        c.appendChild(no('p', 'sao-rodape', 'Cartas livres depois do jogo de ' + hora(ultimo) + '.'));
        if (b[2]) {
          var statusEq = no('p', 'sao-status', '');
          statusEq.setAttribute('role', 'status');
          var acoesEq = no('div', 'sao-acoes-col');
          acoesEq.appendChild(criarBotaoMarca({
            texto: 'Submeti esta equipa',
            aria: ariaMarca('Submeti esta equipa', b[2].nomeOpcao, v, contextoCorrida.alvo),
            tipo: b[2].tipo, res: v, horizonteIdx: b[2].horizonteIdx,
            rotuloConfirmacao: b[2].nomeOpcao + ' para o alvo de ' + contextoCorrida.alvo + ', capitão ' + v.eq[v.cap].nome
          }, statusEq));
          c.appendChild(acoesEq);
          c.appendChild(statusEq);
        }
      } else if (tipo === 'confirmacaoAuto') {
        c.appendChild(no('p', 'sao-nota', v));
      } else if (tipo === 'perguntaSubmissao') {
        var divP = no('section', 'sao-pergunta');
        divP.appendChild(no('p', '', 'Marcaste a equipa de ' + horaCurta(v.tMarca) +
          ', mas as cartas continuam livres. Submeteste mesmo?'));
        var statusP = no('p', 'sao-status', '');
        statusP.setAttribute('role', 'status');
        var acoesP = no('div', 'sao-acoes-col');
        var btSim = no('button', '', 'Sim, submeti'); btSim.type = 'button';
        var btNao = no('button', '', 'Não, anula o registo'); btNao.type = 'button';
        var responder = function (estadoNovo, mensagem) {
          try {
            mudarEstadoSubmissao(v.id, estadoNovo);
            btSim.disabled = true; btNao.disabled = true;
            statusP.textContent = mensagem;
          } catch (e) {
            statusP.textContent = 'Não consegui guardar a resposta (sem espaço no Chrome?). Tenta outra vez.';
          }
        };
        btSim.onclick = function () { responder('confirmada-manual', 'Confirmado: submissão registada.'); };
        btNao.onclick = function () { responder('anulada', 'Registo anulado.'); };
        acoesP.appendChild(btSim);
        acoesP.appendChild(btNao);
        divP.appendChild(acoesP);
        divP.appendChild(statusP);
        c.appendChild(divP);
      } else if (tipo === 'linha') {
        c.appendChild(no('p', 'sao-linha', v));
      } else if (tipo === 'soprob') {
        c.appendChild(secaoSoprob(v));
      } else if (tipo === 'registo') {
        var sec = no('section');
        sec.appendChild(no('h2', '', 'Registo de previsões'));
        sec.appendChild(no('p', '', v + ' previsões guardadas neste Chrome.'));
        var bt = no('button', '', 'Copiar registo de previsões');
        bt.type = 'button';
        var est = no('p', '', '');
        est.setAttribute('role', 'status');
        bt.onclick = function () {
          var regAtual = { jog: {}, eq: [] };
          try { regAtual = JSON.parse(localStorage.getItem('sao-registo') || '{"jog":{},"eq":[]}'); } catch (e) { /* registo ilegivel: copia so submissoes */ }
          var subs = lerSubmissoes();
          var txt = JSON.stringify({ v: 2, jog: regAtual.jog || {}, eq: regAtual.eq || [], sub: subs });
          var nPrev = Object.keys(regAtual.jog || {}).length;
          function feito() { est.textContent = 'Registo copiado: ' + nPrev + ' previsões e ' + subs.length + ' submissões.'; }
          function alternativa() {
            var ta = document.createElement('textarea');
            ta.value = txt; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.left = '-9999px';
            document.body.appendChild(ta); ta.select();
            var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            ta.remove();
            if (ok) feito(); else est.textContent = 'Não consegui copiar. Tenta outra vez.';
          }
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(feito, alternativa);
          else alternativa();
        };
        sec.appendChild(bt);
        sec.appendChild(est);
        c.appendChild(sec);
      } else if (tipo === 'notas') {
        var d = no('details');
        d.appendChild(no('summary', '', 'Como é feito o cálculo'));
        d.appendChild(no('p', '', v));
        c.appendChild(d);
      } else {
        c.appendChild(no(tipo, tipo === 'p' && /^(Aviso|Nota)/.test(v) ? 'sao-nota' : '', v));
      }
    });
    var t = c.querySelector('h2');
    if (t) { t.tabIndex = -1; t.focus(); }
  }

  // ---------- estatistica ----------
  function rngNormal() {
    var u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function poisson(l) {
    var L = Math.exp(-l), k = 0, p = 1;
    do { k++; p *= Math.random(); } while (p > L && k < 12);
    return k - 1;
  }
  function normCdf(z) {
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989423 * Math.exp(-z * z / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }
  function media(a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : 0; }
  function desvio(a) {
    if (a.length < 2) return 0;
    var m = media(a);
    return Math.sqrt(a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (a.length - 1));
  }
  function encolhe(m, n, m0, n0) { return (m * n + m0 * n0) / (n + n0); }
  function clip(x) { return x < 0 ? 0 : (x > 100 ? 100 : x); }
  function pct(x) { return Math.round(x * 100) + '\u00a0%'; }
  function hora(d) { return d.toLocaleString('pt-PT', { weekday: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' }); }

  // ---------- 1. cartas elegiveis (pagina do Sorare) ----------
  var antigo = document.getElementById('sao-painel');
  if (antigo) antigo.remove();
  var client = window.__APOLLO_CLIENT__;
  if (!client) { render([['h2', 'Otimizador Arcade'], ['p', 'Não encontrei os dados da página. Abre o Sorare no Chrome, entra no Arcade, abre o nível e carrega em Adicionar equipa. Depois volta a abrir o marcador.']]); return; }
  var q = Array.from(client.getObservableQueries('all').values()).find(function (o) {
    var v = o.variables || {};
    return v.taskId && v.filters && v.filters.positions;
  });
  if (!q) { render([['h2', 'Otimizador Arcade'], ['p', 'Não estás no compositor de equipa. No tabuleiro do Arcade, abre o nível que queres jogar e carrega em Adicionar equipa. Depois volta a abrir o marcador.']]); return; }

  var taskHash = q.variables.taskId ? fnv1a(String(q.variables.taskId)) : null;
  // v5.25-v5.28: pedir tambem vidas, prazo/janelas, equipas submetidas e regras oficiais da tarefa (campos do
  // esquema publico da API GraphQL) na mesma query do compositor, clonando a AST e juntando
  // fragmentos. expiresAt/pickableDays/taskLineups so existem em ThresholdPickerTask.
  // Se o pedido aumentado falhar, recua automaticamente para a query original da pagina
  // e tudo volta ao manual: nunca parte a leitura das cartas.
  function queryComVidas(astOriginal) {
    function campo(nome, argumentos, subcampos) {
      var f = { kind: 'Field', name: { kind: 'Name', value: nome }, arguments: argumentos || [] };
      if (subcampos) f.selectionSet = { kind: 'SelectionSet', selections: subcampos };
      return f;
    }
    function argInt(nome, valor) {
      return { kind: 'Argument', name: { kind: 'Name', value: nome }, value: { kind: 'IntValue', value: String(valor) } };
    }
    function argStr(nome, valor) {
      return { kind: 'Argument', name: { kind: 'Name', value: nome }, value: { kind: 'StringValue', value: valor, block: false } };
    }
    function argEnum(nome, valor) {
      return { kind: 'Argument', name: { kind: 'Name', value: nome }, value: { kind: 'EnumValue', value: valor } };
    }
    function selecoesCampanha() {
      return [campo('group', null, [
        campo('campaigns', [argEnum('sport', 'FOOTBALL')], [
          campo('name'), campo('endDate'), campo('steps', null, [campo('target')])
        ])
      ])];
    }
    function frag(tipo, selecoes) {
      return { kind: 'InlineFragment', typeCondition: { kind: 'NamedType', name: { kind: 'Name', value: tipo } },
        selectionSet: { kind: 'SelectionSet', selections: selecoes } };
    }
    var ast = JSON.parse(JSON.stringify(astOriginal)), feito = false, feitoBanco = false;
    (function procura(no) {
      if (!no || typeof no !== 'object' || (feito && feitoBanco)) return;
      if (!feitoBanco && no.kind === 'Field' && no.name && no.name.value === 'myFilteredBench' && no.selectionSet) {
        no.selectionSet.selections.forEach(function (sel) {
          if (sel.kind === 'Field' && sel.name && sel.name.value === 'nodes' && sel.selectionSet) {
            sel.selectionSet.selections.push(campo('activeSuspensions', null,
              [campo('active'), campo('endDate'), campo('matches')]));
            sel.selectionSet.selections.push(frag('ThresholdPickerTaskAppearance', [campo('locked')]));
            sel.selectionSet.selections.push(frag('TaskAppearance', [campo('locked')]));
            feitoBanco = true;
          }
        });
      }
      if (no.kind === 'Field' && no.name && no.name.value === 'task' && no.selectionSet) {
        var camposVidas = ['remainingLineupsCount', 'maxLineupsCount', 'pendingLineupsCount', 'lockedLineupsCount'];
        var selecoesRegras = function () { return [
          campo('engineConfiguration', null, [
            campo('captain'), campo('collection'), campo('boost'), campo('xpMultiplier')
          ]),
          campo('displayedTypedRules', null, [
            campo('key'),
            campo('descriptions', null, [
              campo('title'), campo('items', null, [campo('title')])
            ])
          ])
        ]; };
        var selecoesThreshold = camposVidas.map(function (n) { return campo(n); }).concat(selecoesRegras());
        selecoesThreshold.push(campo('postSnapshotCompletionProbability'));
        selecoesThreshold.push(campo('parentTask', null, [campo('target'), campo('title')]));
        selecoesThreshold = selecoesThreshold.concat(selecoesCampanha());
        selecoesThreshold.push(campo('expiresAt'));
        selecoesThreshold.push(campo('pickableDays',
          [argInt('first', 60), argStr('timeZone', 'Europe/Lisbon')],
          [campo('nodes', null, [campo('date')])]));
        selecoesThreshold.push(campo('taskLineups', null, [
          campo('id'), campo('aasmState'), campo('score'), campo('draft'),
          campo('deletable'), campo('forfeitable'), campo('freeCancelEndsAt'), campo('hasLiveGames'),
          campo('taskAppearances', null, [
            campo('captain'), campo('bonus'), campo('score'), campo('position'),
            campo('anyPlayer', null, [campo('slug'), campo('displayName')]),
            campo('anyCard', null, [campo('slug')]),
            campo('game', null, [campo('id'), campo('date')])
          ])
        ]));
        no.selectionSet.selections.push(campo('__typename'));
        no.selectionSet.selections.push(frag('ThresholdPickerTask', selecoesThreshold));
        no.selectionSet.selections.push(frag('CareerStep',
          camposVidas.map(function (n) { return campo(n); }).concat(selecoesRegras()).concat([
            campo('postSnapshotCompletionProbability'), campo('level'), campo('title'),
            campo('myTask', null, [campo('target'), campo('title')].concat(selecoesCampanha()))
          ])));
        feito = true; return;
      }
      Object.keys(no).forEach(function (k) {
        var v = no[k];
        if (Array.isArray(v)) v.forEach(procura); else procura(v);
      });
    })(ast);
    return feito ? ast : null;
  }
  var queryUsada = queryComVidas(q.query) || q.query;
  var vidasApi = null; // {restantes, maximo, pendentes, presas, tipo} quando a API responde
  var prazoApi = null; // {expiresAtMs, diasElegiveis} quando a API responde (so ThresholdPickerTask)
  var lineupsApi = null; // taskLineups crus da API, fundidos depois no sao-submissoes
  var regrasApi = null; // engineConfiguration + titulos de displayedTypedRules
  var campanhaApi = null; // estrutura da campanha lida da tarefa (v5.29)
  var probOficialApi = null; // enum postSnapshotCompletionProbability (v5.29)
  var excluidasSuspensao = {}; // cartas excluidas por suspensao ativa (v5.29)
  var cartasPresasApi = {}; // cartas com locked=true: so contadas, semantica ambigua (v5.29)
  estado('A ler as tuas cartas elegíveis para este nível...');
  var cartas = [], alvo = null;
  var posicoes = ['Goalkeeper', 'Defender', 'Midfielder', 'Forward'];
  for (var pi = 0; pi < posicoes.length; pi++) {
    var after = null;
    for (var pag = 0; pag < 40; pag++) {
      var variaveis = Object.assign({}, q.variables, {
        pageSize: 50, after: after,
        filters: Object.assign({}, q.variables.filters, { positions: [posicoes[pi]], includeUsed: false, starterOddsBasisPointsRange: { min: 0, max: 10000 } })
      });
      var r;
      try {
        r = await client.query({ query: queryUsada, fetchPolicy: 'network-only', variables: variaveis });
      } catch (e) {
        if (queryUsada === q.query) throw e;
        queryUsada = q.query; vidasApi = null; prazoApi = null; lineupsApi = null; regrasApi = null; campanhaApi = null; probOficialApi = null; excluidasSuspensao = {}; cartasPresasApi = {}; // recuo: query original, sem campos extra
        r = await client.query({ query: queryUsada, fetchPolicy: 'network-only', variables: variaveis });
      }
      var task = r.data.currentUser.task;
      alvo = task.target;
      if (typeof task.remainingLineupsCount === 'number') {
        vidasApi = { restantes: task.remainingLineupsCount, maximo: task.maxLineupsCount,
          pendentes: task.pendingLineupsCount, presas: task.lockedLineupsCount, tipo: task.__typename };
      }
      if (task.expiresAt || task.pickableDays) {
        var expiresMs = task.expiresAt ? Date.parse(task.expiresAt) : NaN;
        var diasNos = (task.pickableDays && task.pickableDays.nodes) || [];
        prazoApi = { expiresAtMs: isFinite(expiresMs) ? expiresMs : null,
          diasElegiveis: diasNos.filter(function (d) {
            return d && d.date && Date.parse(d.date + 'T23:59:59') >= Date.now();
          }).length };
      }
      if (Array.isArray(task.taskLineups)) lineupsApi = task.taskLineups;
      var regrasLidas = normalizarRegrasApi(task);
      if (regrasLidas) regrasApi = regrasLidas;
      var campanhaLida = normalizarCampanhaApi(task, alvo);
      if (campanhaLida) campanhaApi = campanhaLida;
      if (task.postSnapshotCompletionProbability) probOficialApi = task.postSnapshotCompletionProbability;
      var b = task.myFilteredBench;
      b.nodes.forEach(function (n) {
        var p = n.anyPlayer || {};
        if ((p.activeInjuries || []).length) return;
        var slugCartaNo = (n.anyCard || {}).slug || p.slug;
        if (n.locked) cartasPresasApi[slugCartaNo] = 1; // so contado: locked pode nao ser prisao nesta tarefa
        if (suspensoAtivo(n)) { excluidasSuspensao[slugCartaNo] = 1; return; }
        (n.eligiblePlayerGameScores || []).forEach(function (gs) {
          var G = gs.anyGame || {};
          var st = gs.anyPlayerGameStats || {};
          var odds = st.footballPlayingStatusOdds || {};
          var eq = (st.anyTeam || {}).slug;
          var casa = (G.homeTeam || {}).slug === eq;
          cartas.push({
            pos: posicoes[pi], slug: p.slug, nome: p.displayName, carta: (n.anyCard || {}).slug || p.slug,
            foto: n.pictureUrl || (n.anyCard || {}).pictureUrl || '',
            bonus: n.bonus || 1, l10: n.lastTenPlayedSo5AverageScore, raw: p.rawPlayerGameScores || [],
            g: {
              id: G.id, data: new Date(G.date), casa: casa, eq: eq,
              vs: casa ? (G.awayTeam || {}).code : (G.homeTeam || {}).code,
              start: odds.starterOddsBasisPoints, proj: gs.projectedScore, estado: G.statusTyped
            }
          });
        });
      });
      if (!b.pageInfo.hasNextPage) break;
      after = b.pageInfo.endCursor;
    }
  }
  var agora = Date.now();
  // confirmacao automatica de submissoes marcadas e politica de limiar desta corrida
  var poolCartas = {};
  cartas.forEach(function (c) { poolCartas[c.carta] = 1; });
  var submissoesLista = lerSubmissoes();
  var fusaoApi = lineupsApi ? fundirLineupsApi(submissoesLista, lineupsApi,
    { alvo: alvo, nivel: NIVEIS[alvo] || null, taskHash: taskHash, agora: agora, versao: VERSAO }) : null;
  var avaliacaoConf = avaliarConfirmacoes(submissoesLista, poolCartas, taskHash, agora);
  if ((fusaoApi && fusaoApi.alterou) || avaliacaoConf.alterou) {
    try { gravarSubmissoes(submissoesLista); } catch (e) { /* confirma na proxima corrida */ }
  }
  var confirmacoesAuto = avaliacaoConf.confirmadas.map(function (sub) {
    return 'Submissão das ' + horaCurta(sub.tMarca) + ' confirmada: as cartas já não estão livres.';
  });
  var perguntasSubmissao = avaliacaoConf.perguntas;
  politicaAtual = carregarPolitica(alvo, taskHash, submissoesLista);
  if (vidasApi && vidasApi.restantes >= 1) politicaAtual.vidas = Math.min(4, vidasApi.restantes);
  var janelasApi = prazoApi ? janelasDePrazo(prazoApi.expiresAtMs, agora) : null;
  if (janelasApi) politicaAtual.janelas = janelasApi; // prazo da API manda sobre o seletor, como as vidas
  contextoCorrida = { alvo: alvo, taskHash: taskHash, tCorrida: agora };
  var maxH = HORIZONTES[HORIZONTES.length - 1].horas;
  cartas = cartas.filter(function (c) {
    var t = c.g.data.getTime();
    return c.g.estado === 'scheduled' && t > agora + 3 * 60000 && t < agora + maxH * 3600000 && c.g.start !== 0;
  });
  if (!cartas.length) { render([['h2', 'Otimizador Arcade'], ['p', 'Não encontrei cartas tuas com jogos elegíveis nos próximos dias para este nível.']]); return; }

  // pre-seleccao para limitar pedidos. v5.13: cartas repetidas do mesmo jogador e jogo
  // contam uma so vez (fica a de maior bonus), o limite sobe para 60 por posicao e
  // jogadores com projecao alta entram sempre, mesmo com titularidade ainda incerta
  // (em 12/12/2026 um titular confirmado de projecao 58 ficou fora do corte de 36).
  cartas.forEach(function (c) {
    var pt = (c.g.start != null ? c.g.start / 10000 : 0.6);
    c.pre = (c.g.proj > 0 ? c.g.proj : (c.l10 || 0)) * c.bonus * (0.3 + 0.7 * pt);
  });
  var melhorCarta = {};
  cartas.forEach(function (c) {
    var chave = c.slug + '|' + c.g.id;
    if (!melhorCarta[chave] || c.bonus > melhorCarta[chave].bonus) melhorCarta[chave] = c;
  });
  cartas = Object.keys(melhorCarta).map(function (k) { return melhorCarta[k]; });
  var porPos = {};
  cartas.forEach(function (c) { (porPos[c.pos] = porPos[c.pos] || []).push(c); });
  var escolhidas = [];
  Object.keys(porPos).forEach(function (k) {
    porPos[k].sort(function (a, b) { return b.pre - a.pre; });
    var limite = k === 'Goalkeeper' ? 30 : 60;
    porPos[k].forEach(function (c, i) {
      if (i < limite || c.g.proj >= 55) escolhidas.push(c);
    });
  });

  // ---------- 2. historico e odds (dados publicos do Sorare) ----------
  estado('A ir buscar o histórico e as odds dos jogos de ' + escolhidas.length + ' jogadores...');
  var hist = {}, jogos = {};
  var slugs = Array.from(new Set(escolhidas.map(function (c) { return c.slug; })));
  async function api(gql) {
    var resp = await fetch('https://api.sorare.com/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: gql }) });
    return resp.json();
  }
  // historico detalhado: a API publica limita a complexidade, por isso vai um jogador por pedido, 6 de cada vez
  function lerHistorico(pl) {
    if (!pl) return;
    hist[pl.slug] = (pl.so5Scores || []).map(function (s) {
      var st = s.playerGameStats || {};
      var d = {}, w = {};
      (s.detailedScore || []).forEach(function (e) { d[e.stat] = e.statValue || 0; w[e.stat] = e.points; });
      return {
        pts: s.score || 0, dec: (s.decisiveScore || {}).totalScore, min: st.minsPlayed || 0, tit: st.gameStarted === 1,
        cv: st.minsPlayed !== null && st.minsPlayed !== undefined, // minutos vazios = nao convocado; 0 = banco sem jogar
        g: d.goals || 0, a: d.goal_assist || 0, sot: d.ontarget_scoring_att || 0, bcm: d.big_chance_missed || 0,
        bcc: d.big_chance_created || 0, kp: d.adjusted_total_att_assist || 0,
        neg: (d.red_card || 0) + (d.error_lead_to_goal || 0) + (d.penalty_conceded || 0) + (d.own_goals || 0),
        gc: d.goals_conceded || 0, wgc: w.goals_conceded
      };
    });
  }
  async function lotes(lista, n, fn) {
    for (var i = 0; i < lista.length; i += n) {
      await Promise.all(lista.slice(i, i + n).map(fn));
      await new Promise(function (ok) { setTimeout(ok, 250); });
    }
  }
  // memoria no Chrome: historico guardado 12 horas, odds 1 hora (menos pedidos, menos risco de bloqueio da API)
  var MEM_HIST = 12 * 3600000, MEM_ODDS = 3600000;
  function lerMem(chave, validade) {
    try { var v = JSON.parse(localStorage.getItem(chave) || 'null'); return v && Date.now() - v.t < validade ? v.d : null; } catch (e) { return null; }
  }
  try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('sao-hist:') === 0) localStorage.removeItem(k); }); } catch (e) { /* sem acesso */ } // historicos antigos, sem convocatoria
  function gravarMem(chave, dados) { try { localStorage.setItem(chave, JSON.stringify({ t: Date.now(), d: dados })); } catch (e) { /* sem espaco: segue sem memoria */ } }
  var bloqueado = false, daMemoria = 0;
  var pedidos = [];
  var porPedir = slugs.filter(function (s) { var m = lerMem('sao-hist2:' + s, MEM_HIST); if (m) { hist[s] = m; daMemoria++; return false; } return true; });
  pedidos.push(lotes(porPedir, 4, function (s) {
    if (bloqueado) return Promise.resolve();
    return api('{ players(slugs:' + JSON.stringify([s]) + ') { slug ... on Player { so5Scores(last:10) { score decisiveScore { totalScore } playerGameStats { minsPlayed gameStarted } detailedScore { stat statValue points } } } } }')
      .then(function (js) {
        ((js.data && js.data.players) || []).forEach(function (pl) { lerHistorico(pl); if (pl && hist[pl.slug]) gravarMem('sao-hist2:' + pl.slug, hist[pl.slug]); });
      })
      .catch(function () { bloqueado = true; });
  }));
  // odds de cada jogo: ate 40 jogos por pedido
  var memJogos = lerMem('sao-jogos', MEM_ODDS) || {};
  var ids = Array.from(new Set(escolhidas.map(function (c) { return c.g.id; }).filter(Boolean))).filter(function (id) {
    if (memJogos[id]) { jogos[id] = memJogos[id]; return false; } return true;
  });
  for (var gi = 0; gi < ids.length; gi += 40) {
    var lote = ids.slice(gi, gi + 40);
    pedidos.push(api('{ football { ' + lote.map(function (id, n) {
      return 'g' + n + ': game(id:' + JSON.stringify(String(id).replace('Game:', '')) + ') { id homeTeam { slug } homeStats { ... on FootballTeamGameStats { cleanSheetOdds } } awayStats { ... on FootballTeamGameStats { cleanSheetOdds } } }';
    }).join(' ') + ' } }').then(function (js) {
      var f = (js.data && js.data.football) || {};
      Object.keys(f).forEach(function (k) {
        var g = f[k];
        if (!g) return;
        jogos[g.id] = { casa: (g.homeTeam || {}).slug, csCasa: (g.homeStats || {}).cleanSheetOdds || null, csFora: (g.awayStats || {}).cleanSheetOdds || null };
      });
    }).catch(function () { bloqueado = true; }));
  }
  await Promise.all(pedidos);
  gravarMem('sao-jogos', Object.assign({}, memJogos, jogos));
  var semHist = slugs.length - Object.keys(hist).length;

  // golos esperados de cada equipa a partir da probabilidade de baliza a zeros: P(0 golos sofridos) = exp(-lambda)
  function lambdaSofridos(odd) {
    if (!odd || odd <= 1) return 1.35;
    var p = Math.min(0.85, Math.max(0.03, 0.95 / odd));
    return -Math.log(p);
  }
  var amostraJogo = {};
  function golosJogo(id) {
    if (amostraJogo[id]) return amostraJogo[id];
    var j = jogos[id] || {};
    var lc = lambdaSofridos(j.csCasa), lf = lambdaSofridos(j.csFora); // golos sofridos pela casa / pelos visitantes
    var gc = new Int8Array(SIMS), gf = new Int8Array(SIMS);
    for (var k = 0; k < SIMS; k++) { gc[k] = poisson(lf); gf[k] = poisson(lc); } // gc: golos da casa, gf: golos dos visitantes
    amostraJogo[id] = { casa: j.casa, gc: gc, gf: gf, lMarcaCasa: lf, lMarcaFora: lc, temOdds: !!(j.csCasa && j.csFora) };
    return amostraJogo[id];
  }

  // ---------- 3. modelo de cada jogador ----------
  function binom(n, p) { var k = 0; for (var i = 0; i < n; i++) if (Math.random() < p) k++; return k; }
  var dadosSoprob = lerSoprob(), idxSoprob = indiceSoprob(dadosSoprob);
  estado('A simular ' + SIMS + ' cenários por jogador...');
  escolhidas.forEach(function (c) {
    var P = PRIOR[c.pos];
    var detalhe = !!hist[c.slug];
    var h = hist[c.slug] || c.raw.filter(function (x) { return x !== null; }).map(function (x) {
      return { pts: x, dec: 35, min: x > 0 ? 90 : 0, tit: x > 0, g: 0, a: 0, sot: 0, bcm: 0, bcc: 0, kp: 0, neg: 0, gc: 0 };
    });
    var jogou = h.filter(function (x) { return x.min > 0; });
    var titJ = jogou.filter(function (x) { return x.tit; });
    var supJ = jogou.filter(function (x) { return !x.tit; });
    var naoTit = h.filter(function (x) { return !x.tit; }).length;
    // probabilidade de titular: a do Sorare misturada com o historico real (titular em quantos dos ultimos 10 jogos).
    // Historico: formula titHist (conta banco e nao convocado de forma diferente e da mais peso aos ultimos 3 jogos).
    var nTitH = h.filter(function (x) { return x.tit; }).length, nJogH = jogou.length, nConvH = h.filter(function (x) { return x.cv; }).length;
    var pHist = detalhe && h.length >= 5 ? titHist(h) : null;
    // A projecao do Sorare contem informacao de titularidade alem do historico
    // (logistica afinada em 19839 casos ate 21/11/2026, confirmada em 11929 depois:
    // Brier 0,1234 -> 0,1225; proj>=50: 0,1546 -> 0,1532). Noite de 12/12/2026.
    if (pHist !== null && c.g.proj > 0) {
      var pc = Math.min(0.999, Math.max(0.001, pHist));
      var zTit = 0.119 + 0.879 * Math.log(pc / (1 - pc)) + 0.353 * (c.g.proj - 50) / 10;
      pHist = 1 / (1 + Math.exp(-zTit));
    }
    var pSorare = (c.g.start !== undefined && c.g.start !== null) ? c.g.start / 10000 : null;
    var pTit;
    if (pSorare === null) pTit = pHist !== null ? pHist : encolhe(h.length ? titJ.length / h.length : 0.6, h.length, 0.6, 3);
    else if (pHist === null || pSorare >= 0.99) pTit = pSorare; // 99 % ou mais: normalmente o onze ja saiu
    else pTit = PESO_SORARE * pSorare + (1 - PESO_SORARE) * pHist;
    // probabilidade de entrar se nao for titular: logistica afinada no replay (16/12/2026, teste/suplente.js;
    // Brier na validacao 0,1322 -> 0,1178 e no registo real 0,1856 -> 0,1538). O prior fixo antigo (0,35)
    // inflacionava quem quase nunca entra (guarda-redes, projecao baixa) e subestimava titulares provaveis no banco.
    var banco = h.filter(function (x) { return !x.tit && x.cv !== false; }).length;
    var taxaBanco = encolhe(banco ? supJ.length / banco : 0.45, banco, 0.45, 4);
    var taxaNaoTit = encolhe(naoTit ? supJ.length / naoTit : 0.25, naoTit, 0.25, 4);
    var fracBanco = naoTit ? banco / naoTit : 0.55;
    var ult3 = h.slice(0, 3), nUlt3 = Math.min(3, h.length) || 1;
    var convUlt3 = ult3.filter(function (x) { return x.cv !== false; }).length / nUlt3;
    var convUltimo = h.length && h[0].cv !== false ? 1 : 0;
    var titUlt3 = ult3.filter(function (x) { return x.tit; }).length / nUlt3;
    var projC = ((c.g.proj > 0 ? c.g.proj : 45) - 45) / 10;
    var zEntra = -2.620 + 0.643 * taxaBanco + 1.043 * taxaNaoTit + 0.059 * fracBanco
      + 0.458 * convUlt3 + 1.151 * convUltimo + 0.369 * titUlt3
      + 0.154 * projC - 0.151 * projC * projC + 0.494 * pTit
      + (c.pos === 'Goalkeeper' ? -1.464 : c.pos === 'Defender' ? -0.578 : c.pos === 'Forward' ? 0.229 : 0);
    var pEntra = 1 / (1 + Math.exp(-zEntra));
    if (c.pos === 'Goalkeeper') pEntra = Math.min(0.02, pEntra); // guarda-redes suplente quase nunca entra

    // peso do jogador no ataque: golos e assistencias por 90 minutos (metade real, metade pelos remates e oportunidades)
    var M = jogou.reduce(function (s, x) { return s + x.min; }, 0);
    function soma(campo) { return jogou.reduce(function (s, x) { return s + (x[campo] || 0); }, 0); }
    var g90 = P.g90, a90 = P.a90;
    if (detalhe && M > 0) {
      var gObs = soma('g') * 90 / M, gProxy = (0.30 * soma('sot') + 0.35 * soma('bcm')) * 90 / M;
      var aObs = soma('a') * 90 / M, aProxy = (AFINADO.kPasse * soma('kp') + 0.20 * soma('bcc')) * 90 / M;
      g90 = encolhe(AFINADO.pesoReal * gObs + (1 - AFINADO.pesoReal) * gProxy, M, P.g90, 450);
      a90 = encolhe(AFINADO.pesoReal * aObs + (1 - AFINADO.pesoReal) * aProxy, M, P.a90, 450);
    }
    var sG = Math.min(0.6, g90 / GOLOS_LIGA), sA = Math.min(0.5, a90 / GOLOS_LIGA);
    var pNeg = encolhe(jogou.length ? soma('neg') / jogou.length : 0.03, jogou.length, 0.03, 5);
    var pesos = h.map(function (x) { return x.wgc; }).filter(function (w) { return typeof w === 'number' && w < 0; });
    var wgc = pesos.length ? pesos[0] : P.wgc;
    var fmT = titJ.length ? Math.min(1, media(titJ.map(function (x) { return x.min; })) / 90) : 0.9;
    var fmS = supJ.length ? Math.min(0.6, media(supJ.map(function (x) { return x.min; })) / 90) : 0.28;

    // parte geral (pontos - parte decisiva) quando titular e quando suplente
    var aaT = titJ.map(function (x) { return x.pts - (typeof x.dec === 'number' ? x.dec : 35); });
    var aaS = supJ.map(function (x) { return x.pts - (typeof x.dec === 'number' ? x.dec : 35); });
    var muAA = aaT.length >= 3 ? media(aaT) : encolhe(aaT.length ? media(aaT) : (c.l10 || 40) - 38, aaT.length, (c.l10 || 40) - 38, 2);
    var sdAA = AFINADO.escDisp * Math.sqrt((aaT.length * Math.pow(desvio(aaT) || 14, 2) + 5 * 196) / (aaT.length + 5));
    var muAAs = encolhe(aaS.length ? media(aaS) : 2, aaS.length, 2, 3);
    var sdAAs = 0.85 * Math.sqrt((aaS.length * Math.pow(desvio(aaS) || 8, 2) + 3 * 64) / (aaS.length + 3)); // 0,85: dispersao do suplente estreitada no teste de 16/12/2026 (CRPS 5,393 -> 5,359 na validacao)

    var J = golosJogo(c.g.id);
    var ehCasa = J.casa ? J.casa === c.g.eq : c.g.casa;
    var lFor = ehCasa ? J.lMarcaCasa : J.lMarcaFora, lAg = ehCasa ? J.lMarcaFora : J.lMarcaCasa;
    var pCs = Math.exp(-lAg);
    var gr = c.pos === 'Goalkeeper';
    // efeito dos golos sofridos na parte geral, reforcado por posicao (afinado na ligacao entre jogadores do mesmo jogo)
    var wgcE = wgc * AFINADO.kWgc[c.pos];
    var sdInd = Math.sqrt(Math.max(sdAA * sdAA - wgcE * wgcE * lAg, 0.5 * sdAA * sdAA));

    function titular(k, ajuste, conta) {
      var marcou = ehCasa ? J.gc[k] : J.gf[k], sofreu = ehCasa ? J.gf[k] : J.gc[k];
      if (Math.random() > AFINADO.golosComuns) { marcou = poisson(lFor); sofreu = poisson(lAg); }
      var g = binom(marcou, sG * fmT);
      var a = binom(marcou - g, sA * fmT);
      var cs = (gr && sofreu === 0 && fmT >= 0.66) ? 1 : 0;
      var kk = g + a + cs - (Math.random() < pNeg ? 1 : 0);
      if (conta && g + a > 0) conta.n++;
      var aa = muAA + ajuste + wgcE * (sofreu - lAg) + sdInd * rngNormal();
      return clip(escada(kk) + (kk > 0 ? Math.max(aa, 0) : aa));
    }
    function suplente(k) {
      var marcou = ehCasa ? J.gc[k] : J.gf[k];
      if (Math.random() > AFINADO.golosComuns) marcou = poisson(lFor);
      var g = binom(marcou, sG * fmS);
      var a = binom(marcou - g, sA * fmS);
      var kk = g + a;
      var aa = muAAs + sdAAs * rngNormal();
      return clip(escada(kk) + (kk > 0 ? Math.max(aa, 0) : aa));
    }

    // media se for titular: ancorada na previsao do Sorare (que ja conta com o adversario)
    var piloto = 0, NP = 4000;
    for (var k1 = 0; k1 < NP; k1++) piloto += titular(k1, 0, null);
    piloto /= NP;
    var mTit = titJ.length ? media(titJ.map(function (x) { return x.pts; })) : (c.l10 || 40);
    // titular: previsao do Sorare com pequena correcao por posicao e por nivel (afinada no teste); sem previsao, o historico
    var alvoMedia = c.g.proj > 0 ? c.g.proj + AFINADO.soma[c.pos] + AFINADO.inclin[c.pos] * (c.g.proj - 50) : piloto;
    var ajuste = alvoMedia - piloto;

    var arr = new Float32Array(SIMS);
    var s = 0, s2 = 0, conta = { n: 0 }, nTit = 0, ehTit = new Uint8Array(SIMS);
    for (var k = 0; k < SIMS; k++) {
      var u = Math.random(), x;
      if (u < pTit) { x = titular(k, ajuste, conta); nTit++; ehTit[k] = 1; }
      else if (u < pTit + (1 - pTit) * pEntra) x = suplente(k);
      else x = 0;
      arr[k] = x; s += x; s2 += x * x;
    }
    c.base = arr; c.mb = s / SIMS; c.vb = s2 / SIMS - c.mb * c.mb;
    var n70 = 0; for (var k7 = 0; k7 < SIMS; k7++) if (ehTit[k7] && arr[k7] >= 70) n70++;
    c.m = { pTit: pTit, pSorare: pSorare, pHist: pHist, nTitH: nTitH, nJogH: nJogH, nConvH: nConvH, nH: detalhe ? h.length : 0, pEntra: pEntra, mu: alvoMedia, lFor: lFor, lAg: lAg, pCs: pCs, temOdds: J.temOdds,
      pDec: nTit ? conta.n / nTit : 0, p70: nTit ? n70 / nTit : 0, detalhe: detalhe };
    c.sp = previsaoSoprob(idxSoprob, c.slug, c.g.data.getTime());
    if (c.sp) {
      var bsp = cenariosSoprob(arr, ehTit, c.sp), t1 = 0, t2 = 0;
      for (var ks = 0; ks < SIMS; ks++) { t1 += bsp[ks]; t2 += bsp[ks] * bsp[ks]; }
      c.alt = { base: bsp, mb: t1 / SIMS, vb: t2 / SIMS - (t1 / SIMS) * (t1 / SIMS), mu: c.sp.ps };
    }
  });
  // corre fn com os cenarios do SoProb no lugar dos normais e repoe-nos sempre no fim
  function comSoprob(fn) {
    function troca() {
      escolhidas.forEach(function (c) {
        if (!c.alt) return;
        var a = { base: c.base, mb: c.mb, vb: c.vb, mu: c.m.mu };
        c.base = c.alt.base; c.mb = c.alt.mb; c.vb = c.alt.vb; c.m.mu = c.alt.mu; c.alt = a;
      });
    }
    troca();
    try { return fn(); } finally { troca(); }
  }

  // ---------- 4. procura da melhor equipa ----------
  // cobertos: cenarios em que uma vida ja submetida passa; a equipa seguinte e escolhida pelos cenarios novos que cobre
  function otimizar(horas, excluir, cobertos) {
    otimizar.semPar = false;
    var lim = agora + horas * 3600000;
    var pool = escolhidas.filter(function (c) { return c.g.data.getTime() < lim && !excluir[c.carta]; });
    function top(pos, k) {
      var l = pool.filter(function (c) { return c.pos === pos; });
      var a = l.slice().sort(function (x, y) { return y.mb * y.bonus - x.mb * x.bonus; }).slice(0, k);
      var b = l.slice().sort(function (x, y) { return (y.mb + Math.sqrt(y.vb)) * y.bonus - (x.mb + Math.sqrt(x.vb)) * x.bonus; }).slice(0, k);
      return Array.from(new Set(a.concat(b)));
    }
    var G = top('Goalkeeper', 4), D = top('Defender', 7), M = top('Midfielder', 7), F = top('Forward', 7);
    if (!G.length || !D.length || !M.length || !F.length) return null;
    var X = Array.from(new Set(D.concat(M, F)));
    var cand = [], limiar = 0, vistos = {};
    // regra do par: pelo menos um par do mesmo clube, no mesmo jogo: GR e defesa, medio e avancado, ou dois avancados.
    // Cada par fica nos seus lugares (o extra aceita defesas, medios e avancados, por isso nao se perde nenhuma equipa)
    // e os outros 3 lugares saem das listas dos melhores.
    var tentativas = [];
    if (PAR_OBRIGATORIO) {
      var valor = function (c) { return c.mb * c.bonus; };
      var pares = function (posA, posB, mesmo) {
        var la = pool.filter(function (c) { return c.pos === posA; }), lb = pool.filter(function (c) { return c.pos === posB; }), r = [];
        la.forEach(function (a) { lb.forEach(function (b) {
          if (a.slug === b.slug || a.g.id !== b.g.id || a.g.eq !== b.g.eq) return;
          if (mesmo && a.carta >= b.carta) return; // dois avancados: cada par uma vez
          r.push([a, b]);
        }); });
        return r.sort(function (p1, p2) { return valor(p2[0]) + valor(p2[1]) - valor(p1[0]) - valor(p1[1]); }).slice(0, 15);
      };
      pares('Goalkeeper', 'Defender').forEach(function (pr) { tentativas.push([[pr[0]], [pr[1]], M, F, X]); });
      pares('Midfielder', 'Forward').forEach(function (pr) { tentativas.push([G, D, [pr[0]], [pr[1]], X]); });
      pares('Forward', 'Forward', true).forEach(function (pr) { tentativas.push([G, D, M, [pr[0]], [pr[1]]]); });
      if (!tentativas.length) { otimizar.semPar = true; return null; }
    } else tentativas.push([G, D, M, F, X]);
    var advDe = function (eq) {
      for (var a = 0; a < 5; a++) for (var b = a + 1; b < 5; b++) if (eq[a].g.id === eq[b].g.id && eq[a].g.eq !== eq[b].g.eq) return true;
      return false;
    };
    var enumerar = function (permitirAdv) {
    tentativas.forEach(function (lst) {
    lst[0].forEach(function (g) { lst[1].forEach(function (d) { lst[2].forEach(function (m) { lst[3].forEach(function (f) { lst[4].forEach(function (x) {
      var eq = [g, d, m, f, x];
      var sl = {};
      for (var t = 0; t < 5; t++) { if (sl[eq[t].slug]) return; sl[eq[t].slug] = 1; }
      if (!permitirAdv && advDe(eq)) return;
      var chave = eq.map(function (c) { return c.carta; }).sort().join(',');
      if (vistos[chave]) return; vistos[chave] = 1;
      var mu = 0, va = 0;
      eq.forEach(function (c) { mu += c.mb * c.bonus; va += c.vb * c.bonus * c.bonus; });
      for (var cap = 0; cap < 5; cap++) {
        var c = eq[cap];
        var m2 = mu + 0.5 * c.mb;
        var v2 = va - c.vb * c.bonus * c.bonus + c.vb * (c.bonus + 0.5) * (c.bonus + 0.5);
        var p = 1 - normCdf((alvo - m2) / Math.sqrt(v2 * 1.15));
        if (p <= limiar) continue;
        cand.push({ eq: eq, cap: cap, pAprox: p });
        if (cand.length > 3000) {
          cand.sort(function (a, b) { return b.pAprox - a.pAprox; });
          cand.length = 400;
          limiar = cand[399].pAprox;
        }
      }
    }); }); }); }); });
    });
    };
    otimizar.comAdv = false;
    enumerar(!SEM_ADVERSARIOS);
    if (!cand.length && SEM_ADVERSARIOS) { vistos = {}; limiar = 0; otimizar.comAdv = true; enumerar(true); }
    cand.sort(function (a, b) { return b.pAprox - a.pAprox; });
    cand = cand.slice(0, 400);
    var melhor = null, semAdv = null;
    // adversarios: duas cartas do mesmo jogo em equipas diferentes
    function temAdversarios(eq) {
      for (var a = 0; a < 5; a++) for (var b = a + 1; b < 5; b++) if (eq[a].g.id === eq[b].g.id && eq[a].g.eq !== eq[b].g.eq) return [eq[a], eq[b]];
      return null;
    }
    cand.forEach(function (l) {
      var ok = 0, novo = 0, soma = 0;
      for (var k = 0; k < SIMS; k++) {
        var tot = 0;
        for (var t = 0; t < 5; t++) { var c = l.eq[t]; tot += c.base[k] * (c.bonus + (t === l.cap ? 0.5 : 0)); }
        soma += tot;
        if (tot >= alvo) { ok++; if (!cobertos || !cobertos[k]) novo++; }
      }
      l.p = ok / SIMS; l.media = soma / SIMS; l.ganho = novo / SIMS;
      if (!melhor || l.ganho > melhor.ganho) melhor = l;
      if (!temAdversarios(l.eq) && (!semAdv || l.ganho > semAdv.ganho)) semAdv = l;
    });
    if (melhor) {
      // confirma o capitao com a simulacao completa: testa as 5 cartas e fica com a que da mais
      for (var cp = 0; cp < 5; cp++) {
        if (cp === melhor.cap) continue;
        var ok2 = 0, novo2 = 0, soma2 = 0;
        for (var k2 = 0; k2 < SIMS; k2++) {
          var tot2 = 0;
          for (var t2 = 0; t2 < 5; t2++) { var c2 = melhor.eq[t2]; tot2 += c2.base[k2] * (c2.bonus + (t2 === cp ? 0.5 : 0)); }
          soma2 += tot2;
          if (tot2 >= alvo) { ok2++; if (!cobertos || !cobertos[k2]) novo2++; }
        }
        if (novo2 / SIMS > melhor.ganho) melhor = { eq: melhor.eq, cap: cp, p: ok2 / SIMS, media: soma2 / SIMS, ganho: novo2 / SIMS };
      }
      // top 20 candidatas avaliadas por simulacao completa (equipa e capitao distintos),
      // ordenadas por ganho e depois por probabilidade; serve para o registo medir a cauda.
      // Inclui a melhor confirmada, que pode ter um capitao nao avaliado na lista inicial.
      var avaliadas = cand.slice();
      if (avaliadas.indexOf(melhor) < 0) avaliadas.push(melhor);
      avaliadas.sort(function (a, b) { return (b.ganho - a.ganho) || (b.p - a.p); });
      var vistosTop = {};
      melhor.top = avaliadas.filter(function (l) {
        var chaveTop = l.eq.map(function (c) { return c.carta; }).sort().join(',') + '|' + l.eq[l.cap].carta;
        if (vistosTop[chaveTop]) return false;
        vistosTop[chaveTop] = 1;
        return true;
      }).slice(0, 20);
      var par = temAdversarios(melhor.eq);
      if (par) melhor.adv = { a: par[0].nome, b: par[1].nome, alt: semAdv && semAdv !== melhor ? semAdv : null };
      melhor.passa = new Uint8Array(SIMS);
      for (var k = 0; k < SIMS; k++) {
        var tot = 0;
        for (var t = 0; t < 5; t++) { var c = melhor.eq[t]; tot += c.base[k] * (c.bonus + (t === melhor.cap ? 0.5 : 0)); }
        melhor.passa[k] = tot >= alvo ? 1 : 0;
      }
    }
    return melhor;
  }

  // ---------- 5. texto ----------
  var resultados = [];
  for (var h = 0; h < HORIZONTES.length; h++) {
    estado('A procurar a melhor equipa: ' + HORIZONTES[h].nome.toLowerCase() + '...');
    await new Promise(function (r) { setTimeout(r, 20); });
    var rh = otimizar(HORIZONTES[h].horas, {});
    // a equipa de um periodo mais curto tambem serve no mais longo: so troca se a nova for claramente melhor
    var anterior = h > 0 ? resultados[h - 1] : null;
    if (anterior && (!rh || rh.p < anterior.p + 0.01)) rh = anterior;
    resultados.push(rh);
  }
  var validos = resultados.filter(Boolean);
  if (!validos.length) { render([['h2', 'Otimizador Arcade'], ['p', PAR_OBRIGATORIO ? 'Não há nenhuma equipa possível com jogos nos próximos dias: faltam jogadores ou um par do mesmo clube e do mesmo jogo (guarda-redes e defesa, médio e avançado, ou dois avançados).' : 'Não há jogadores suficientes com jogos nos próximos dias para formar uma equipa.']]); return; }
  var best = validos.reduce(function (a, b) { return b.p > a.p ? b : a; });
  var idx = resultados.indexOf(best);
  var limiarAtual = limiarDe(alvo);
  if (idx > 0 && resultados[0] && best.p - resultados[0].p < 0.02 &&
      !(limiarAtual !== null && resultados[0].p < limiarAtual && best.p >= limiarAtual)) idx = 0; // diferenca pequena: joga ja, salvo se so a opcao tardia chega ao limiar

  // plano de 4 vidas submetidas ao mesmo tempo, sem repetir cartas.
  // Cada vida nova e escolhida pelos cenarios em que as anteriores falham (diversifica jogos e equipas).
  estado('A preparar o plano para as 4 vidas...');
  await new Promise(function (r) { setTimeout(r, 20); });
  var plano = [resultados[idx]], usadas = {};
  var cobertos = new Uint8Array(SIMS);
  var hPlano = HORIZONTES[Math.max(idx, HORIZONTES.length - 2)].horas; // 3 dias e meio, ou sem filtro se for essa a recomendacao
  for (var v = 1; v < 4; v++) {
    var ant = plano[v - 1];
    ant.eq.forEach(function (c) { usadas[c.carta] = 1; });
    for (var k0 = 0; k0 < SIMS; k0++) if (ant.passa[k0]) cobertos[k0] = 1;
    var nx = otimizar(hPlano, usadas, cobertos);
    if (!nx) break;
    plano.push(nx);
  }
  var pelo1 = 0;
  for (var k = 0; k < SIMS; k++) { for (var j = 0; j < plano.length; j++) { if (plano[j].passa[k]) { pelo1++; break; } } }
  pelo1 /= SIMS;
  // alternativa: uma vida de cada vez, sempre com a melhor equipa (supoe equipas de qualidade parecida nas jornadas seguintes)
  var pSeq = 1 - Math.pow(1 - resultados[idx].p, 4);

  // segunda equipa, so para comparar: mesma janela de jogos, com as previsoes do SoProb
  var nSoprob = escolhidas.filter(function (c) { return c.sp; }).length, testeSoprob = null;
  if (nSoprob) {
    try {
      estado('A comparar com as previsões do SoProb...');
      await new Promise(function (r) { setTimeout(r, 20); });
      testeSoprob = comSoprob(function () {
        var eqN = resultados[idx], eqS = otimizar(HORIZONTES[idx].horas, {}), ok = 0;
        for (var k = 0; k < SIMS; k++) {
          var tot = 0;
          for (var t = 0; t < 5; t++) tot += eqN.eq[t].base[k] * (eqN.eq[t].bonus + (t === eqN.cap ? 0.5 : 0));
          if (tot >= alvo) ok++;
        }
        var pN = ok / SIMS;
        // a procura e aproximada: se a equipa normal for tao boa com estes dados, e essa que fica
        if (!eqS || eqS.p <= pN) eqS = { eq: eqN.eq, cap: eqN.cap, p: pN, media: eqN.eq.reduce(function (s, c, t) { return s + c.mb * (c.bonus + (t === eqN.cap ? 0.5 : 0)); }, 0) };
        return { pNormal: pN, res: eqS };
      });
    } catch (e) { testeSoprob = null; } // o teste nunca pode impedir a recomendacao
  }

  var blocos = [];
  var conselho = pelo1 >= pSeq - 0.03
    ? 'Conselho: submete as vidas todas já. Ganhas tempo e perdes pouca probabilidade.'
    : 'Conselho: joga uma vida de cada vez. As vidas 2 a 4 do plano são mais fracas, porque não podem repetir as melhores cartas. Volta a correr o otimizador antes de cada vida.';
  // decidir tarde, versao realista (teste tarde-realista de 16/12/2026): o prazo e o primeiro
  // jogo da equipa; a submissao so os onzes dos jogos que comecam logo a seguir estao confirmados.
  // Premio sequencial medido: cerca de +1 p.p. a 360, +2 a 400, 0 a 440 (nao os +7,8/+3,1/+1,0
  // do teste sem restricao de horas). Forcar alinhamento nao compensa; e so desempate.
  var eqRec = resultados[idx].eq;
  var todasConfirmadas = eqRec.every(function (c) { return c.g.start != null && c.g.start >= 9900; });
  var temposRec = eqRec.map(function (c) { return c.g.data.getTime(); });
  var primeiroJogo = Math.min.apply(null, temposRec);
  var ultimoJogo = Math.max.apply(null, temposRec);
  var dispersaoH = Math.round((ultimoJogo - primeiroJogo) / 3600000);
  var confirmaveis = eqRec.filter(function (c) { return c.g.data.getTime() <= primeiroJogo + 30 * 60000; }).length;
  var conselhoTarde = null;
  if (todasConfirmadas) conselhoTarde = 'Onzes confirmados nas cartas recomendadas.';
  else if (primeiroJogo - agora > 90 * 60000) {
    var premioTarde = { 360: 'cerca de +1 p.p.', 400: 'cerca de +2 p.p.', 440: 'cerca de 0 p.p.' }[alvo];
    conselhoTarde = 'Não submetas já: corre outra vez cerca de 1 hora antes do primeiro jogo (' +
      hora(new Date(primeiroJogo)) + '). Jogos dispersos por ' + dispersaoH + ' h; à submissão só ' +
      confirmaveis + ' de 5 cartas terão onze conhecido. Prémio realista de esperar: ' +
      (premioTarde || 'pequeno') + ' neste alvo. Se a equipa for só de jogos tardios, volta a correr no lote seguinte.';
  } else if (primeiroJogo - agora > 0) {
    conselhoTarde = 'Primeiro jogo às ' + hora(new Date(primeiroJogo)) +
      ': é o prazo de decisão desta equipa. Jogos dispersos por ' + dispersaoH + ' h; só ' +
      confirmaveis + ' de 5 cartas terão onze conhecido à submissão.';
  }
  // Pre-visualizacao oficial so quando o plantel e mostrado: abaixo do limiar nao se revela
  // nem se envia a equipa recomendada para validacao. Falha/demora nao bloqueia a recomendacao.
  var previewApi = null;
  var recOficialTexto = null;
  if (mostrarPlantel(alvo, resultados[idx].p)) {
    estado('A confirmar a equipa recomendada no Sorare...');
    var pedidosOficiais = await Promise.all([
      pedirPreviewOficial(client, q.variables.taskId, resultados[idx], 8000),
      pedirRecomendacaoOficial(client, q.variables.taskId, resultados[idx].eq, 8000)
    ]);
    previewApi = pedidosOficiais[0];
    recOficialTexto = pedidosOficiais[1];
  }
  blocos.push(['resumo', {
    alvo: alvo, p: resultados[idx].p, media: Math.round(resultados[idx].media), quando: HORIZONTES[idx].nome.toLowerCase(), eq: resultados[idx].eq, cap: resultados[idx].cap,
    pelo1: pelo1, pSeq: pSeq, nPlano: plano.length, conselho: conselho,
    res: resultados[idx], horizonteIdx: idx, conselhoTarde: conselhoTarde, confirmacoes: confirmacoesAuto,
    vidasApi: vidasApi, prazoApi: prazoApi, janelasApi: janelasApi,
    regrasApi: regrasApi, previewApi: previewApi,
    campanhaApi: campanhaApi, probOficialApi: probOficialApi, recOficialTexto: recOficialTexto,
    nSuspensas: Object.keys(excluidasSuspensao).length,
    nPresas: Object.keys(cartasPresasApi).length,
    resumoLineups: fusaoApi ? fusaoApi.resumo : null
  }]);
  if (bloqueado) blocos.push(['p', 'Aviso: a API do Sorare limitou os pedidos; parte dos dados veio da memória. Espera uns 10 minutos e volta a correr.']);
  if (semHist > slugs.length / 2) blocos.push(['p', 'Aviso: sem histórico de ' + semHist + ' jogadores; resultado menos fiável.']);
  if (!Object.keys(jogos).length) blocos.push(['p', 'Aviso: sem odds dos jogos; cálculo sem golos esperados.']);
  function chaveEq(res) { return res.eq.map(function (c) { return c.carta; }).sort().join(',') + '|' + res.eq[res.cap].carta; }
  var jaMostradas = {};
  for (var hh = 0; hh < HORIZONTES.length; hh++) {
    blocos.push(['h2', HORIZONTES[hh].nome]);
    var rr = resultados[hh];
    if (!rr) { blocos.push(['p', PAR_OBRIGATORIO ? 'Não há nenhuma equipa possível neste período: faltam jogadores ou um par do mesmo clube e do mesmo jogo.' : 'Não há jogadores suficientes com jogos neste período.']); continue; }
    blocos.push(['linha', pctLimiar(rr.p) + ' de passar · média ' + Math.round(rr.media)]);
    var ch = chaveEq(rr);
    if (jaMostradas[ch]) {
      blocos.push(['p', 'Mesma equipa da opção ' + jaMostradas[ch] + '.']);
      continue;
    }
    if (!mostrarPlantel(alvo, rr.p)) { blocos.push(['p', 'Abaixo do limiar — plantel escondido.']); continue; }
    jaMostradas[ch] = hh + 1;
    blocos.push(['equipa', rr, { tipo: 'horizonte' + (hh + 1), horizonteIdx: hh, nomeOpcao: HORIZONTES[hh].nome.toLowerCase() }]);
    if (rr.adv) {
      blocos.push(['p', SEM_ADVERSARIOS ? 'Aviso: ' + rr.adv.a + ' e ' + rr.adv.b + ' são adversários no mesmo jogo. Não havia nenhuma equipa possível sem adversários neste período.' :
        'Nota: ' + rr.adv.a + ' e ' + rr.adv.b + ' são adversários no mesmo jogo; a simulação já conta com isso.' +
        (rr.adv.alt ? ' Sem adversários: ' + pct(rr.adv.alt.p) + '.' : '')]);
    }
  }
  blocos.push(['h2', 'Várias vidas ao mesmo tempo (opcional)']);
  if (!mostrarPlantel(alvo, resultados[idx].p)) {
    blocos.push(['p', 'Abaixo do limiar — sem plano para construir ainda.']);
  } else {
    blocos.push(['p', 'Sem repetir cartas; a vida 1 é a opção ' + (idx + 1) + '. Uma vida de cada vez liberta as melhores cartas mais cedo.']);
    plano.forEach(function (e, n) {
      if (n === 0) return;
      blocos.push(['h3', 'Vida ' + (n + 1) + ' · ' + pct(e.p) + ' sozinha · +' + pct(e.ganho) + ' ao plano']);
      if (mostrarPlantel(alvo, e.p)) blocos.push(['equipa', e, { tipo: 'vida' + (n + 1), horizonteIdx: Math.max(idx, HORIZONTES.length - 2), nomeOpcao: 'vida ' + (n + 1) + ' do plano' }]);
      else blocos.push(['p', 'Abaixo do limiar — plantel escondido.']);
    });
  }
  var textosSp = [];
  if (!dadosSoprob) textosSp.push('Sem dados do SoProb das últimas 24 horas. Para comparar, usa o marcador SoProb na página Set Players e cola aqui os dados. A recomendação acima não depende disto.');
  else {
    textosSp.push('Dados copiados em ' + dataHora(dadosSoprob.t) + ': ' + nSoprob + ' de ' + escolhidas.length + ' jogadores analisados têm previsão do SoProb. É só um teste: a recomendação acima não muda.');
    if (testeSoprob) {
      var rSp = testeSoprob.res, rN = resultados[idx];
      textosSp.push('Equipa recomendada: ' + pctLimiar(rN.p) + ' de passar com os dados normais, ' + pctLimiar(testeSoprob.pNormal) + ' com os do SoProb.');
      if (chaveEq(rSp) === chaveEq(rN)) textosSp.push('O SoProb escolheria a mesma equipa e o mesmo capitão.');
      else if (mostrarPlantel(alvo, rN.p)) {
        var foraSp = rN.eq.filter(function (c) { return rSp.eq.indexOf(c) < 0; }), dentroSp = rSp.eq.filter(function (c) { return rN.eq.indexOf(c) < 0; });
        var nomesSp = function (l) { return l.map(function (c) { return c.nome; }).join(', '); };
        textosSp.push('Com o SoProb, a melhor equipa teria ' + pctLimiar(rSp.p) + ' de passar. ' +
          (dentroSp.length ? 'Entravam: ' + nomesSp(dentroSp) + '. Saíam: ' + nomesSp(foraSp) + '. ' : 'Os jogadores seriam os mesmos. ') + 'Capitão: ' + rSp.eq[rSp.cap].nome + '.');
      } else textosSp.push('O SoProb escolheria outra equipa, com ' + pctLimiar(rSp.p) + ' de passar. Plantel escondido, porque estás abaixo do limiar.');
      if (mostrarPlantel(alvo, rN.p)) rN.eq.forEach(function (c) {
        if (c.sp && c.sp.st !== null && Math.abs(c.sp.st / 100 - c.m.pTit) >= 0.3)
          textosSp.push('Titularidade a confirmar: ' + c.nome + ', SoProb ' + pct(c.sp.st / 100) + ', otimizador ' + pct(c.m.pTit) + '.');
      });
    }
  }
  blocos.push(['soprob', { textos: textosSp }]);
  var notasTexto = 'Simulação de 20 mil cenários por jogador, com as previsões e a titularidade do Sorare, o histórico dos últimos 10 jogos e os golos esperados das odds. «Na equipa» é o contributo médio de cada carta, já com risco de não ser titular, bónus e extra de capitão; somando as 5 obtém-se a média esperada. O capitão é o que dá maior probabilidade de passar. Detalhes no LEIA-ME do repositório.';
  if (regrasApi && regrasApi.titulos.length) {
    notasTexto += ' Regras oficiais: ' + regrasApi.titulos.join('; ') + '.';
  }
  blocos.push(['notas', notasTexto]);
  perguntasSubmissao.slice().reverse().forEach(function (sub) { blocos.unshift(['perguntaSubmissao', sub]); });
  window.__saoResultado = { resultados: resultados, plano: plano, pelo1: pelo1 };

  // ---------- 6. registo de previsoes (para comparar depois com o que aconteceu) ----------
  // Guarda no Chrome (localStorage, chave sao-registo) a ultima previsao feita antes de cada jogo, por jogador,
  // as equipas propostas e as 20 melhores candidatas da melhor opcao. Alem da probabilidade para o alvo atual,
  // cada equipa guardada leva as probabilidades simuladas para 400, 440 e 480, o desvio-padrao e os quantis
  // do total, para medir a calibracao na cauda mesmo quando o nivel jogado e outro.
  // Nao guarda nada da conta alem do nome das cartas e do bonus. Jogadores e equipas propostas ficam 60 dias;
  // as candidatas, que sao 20 por corrida e ocupam muito mais, ficam so 14 dias e das ultimas 10 corridas.
  var nRegisto = 0;
  try {
    var REG = 'sao-registo', agoraT = Date.now();
    var reg = JSON.parse(localStorage.getItem(REG) || '{"v":1,"jog":{},"eq":[]}');
    if (!reg.jog) reg.jog = {};
    if (!reg.eq) reg.eq = [];
    var limite = agoraT - 60 * 24 * 3600000;
    var limiteCand = agoraT - 14 * 24 * 3600000;
    Object.keys(reg.jog).forEach(function (k) { if (reg.jog[k].dj < limite) delete reg.jog[k]; });
    reg.eq = reg.eq.filter(function (e) { return e.t >= limite && !(e.tipo === 'candidata' && e.t < limiteCand); });
    // r1, quantisDist e distEquipa sao globais (partilhados com o registo de submissoes)
    var assinatura = function (e) {
      return e.eq.map(function (c) { return c.carta; }).sort().join(',') + '|' + e.eq[e.cap].carta;
    };
    var melhorReg = resultados[idx];
    var topReg = (melhorReg && melhorReg.top) || [];
    // quantis por jogador so para as cartas das equipas guardadas e do top 20: ordenar 20000 cenarios
    // por cada uma das ate cerca de 126 cartas escolhidas custaria varias centenas de milissegundos a mais
    // em cada corrida, e sao estas cartas que interessam para medir a cauda.
    var comQuantis = new Set();
    var juntaQuantis = function (e) { if (e) e.eq.forEach(function (c) { comQuantis.add(c); }); };
    juntaQuantis(melhorReg);
    plano.forEach(juntaQuantis);
    topReg.forEach(juntaQuantis);
    var guardaJogador = function (c) {
      var idj = String(c.g.id).replace('Game:', '');
      var minutos = Math.round((c.g.data.getTime() - agoraT) / 60000);
      var registoJog = { t: agoraT, jogo: idj, dj: c.g.data.getTime(), slug: c.slug, pos: c.pos, proj: c.g.proj,
        start: c.g.start == null ? null : c.g.start,
        pSorare: c.m.pSorare === null ? null : r1(c.m.pSorare),
        pTit: r1(c.m.pTit), pHist: c.m.pHist === null ? null : r1(c.m.pHist), nTitH: c.m.nTitH, pEntra: r1(c.m.pEntra), mu: r1(c.m.mu), media: r1(c.mb),
        dp: r1(Math.sqrt(c.vb)), minutosAteJogo: minutos, fase: minutos <= 90 ? 'perto-do-jogo' : 'antes',
        carta: c.carta, bonus: c.bonus, v: VERSAO };
      if (c.sp) registoJog.sp = { t: dadosSoprob.t, ps: c.sp.ps, q: c.sp.q, p7: c.sp.p7, p8: c.sp.p8, st: c.sp.st, ds: c.sp.ds };
      if (comQuantis.has(c)) registoJog.quantis = quantisDist(c.base);
      reg.jog[c.slug + '|' + idj] = registoJog;
    };
    escolhidas.forEach(guardaJogador);
    // outra carta do mesmo jogador pode ter substituido a entrada acima; as das equipas guardadas ficam por ultimo
    comQuantis.forEach(guardaJogador);
    var guardaEq = function (e, tipo, ordem) {
      if (!e) return;
      var dist = distEquipa(e);
      var registoEq = { t: agoraT, tipo: tipo, alvo: alvo, p: r1(e.p), ganho: r1(e.ganho == null ? e.p : e.ganho), media: r1(e.media),
        pAlvos: dist.pAlvos, dp: dist.dp, quantis: dist.quantis, v: VERSAO,
        cartas: cartasRegisto(e) };
      if (ordem) registoEq.ordem = ordem;
      if (tipo === 'melhor' && previewApi && !previewApi.indisponivel) {
        registoEq.preview = { valida: !!previewApi.valida,
          rewardMultiplier: previewApi.rewardMultiplier,
          bonusKeys: previewApi.bonusKeys || [] };
      }
      reg.eq.push(registoEq);
    };
    guardaEq(melhorReg, 'melhor');
    // par de comparacao da mesma corrida (mesmo t): a equipa que o SoProb escolheria, com as probabilidades do SoProb
    if (testeSoprob) comSoprob(function () {
      guardaEq(testeSoprob.res, 'soprob');
      var ult = reg.eq[reg.eq.length - 1];
      ult.pNormal = r1(testeSoprob.pNormal); ult.nSoprob = ult.cartas.length ? testeSoprob.res.eq.filter(function (c) { return c.sp; }).length : 0;
    });
    plano.forEach(function (e, n) { if (n > 0) guardaEq(e, 'vida' + (n + 1)); });
    // candidatas do top 20 sem repetir a melhor, que ja ficou guardada como proposta; a ordem mantem a posicao no top
    var sigMelhor = melhorReg ? assinatura(melhorReg) : null;
    topReg.forEach(function (e, n) { if (assinatura(e) !== sigMelhor) guardaEq(e, 'candidata', n + 1); });
    // retencao das candidatas: no maximo as ultimas 10 corridas (a de agora incluida)
    var corridasCand = [];
    reg.eq.forEach(function (e) { if (e.tipo === 'candidata' && corridasCand.indexOf(e.t) < 0) corridasCand.push(e.t); });
    corridasCand.sort(function (a, b) { return b - a; });
    var manterCand = {};
    corridasCand.slice(0, 10).forEach(function (t) { manterCand[t] = 1; });
    reg.eq = reg.eq.filter(function (e) { return e.tipo !== 'candidata' || manterCand[e.t]; });
    localStorage.setItem(REG, JSON.stringify(reg));
    nRegisto = Object.keys(reg.jog).length;
  } catch (e) { /* sem espaco no Chrome: segue sem registo */ }
  if (nRegisto) blocos.push(['registo', nRegisto]);
  render(blocos);
})();
