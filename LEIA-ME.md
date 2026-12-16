# Otimizador Arcade Sorare: estado em 16/12/2026 (versão 5.27)

- Versão 5.27 (16/12/2026), aprovada por Fabio («mete os dois»): prazo/janelas e equipas submetidas automáticos da API, no mesmo pedido aumentado do compositor e com o mesmo recuo automático para a query original se falhar. (1) **Prazo/janelas**: no fragmento `ThresholdPickerTask` pede `expiresAt` e `pickableDays(first:60, timeZone:"Europe/Lisbon"){nodes{date}}`; janelas até ao fim = clamp(1,14,ceil(dias restantes/3,5)) e mandam sobre o seletor guardado, como as vidas da v5.25; o resumo diz «Prazo lido do Sorare: expira em…, N dias elegíveis; janelas até ao fim: J.» Sem `expiresAt` futuro, nada muda. (2) **Equipas submetidas**: pede `taskLineups` (estado, pontuação, draft, cancelável sem perder vida até `freeCancelEndsAt`, cartas com capitão/bónus/pontos/jogo) e funde no `sao-submissoes`: drafts ignorados, identidade por hash do id da lineup (`apiHash`, nunca o id cru), casa com marca manual pela assinatura de cartas (passa a `confirmada-api` com `pontosApi`/`estadoApi`, sem duplicar), cria entrada `tipo:'api'`/`marcaFonte:'api'` quando não casa (hora de submissão desconhecida: `tMarca`/`tDescoberta` = descoberta), deduplica/atualiza por `apiHash` entre corridas e marca `anulada` se uma lineup registada aparecer `CANCELLED`. O resumo diz quantas equipas foram lidas por estado e até quando dá para cancelar sem perder a vida; o copiar registo inclui as entradas api sem mudança de formato. `CareerStep` não tem estes campos, por isso vão só no fragmento `ThresholdPickerTask`. Falta validar na conta real: semântica de `expiresAt`/`pickableDays`/`taskLineups` (drafts, estados, pontuação) e se o pedido aumentado continua a responder; se falhar, o recuo mantém o comportamento da v5.26.

- Versão 5.26 (16/12/2026): conselho de decidir tarde corrigido para a versão realista (teste `tarde-realista.txt`, objeção de Fabio: depois de um jogo começar não se substituem cartas). O prazo é o primeiro jogo da equipa; à submissão só os onzes dos jogos que começam logo a seguir estão confirmados. Prémio sequencial medido ≈ +1/+2/0 p.p. a 360/400/440, não os +7,8/+3,1/+1,0 do teste sem restrição de horas. O resumo passa a dizer a hora do primeiro jogo, a dispersão em horas e quantas das 5 cartas terão onze conhecido, e aconselha correr de novo ~1 h antes do primeiro jogo / no lote seguinte se a equipa for só de jogos tardios. Forçar alinhamento não compensa (medido); é só desempate.

- Versão 5.25 (16/12/2026), a pedido de Fabio: o marcador passa a pedir as vidas da tarefa na mesma query do compositor (`remainingLineupsCount`, `maxLineupsCount`, `pendingLineupsCount`, `lockedLineupsCount`, fragmentos em `ThresholdPickerTask`/`CareerStep` do esquema público da API GraphQL), clonando a AST da query da página. Se o pedido aumentado falhar, recua automaticamente para a query original e as vidas voltam ao seletor manual/contagem de submissões. Quando a API responde, o seletor de vidas fica preenchido com as restantes reais e o resumo diz «Vidas lidas do Sorare: N restantes…». Sem credenciais nem chaves: corre na sessão autenticada da página. Falta validar na conta real; se não funcionar, retroceder para a 5.24.

- Versão 5.24 (16/12/2026), aprovada por Fabio («implementar todos»): três mudanças de decisão, sem tocar no modelo de pontos. (1) **Limiares adaptativos**: base 30/15/6/2 % nos alvos 360/400/440/480 (440/480 baixam de 8/3 %, teste de campanha com 20.000 campanhas: com coleção forte o ótimo a 440 anda pelos 5–6 % e a 480 pelos 1,5–2 %), multiplicada por vidas restantes (4: ×0,6; 3: ×0,85; 2: ×1,15; 1: ×1,5) e por folga de prazo (folga = janelas até ao fim − vidas; ≥5: ×1,25; 3–4: ×1; 2: ×0,75; 1: ×0,5; ≤0: limiar 0, última oportunidade). A política adaptativa ganhou em todos os cenários e prazos do teste (ex.: coleção forte +15 %, prazo 10, campanha completa 2,00 % → 2,63 %). Vidas/janelas escolhem-se em dois selects no resumo e ficam em `sao-politica`; sem política guardada para o alvo, as vidas por omissão vêm das submissões registadas. O plantel continua escondido abaixo do limiar adaptativo em todo o painel. (2) **Decidir tarde**: se a equipa recomendada tiver cartas sem onze confirmado e o primeiro jogo for daqui a mais de 90 minutos, o resumo aconselha esperar pelos onzes e voltar a correr (prémio medido: +7,8 p.p. a 360, +3,1 a 400, +1,0 a 440; entre equipas equivalentes, preferir jogos tardios); com onzes confirmados, diz isso. Sem mudança à escolha de horizonte. (3) **Registo da equipa submetida** (desenho em `registo-submetida.md`): marca de um toque antes de construir — botão principal no resumo (abaixo do limiar: «Submeti mesmo assim…», sem revelar o plantel), «Submeti outra equipa» e «Submeti esta equipa» depois de cada equipa mostrada — com confirmação em `role=status`, desfazer no mesmo botão e idempotência na mesma corrida. Guarda em chave separada `sao-submissoes` (~0,9 KB/submissão, anuladas 30 dias e restantes 365), com limiar vigente, vidas/janelas, distribuição da equipa e cartas com slug da carta; a vida é inferida por contagem do hash da tarefa (FNV-1a, nunca o `taskId` cru). Na corrida seguinte, se as cartas marcadas desapareceram do pool com jogos futuros, confirma automaticamente e diz no resumo; se continuam livres, pergunta uma vez. «Copiar registo» passa a copiar `{v:2, jog, eq, sub}` e as entradas de `eq` ganham `cartas[].carta`. Falta validar na página real a semântica de `includeUsed` (submeter e correr outra vez) e confirmar «Otimizador Arcade 5.24» no painel.

- Versão 5.23 (16/12/2026), aprovada por Fabio: modelo do suplente novo. A probabilidade de entrar se não for titular passa do prior fixo de 0,35 para uma logística afinada no replay (teste/suplente.js; 31.510 candidatos, validação com 7.202 não titulares: Brier 0,1322 → 0,1178; no registo real 0,1856 → 0,1538), com taxas de entrada históricas, convocatória recente, projeção, pTit e posição, e teto de 0,02 para guarda-redes (previstos a entrar 11,1% das vezes, entraram 0,1%). Dispersão da parte geral do suplente estreitada com sdAAs × 0,85 (CRPS dos pontos de quem entra 5,393 → 5,359 na validação; a média já estava certa, 39,3 contra 39,5). Em equipas do replay a variante mudou ~1/3 das escolhas sem ganho consistente de passagens: o ganho é de calibração e valorização. No mesmo dia, o teste de procura alargada (listas 6/10, 1.200 candidatas, trocas locais; 850 coleções) mostrou que a procura atual está saturada e nada mudou aí.

- Versão 5.22 (16/12/2026), aprovada por Fabio depois da análise do registo de previsões que ele enviou (610 previsões, 428 com resultado) e do replay histórico (888 jogos, 11.667 titularidades): (1) peso da probabilidade de titular do Sorare de 50% para 75% — a titularidade estava subestimada (66% previsto, 72% real); Brier 0,122 a 50%, 0,114 a 75%, 0,111 a 100% em 360 casos do registo (o replay não testa isto: a API pública devolve a probabilidade do Sorare a null); (2) soma dos defesas de +2 para +1 — ganha no replay nos dois períodos (CRPS global −0,007 no treino, −0,012 na validação) e na direção do registo, onde o viés dos defesas titulares era +5,6 mas no replay só +0,75, por isso a descida é de 1 ponto e não maior. Dispersão e cauda ficaram como estavam: erros padronizados com desvio 0,905 e PIT 0,491 no registo, sem sinal de cauda subestimada a 400/440/480.

- Versão 5.21 (16/12/2026), a pedido de Fabio: quarta opção «Sem filtro de dias», com todos os jogos elegíveis das cartas (antes a leitura cortava aos 3 dias e meio), mostrando a percentagem de passar o nível atual e as cartas recomendadas — escondidas abaixo do limiar, como nas outras opções (escolha dele). Cada opção passa a mostrar sempre a percentagem e a média, mesmo quando a equipa é a mesma da opção anterior. Se a opção sem filtro for a única a chegar ao limiar, a recomendação do resumo passa a ser ela; o plano de várias vidas mantém o horizonte de 3 dias e meio, salvo se a recomendação for a opção sem filtro. Nota: jogos mais distantes têm titularidade e odds menos fiáveis, por isso a percentagem dessa opção é mais incerta.

- Versão 5.20 (16/12/2026): em cada carta, a pontuação prevista na equipa passa a número grande (36 px, dourado) por baixo do jogo, com a percentagem extra ao lado em etiqueta («+10 % bónus», «sem bónus» ou, no capitão, também «capitão +50 %») e o rótulo «pontos previstos na equipa» por baixo. A linha «Na equipa» da lista e a etiqueta de bónus sobre a imagem saem, para não duplicar. O número é o mesmo contributo médio de antes (risco de não ser titular, bónus e extra de capitão incluídos).

- Versão 5.19 (16/12/2026): limpeza visual e de texto do painel, a pedido do utilizador. Resumo com probabilidade a uma casa decimal e uma linha de meta (média e horizonte); avisos de limiar, capitão, adversários, plano de vidas e registo encurtados; caixa de capitão repetida em cada equipa removida (fica no resumo e na carta); cada carta passa de 7 para 4 linhas (Na equipa, Titular, Se titular, Baliza a zeros/Golo ou assist.), sem linha de bónus repetida, histórico nem golos esperados; nota de cálculo de um parágrafo enorme para três frases. Visual: fundo liso sem gradientes, títulos de secção pequenos em maiúsculas douradas, imagens das cartas com altura limitada (132 px) em vez do formato inteiro da carta, grelha mais compacta. Sem alteração ao modelo, à procura nem aos limiares.

- Versão 5.18 (16/12/2026): abaixo do limiar de submissão, o plantel fica escondido no painel — sem cartas, sem capitão sugerido, sem nota de adversários e sem plano de vidas; só a probabilidade, o aviso «Não submeter ainda» e a indicação de esperar. O plantel só aparece quando chega ao limiar, para ser construído. No plano de várias vidas, cada vida abaixo do limiar também fica escondida. O registo de previsões continua a guardar as equipas internamente para calibração. Sem alteração ao modelo nem à procura.

- Versão 5.17 (16/12/2026): aviso de limiar de submissão no painel, decidido pelo utilizador. Abaixo de 30 % no nível 3 (alvo 360), 15 % no nível 4 (400), 8 % no nível 5 (440) ou 3 % no nível 6 (480), o resumo diz «Não submeter ainda», cada opção assinala o limiar e o plano de vidas é marcado como só diagnóstico. Acima do limiar, o resumo confirma que a equipa pode ser submetida. A escolha da opção recomendada já não desce para um horizonte mais curto abaixo do limiar quando um horizonte mais longo o alcança. Sem alteração ao modelo nem à procura de equipas.

- Versão 5.16 (13/12/2026): regra do par desligada (PAR_OBRIGATORIO = false), a pedido do utilizador, depois do teste abaixo.

- Versão 5.15 (13/12/2026): regra pedida pelo utilizador, cada equipa tem pelo menos um par do mesmo clube e do mesmo jogo: guarda-redes e defesa, médio e avançado, ou dois avançados (o extra conta quando é médio ou avançado). Dois defesas ou dois médios do mesmo clube não contam. Constante PAR_OBRIGATORIO no código (true). A procura parte dos 15 melhores pares de cada tipo (soma do contributo médio com bónus) e preenche os outros 3 lugares com as listas dos melhores; aplica-se às 3 opções e às vidas do plano. O painel diz qual é o par em cada equipa; se não houver par possível, diz isso. Testado com cartas fictícias (com pares, sem pares possíveis e com 40 cartas por posição, cerca de 10 segundos). Medido a 13/12/2026 com teste/par.js (450 coleções, só titulares, sem bónus), frequência real de passar sem regra contra com regra: 260: 91,3 contra 88,8 %; 300: 71,8 contra 66,8 % (na mesma coleção, só sem regra passou 49 vezes, só com regra 28); 360: 26,7 contra 24,7 %; 400: 8,7 contra 8,1 %; 440: 0,7 contra 1,3 % (3 casos contra 0, amostra pequena); 480: 0,2 contra 0,2 %. A regra não facilita: piora nos níveis até 400 e é indiferente nos mais altos. Sem regra, o otimizador já escolhe equipas com par quando compensa (30 a 39 % das vezes nos alvos de 360 a 480), porque a simulação conta com a ligação entre colegas.

- Marcador automático (13/12/2026): ver carregador.js. Testado num navegador com uma página falsa do Sorare em três casos: sem restrições (corre a versão do GitHub), com o código de fora bloqueado (mostra o aviso) e com eval bloqueado mas jsDelivr permitido (corre pela alternativa). Falta testar no Sorare verdadeiro, no Mac.

- Versão 5.14 (13/12/2026): só aspeto do painel. Os valores das linhas de cada carta voltaram a ser visíveis (antes ficavam escondidos por falta de espaço), "Na equipa" em destaque, sugestão de capitão em caixa, notas e avisos em caixa, probabilidade de cada opção em etiqueta, barra de probabilidade no resumo (escondida do VoiceOver), cartas em grelha que se ajusta à largura e alvos de toque de 44 pixels. Estrutura, títulos, ordem e textos lidos pelo VoiceOver iguais (verificado na árvore de acessibilidade). Contraste de todas as cores acima de 7 para 1 (nível AAA). Com alto contraste do sistema, as caixas ganham contorno.

- Versão 5.13 (12/12/2026): correção da pré-seleção. Numa corrida real, um titular confirmado com projeção 58 ficou fora do corte de 36 por posição porque a probabilidade de titularidade ainda estava desatualizada nos dados lidos. Agora as cartas repetidas do mesmo jogador e jogo contam uma só vez (fica a de maior bónus), o limite sobe para 60 por posição (30 guarda-redes) e jogadores com projeção ≥ 55 entram sempre na simulação.

- Versão 5.12 (12/12/2026): correção de calibração medida em replay histórico completo (1.920 equipas, alvos 360-480): a projeção do Sorare passa a entrar também na probabilidade de titular (logística sobre o pHist) e a âncora da média (`soma`) sobe +1 em todas as posições. Frequência real de passar +0,5 pp no treino e +1,0 pp na validação; viés de -12,6 para -4,1 pontos. Confirmar com o registo de previsões reais antes de subir mais a âncora.


## O que é
Marcador do Chrome que corre no compositor de equipa de um nível do Arcade do Sorare (tabuleiro Divination, alvos 260, 300, 360, 400, 440, 480; 4 vidas por nível; o set acaba por volta de 5/1/2027). Lê as cartas elegíveis através do cliente Apollo da própria página (window.__APOLLO_CLIENT__), vai buscar histórico e odds à API pública do Sorare sem credenciais, simula 20 mil cenários e escolhe a equipa e o capitão com maior probabilidade de passar o alvo. Também propõe um plano de 4 vidas sem repetir cartas.

## Ficheiros (repositório GitHub Sorare-set-, cópia de Documentos/sorare-arcade)
- otimizador-arcade.js: código fonte do otimizador. É o único que se edita.
- modelo-pagina.html: página de instalação, com o marcador nos sítios __BOOKMARKLET__.
- construir.js: node construir.js gera compacto.js, bookmarklet.txt, bookmarklet-auto.txt e index.html a partir dos anteriores.
- carregador.js: marcador que se atualiza sozinho (em teste). De cada vez que é aberto, descarrega compacto.js do ramo main do GitHub (raw.githubusercontent.com, que permite pedidos de qualquer site) e corre-o. Se o Sorare bloquear, tenta o mesmo ficheiro pelo jsDelivr (pode ter até 12 horas de atraso; não verificado daqui, a rede deste ambiente não o permite) e, se falhar, mostra um aviso para usar o marcador normal. Importante: o compacto.js do ramo main tem de estar sempre construído e funcional, porque passa a correr logo na página do Sorare.
- teste/api.js: cliente da API pública, sem autenticação, com ritmo controlado (1 pedido a cada 2,3 segundos, no máximo 120 em 5 minutos; se a API recusar, espera 10 minutos e retoma).
- teste/recolher.js: node teste/recolher.js recolhe os jogos terminados das 5 grandes ligas (e das taças europeias desses clubes) desde 1 de agosto. Guarda dados/clubes.json, dados/lista-jogos.json e um ficheiro por jogo em dados/jogos. Se parar, volta a correr e retoma onde ficou.
- teste/modelo.js: cópia fiel do modelo de titular do otimizador, com os parâmetros abertos para o teste.
- teste/avaliar.js: node teste/avaliar.js faz o teste histórico e a afinação sobre os dados guardados. Escreve dados/resultado-teste.json.
- teste/equipas.js: node teste/equipas.js faz o teste ao nível da equipa (probabilidade de passar o alvo). Escreve dados/resultado-equipas.json.
- teste/adversarios.js: node teste/adversarios.js compara a ligação real e a do modelo entre jogadores do mesmo jogo (colegas e adversários, por pares de posições). Aceita uma variante em JSON, por exemplo node teste/adversarios.js '{"kWgc":1.5}'.
- teste/titular.js: node teste/titular.js compara formas de prever se um jogador é titular a partir dos 10 jogos anteriores (todos os jogos, ou só os jogos em que foi convocado). Escreve dados/resultado-titular.json.
- teste/dia.js: node teste/dia.js 2026-12-12 analisa um dia de jogos (titular previsto pelo histórico, pontuação dos titulares, equipa de 5 escolhida contra a melhor possível). Escreve dados/resultado-dia-<data>.json.
- teste/par.js: COLECOES=25 node teste/par.js mede se a regra do par ajuda a passar os níveis (escolha por probabilidade simulada, com e sem regra, nas mesmas coleções). Escreve dados/resultado-par.json.
- teste/regras.js: COLECOES=25 MULT=3 node teste/regras.js compara regras conservadoras (titular mínimo, capitão seguro, sem adversários, jogos diferentes, mais dispersão, maior média) com a escolha sem regra, contando o risco de não jogar. Escreve dados/resultado-regras.json.
- teste/confirmar.js: efeito de cada mudança afinada nos jogos de validação.
- teste/registo.js: compara o registo de previsões do marcador com o que aconteceu (ver Registo de previsões).
- antigo/: backtest.js, recolha-suave.js e avaliacao2.js, as versões antigas que corriam na consola do Sorare. Já não são precisas.

## Como correr o teste no Mac
- Precisa do Node 18 ou mais recente (no Terminal: node --version).
- Na pasta do projeto: node teste/recolher.js (a primeira vez demora cerca de 1 hora; depois só pede os jogos novos) e depois node teste/avaliar.js (cerca de 2 minutos).
- Nota: no servidor do Claude Code na nuvem é preciso pôr NODE_USE_ENV_PROXY=1 antes do comando, por causa do proxy. No Mac não.

## Regras de segurança
- Nunca capturar tokens, cabeçalhos de autenticação ou credenciais do Sorare. Só a página (Apollo) e a API pública https://api.sorare.com/graphql sem autenticação.
- O otimizador só lê. Não submete equipas.

## Factos da API pública
- Um pedido por jogo traz todos os jogadores desse jogo: football { game(id) { playerGameScores { score projectedScore ... on PlayerGameScore { decisiveScore detailedScore } anyPlayer { slug ... on Player { position } } anyPlayerGameStats { ... on PlayerGameStats { minsPlayed gameStarted anyTeam } } } } }. Complexidade cerca de 470, por isso só cabe 1 jogo por pedido.
- Lista de jogos: football { club(slug) { latestGames(first:20, after) } }. Clubes de uma liga: football { competition(slug) { clubs } }.
- A probabilidade de titular (footballPlayingStatusOdds) vem sempre a null na API pública, mesmo nos jogos por começar. Só a página com sessão iniciada a mostra. Por isso o registo de previsões é feito pelo marcador.
- Introspeção do esquema desativada; as mensagens de erro sugerem nomes de campos.
- Limite de complexidade 500 por pedido. Campos raiz duplicados não são permitidos.
- Histórico: `players(slugs:[um]) { so5Scores(last:10) {...} }`, um jogador por pedido, máximo 10 jogos. Para mais jogos: `anyPlayer(slug) { ... on Player { allSo5Scores(first:10, after) } }` em blocos de 10.
- Odds: `football { g0: game(id:"uuid") {...} g1: ... }`, até 40 jogos por pedido. Jogos passados mantêm projectedScore e cleanSheetOdds da altura. A probabilidade de titular histórica vem a null.
- Cerca de 170 pedidos em 5 minutos provocam bloqueio de 5 a 10 minutos.

## Modelo (resumo)
- Pontuação = parte decisiva (escada: 35 base; 60 com 1 ação positiva; +10 por cada outra; 15, 5, 0 com negativas) + parte geral. Com decisiva acima de 0, a parte geral negativa conta 0. Limite 0 a 100.
- Golos da equipa: Poisson com lambda = -ln(min(0,85, max(0,03, 0,95 / odd de baliza a zeros do adversário))).
- Golos e assistências do jogador: partes binomiais dos golos da equipa, com taxa por 90 minutos que mistura o real (peso 0,35) com remates à baliza, grandes oportunidades e passes para remate, encolhida para valores de posição com peso de 450 minutos.
- Mistura titular, suplente e não joga. Média do titular = previsão do Sorare + soma por posição + inclin x (previsão - 50).

## Afinação da versão 5.2 (teste em Node de 11/12/2026)
- Dados: 840 jogos terminados das 5 grandes ligas e das taças europeias desses clubes, de 15/8 a 10/12/2026, recolhidos em 40 minutos com 967 pedidos, sem bloqueios. 10614 titularidades avaliadas (com previsão do Sorare, odds e pelo menos 6 jogos anteriores), de 4/9 a 10/12.
- Separação no tempo: afinação com as 6899 mais antigas (até 21/11), confirmação com as 3715 mais recentes (validação).
- Validação, CRPS (menor é melhor): só previsão do Sorare com desvio 18: 10,456. Versão 5.1: 10,704, viés +4,0. Versão 5.2: 10,302, viés -1,0, cobertura 10-90 de 79 %. Brier a 70 pontos de 0,1425 para 0,1369.
- Só previsões de 50 ou mais (os jogadores que o otimizador escolhe), validação: 5.1 CRPS 11,364 e viés +5,5; 5.2 CRPS 10,760.
- Revalidação da correção por posição da 5.1: falhou. Com todos os titulares, a 5.1 prevê pontos a mais (viés +4,3: GR +5,8, DEF +4,4, MED +4,8, AV +2,9). Sem correção, o viés é GR +1,0, DEF -1,8, MED -2,6, AV -2,6. A correção de +6 do teste antigo vinha provavelmente da amostra (só as cartas com melhor média e só 1361 jogos; em setembro os titulares pontuaram 7 acima da previsão, depois só 1 a 2).
- Parâmetros 5.2: soma GR -2, DEF 1, MED 2, AV 2; inclin -0,2 (as previsões altas ficam acima do real); escDisp 1,0; golosComuns 0,85; pesoReal 0,35 e kPasse 0,12 sem mudança.
- Efeito de cada mudança na validação (quanto piora se for retirada): correção por posição 0,429; inclin 0,048; escDisp 0,029. pesoReal 0,2 só melhorava 0,014 e piorava ligeiramente nas previsões de 50 ou mais; kPasse 0,08 não melhorava. Estes dois ficaram como estavam.
- Correlação real entre colegas do mesmo jogo (resíduos): 0,125 em 52425 pares. Modelo: golosComuns 0,7 dá 0,086; 0,85 dá 0,131; 1 dá 0,176. Escolhido 0,85.
- Para repetir: node teste/recolher.js, node teste/avaliar.js, node teste/confirmar.js. Os resultados ficam em dados/resultado-teste.json.

## Teste de equipas e versão 5.3 (11/12/2026)
- Método (teste/equipas.js): janelas de 3 dias e meio; em cada uma, 25 coleções sorteadas de titulares (8 GR, 15 DEF, 15 MED, 12 AV); cada versão escolhe a sua melhor equipa pela média prevista (GR, DEF, MED, AV e extra, capitão +50 %, bónus 1). Simulação conjunta com golos partilhados. Compara a probabilidade prevista de passar 260, 300, 340 e 380 pontos com o resultado. 425 equipas, 125 na validação (depois de 21/11). Só titulares: não mede a probabilidade de titular.
- Versão 5.1: muito otimista. Equipa prevista 40 pontos acima do real; quando dizia 40 %, passava 14 %. Brier na validação 0,2397.
- Versão 5.2: bem calibrada no meio (diz 39 %, passa 43 %; diz 77 %, passa 78 %). Brier na validação 0,1874. Defeito: noites más mais frequentes do que o previsto (16 a 20 % dos resultados nos 10 % mais baixos); quando dizia 95 % ou mais, passava 81 %.
- Causa encontrada: os guarda-redes escolhidos (os de maior previsão) ficavam 6,4 pontos abaixo do previsto. Real menos previsão nos guarda-redes: +10 com previsão 35, +0,4 com 45, -1,9 com 50, -5 com 55 ou mais. Nas outras posições o efeito é pequeno.
- Versão 5.3: inclin por posição, GR -0,6 e restantes -0,2. Validação: Brier das equipas 0,1874 para 0,1763; CRPS dos jogadores 10,302 para 10,290; excesso nos guarda-redes escolhidos de 6,4 para 2,6.
- Testado e não aplicado: inclin afinado para cada posição (DEF -0,1, MED e AV -0,3) era pior nas equipas da validação (0,1816); escDisp 1,1 melhorava o período todo mas piorava a validação (0,1778); 1,2 piorava mais.
- Verificado: não há ligação entre jogadores de jogos diferentes na mesma janela (correlação -0,003); adversários no mesmo jogo têm -0,116, que o modelo já reproduz pelos golos partilhados. Titulares que saem antes dos 45 minutos são só 1,2 %.
- Sobra: as equipas variam cerca de 12 a 19 % mais do que o modelo diz (desvio dos erros padronizados 1,12 no total, 1,19 na validação). As probabilidades muito altas (acima de 90 %) e muito baixas devem ser lidas com alguma margem.

## Adversários na mesma equipa e versão 5.7
- O otimizador não proíbe adversários (cartas do mesmo jogo, equipas diferentes). A simulação conta com a ligação negativa pelos golos partilhados.
- Correlação dos resíduos entre adversários (real contra modelo 5.3): atacante e GR -0,19 contra -0,18; atacante e defesa -0,16 contra -0,07; atacantes -0,11 contra -0,05; defesas -0,08 contra -0,06; defesa e GR -0,04 contra -0,08. O modelo acertava no caso GR e subestimava nos jogadores de campo; corrigido na versão 5.8.
- Versão 5.7: quando a equipa sugerida tem adversários, o painel avisa e mostra a melhor equipa sem adversários entre as candidatas, com a probabilidade de passar e o capitão.
- No ecrã de capitão do Sorare, o número no hexágono é a média dos últimos 10 jogos, não a previsão do Sorare. O otimizador usa a previsão (projectedScore), que esse ecrã não mostra.

## Regras conservadoras para os níveis 3 e 4 (13/12/2026, teste/regras.js)
- 425 coleções grandes (24 GR, 45 DEF, 45 MED, 36 AV) tiradas de todos os jogadores com previsão, titulares ou não; quem não jogou conta 0; titular pela fórmula do histórico (sem a probabilidade do Sorare, que não existe para jogos passados); cartas sem bónus.
- Frequência real de passar, sem regra: 300: 48,7 %; 360: 16,2 %; 400: 7,3 %; 440: 1,4 %.
- Nenhuma regra melhora de forma clara. Todos com titular de 75 % ou mais piora (360: 12,9 %, só a regra passou 4 vezes contra 18; 400: 5,2 %, 4 contra 13). Titular de 60 % ou mais, capitão com 80 % ou mais, sem adversários, no máximo 2 do mesmo jogo e todos de jogos diferentes ficam iguais dentro do ruído (diferenças de 0 a 2 casos). Mais dispersão na simulação e maior média pioram um pouco.
- Nota de calibração: neste teste o modelo foi pessimista na cauda (360: previsto 12,5 %, real 16,2 %; 400: 3,4 contra 7,3 %), o que confirma que as equipas variam mais do que o modelo diz; mas escolher com mais dispersão não melhorou as escolhas.
- Conclusão: a escolha pela maior probabilidade simulada, sem regras extra, é a melhor das testadas.
- Correção dos favoritos (kDif, 13/12/2026): os resíduos mostram que jogadores de equipas favoritas pontuam acima do previsto. Testei somar à média kDif vezes (golos esperados a favor menos contra), com GR 0, DEF 1,5, MED 2,5, AV 2 (teste/modelo.js, th.kDif). Período todo (425 coleções): 300: 51,5 contra 48,7 %; 360: 17,6 contra 17,4 %; 400: 5,2 contra 5,9 %; 440: 2,1 contra 0,9 %. Validação desde 21/11 (360 coleções): 300: 47,2 contra 53,3 %; 360: 18,6 contra 21,7 % (23 contra 34); 400: 6,9 contra 6,1 % (13 contra 10); 440: 1,4 contra 0,6 %. Não melhora nos níveis 3 e 4 de forma consistente: não aplicada.

## Análise do dia 12/12/2026 (teste/dia.js)
- 21 jogos, 1279 jogadores com previsão do Sorare, 461 titulares.
- Titular pelo histórico (5.10): Brier 0,117, calibrado (previsto 86 %, titulares 84 %; previsto 7 %, titulares 4 %). Surpresas nos dois sentidos: 64 previstos com 70 % ou mais não foram titulares (vários não convocados, provavelmente lesões de última hora) e 53 com 30 % ou menos foram (Zagadou 1 %, fez 77; Abdoul Koné 10 %).
- Abdoul Koné foi titular (63 minutos), como dizia o Sorare (90 %), e fez 33 pontos para uma previsão de 57.
- Pontuação dos titulares: erro médio absoluto Sorare 14,8, modelo 14,9; previsto menos real Sorare -1,9, modelo -0,2. As melhores pontuações (perto de 100) tinham previsões de 47 a 63: não eram previsíveis.
- Equipa de 5 com todos os jogadores do dia: só pela previsão do Sorare, sem olhar à titularidade, 181 pontos (escolhia suplentes como o GR Patouillet e Lamine Yamal, que não jogaram); com a probabilidade de titular, 471; melhor possível a posteriori, 547.
- Conclusão: a probabilidade de titular é o que mais decide. O Sorare acerta casos que o histórico não vê (notícias), o histórico acerta casos que o Sorare exagera. Um só dia: não serve para afinar.

## Banco ou não convocado e versão 5.10 (12/12/2026)
- Na API, minsPlayed 0 quer dizer banco sem jogar; minsPlayed vazio quer dizer não convocado (lesão, castigo ou opção). Exemplo verificado: Bournemouth num jogo da Liga Europa, 16 jogaram, 7 com 0 minutos (os 23 convocados), 9 sem valor.
- teste/recolher.js passou a guardar o campo cv (convocado) e a versão do formato (v: 2); recolha refeita a 12/12/2026: 844 jogos, 966 pedidos, 40 minutos, 0 falhas. As listas de jogos passam a ser atualizadas uma vez por dia.
- Teste (scratch, depois teste/titular.js): 17171 casos, treino 65 % e validação 35 % por data, Brier na validação.
  - Contar todos os jogos (5.9): 0,1404 em todos; 0,1678 nos convocados; 0,1823 nos convocados com faltas de convocatória nos 10 anteriores.
  - Só jogos convocado, sem mais nada: 0,1471; 0,1689; 0,1727. Melhor só para quem teve faltas.
  - O que mais pesa são os últimos jogos. Regressão logística com titular em quantos dos 10, proporção de titular nos jogos convocado, convocado em quantos, titular e convocado nos 3 últimos e convocado no último: 0,1246; 0,1572; 0,1634. Calibrada (por exemplo, previsto 0,82, real 0,82).
- Versão 5.10: a parte do histórico na probabilidade de titular usa essa fórmula (titHist, coeficientes TIT_COEF). Continua misturada a 50 % com a do Sorare. Exemplos: convocado em todos e nunca titular, 13 %; 5 jogos não convocado e titular em todos os outros, 85 %; Abdoul Koné antes de 12/12, 10 %.
- Os históricos guardados no Chrome mudaram de chave (sao-hist2), porque os antigos não tinham a convocatória.

## Probabilidade de titular e versão 5.9 (11/12/2026)
- Caso real: Abdoul Koné (RB Leipzig) foi sugerido com 90 % de titular segundo o Sorare, mas nos dados foi titular em 0 dos últimos 10 jogos e jogou só 2 (3 e 17 minutos). Até à 5.8 o otimizador usava a probabilidade do Sorare sem a confrontar com o histórico.
- A média do hexágono do Sorare (lastTenPlayedSo5AverageScore) só conta os jogos em que o jogador entrou: confirmado na API com 6 jogadores (Pépé 52 no Sorare, 26 contando os 5 jogos sem jogar). O otimizador não usa essa média para prever, só como recurso quando falta a previsão do Sorare.
- Medido nos jogos guardados (todos os jogadores com 10 jogos anteriores): titular no jogo seguinte conforme o número de jogos como titular nos 10 anteriores, de 0 a 10: 3, 19, 27, 33, 42, 47, 58, 65, 72, 79, 90 %. Tabela TIT_HIST no código.
- Versão 5.9: probabilidade de titular = 50 % a do Sorare + 50 % a do histórico (PESO_SORARE). Se o Sorare der 99 % ou mais (normalmente o onze já saiu), usa a do Sorare. Sem histórico detalhado, usa a do Sorare.
- O peso de 50 % NÃO está medido: a API pública não dá as probabilidades antigas do Sorare. O registo de previsões passa a guardar pHist e nTitH, e node teste/registo.js mostra o Brier com pesos 0, 25, 50, 75 e 100 % quando houver pelo menos 30 casos. Afinar PESO_SORARE com isso.
- Painel: cada carta mostra "Últimos 10 jogos: jogou N, titular em M" e um aviso quando o Sorare dá pelo menos 30 pontos percentuais a mais do que o histórico.

## Ligação entre jogadores do mesmo jogo e versão 5.8 (11/12/2026, teste/adversarios.js)
- Medida em todos os pares de titulares do mesmo jogo, por posições. O modelo 5.3 subestimava a ligação pelos golos sofridos, também entre colegas: GR e defesa da mesma equipa 0,31 real contra 0,14; defesas da mesma equipa 0,20 contra 0,08; defesa e avançado adversários -0,20 contra -0,10.
- Correção: o efeito dos golos sofridos na parte geral passa a ser multiplicado por posição (kWgc): GR 1,6, defesas 2, médios 2, avançados 1. A dispersão de cada jogador fica igual (a parte individual baixa na mesma medida), e a média também.
- Afinado só no treino (erro pesado de 6,38 para 0,95). Na validação, que não entrou na afinação, o erro desceu de 1,92 para 1,29. Na validação, defesas e médios passaram um pouco do real (defesas colegas 0,23 contra 0,17), por isso o valor 2 pode estar ligeiramente alto.
- Efeito nos outros testes: CRPS por jogador na validação igual (10,288 para 10,287). Teste de equipas, média de 6 sementes na validação: Brier 0,1589 para 0,1613, diferença dentro da variação entre sementes; desvio dos erros padronizados 1,032 para 1,023. Separado por equipas com adversários, com colegas do mesmo jogo e sem nada disso (10 sementes): Brier praticamente igual em todos os grupos (diferenças de 0,0002 a 0,0004). Ou seja, não piora as probabilidades das equipas e torna mais realista a ligação entre jogadores do mesmo jogo, que é o que decide se vale a pena juntar adversários ou colegas.
- Elversberg e Paderborn estão na Bundesliga 2026-27 e já estavam nos dados do teste (12 jogos cada). O otimizador não usa nenhuma lista de ligas: serve para qualquer competição.

## Regra das cartas no Arcade e versão 5.6
- Uma carta fica presa até a vida onde está terminar. Depois fica livre outra vez, para outra vida ou para um nível superior.
- O otimizador só lê cartas livres (includeUsed: false no pedido das cartas elegíveis).
- Versão 5.6: em cada equipa diz quando as cartas ficam livres outra vez; a secção do plano chama-se Opcional: várias vidas ao mesmo tempo e explica que só nesse caso as cartas não se repetem.

## Versão 5.5 (painel)
- O topo do painel mostra a versão (Otimizador Arcade 5.5), para confirmar que o marcador no Chrome é o mais recente.
- A sugestão de capitão aparece no resumo do topo e como título antes das cartas de cada equipa (antes ficava depois das cartas).
- Retiradas do resumo as duas percentagens das 4 vidas (submetidas já ou uma de cada vez) e o conselho associado. A secção Plano de 4 vidas, no fim, mantém-se.

## Versão 5.4 (painel)
- Modelo igual à 5.3. Só muda o painel e a confirmação do capitão.
- Cada carta mostra: Bónus (linha própria, lida pelo VoiceOver); Se titular (média se jogar de início, sem bónus; antes chamava-se Prevista); Na equipa (contributo médio para a equipa, com risco de não ser titular, bónus e, no capitão, mais 50 %; a soma das 5 dá a pontuação média esperada).
- Por baixo de cada equipa: capitão sugerido, bónus, quantas vezes conta os pontos, probabilidade de passar, e a segunda melhor opção de capitão com a sua probabilidade.
- O capitão é agora confirmado com a simulação completa das 5 escolhas (antes a pré-seleção aproximada podia deixar escapar um capitão ligeiramente melhor).
- Testado com cartas simuladas num Chrome sem interface. Não testado ainda num nível real do Arcade.

## Taças europeias, casa e fora, forma recente (11/12/2026, teste/extras.js): não aplicados
- Real menos previsto pela 5.3: taças europeias +1,6 (n 2115), ligas +0,4 (n 8499); casa +2,0 (n 5351), fora -0,7 (n 5263); forma recente acima de +5 ou abaixo de -5: +0,4 nos dois casos (a forma não acrescenta nada à previsão do Sorare).
- Afinados no treino: somaEur 1, somaCasa 1, somaFora -2, kForma 0,1. CRPS dos jogadores na validação: 10,290 para 10,256 (ligeiramente melhor).
- Teste de equipas na validação, média de 6 sorteios de coleções: 5.3 Brier 0,1617; com casa e fora 0,1624; com todos 0,1651. Nenhum melhora as equipas, por isso nenhum entrou no otimizador.
- O otimizador consegue saber a competição de cada jogo sem pedidos extra (competition { slug } no pedido das odds, também nos jogos por começar). Não é usado porque o teste não mostrou ganho.
- montarEquipas aceita agora uma semente, para repetir o teste de equipas com outros sorteios.

## Afinação antiga (backtest de 5/12/2026, versão 5.1)
- 1361 titularidades das cartas elegíveis, setembro a dezembro. Referência CRPS 11,273; afinado 10,624. Soma por posição GR 5, DEF 6,5, MED 8, AV 6,5. Substituída pela afinação 5.2.

## Registo de previsões (desde a versão 5.2, alargado na 5.11)
- Cada vez que o marcador corre, guarda no Chrome (localStorage, chave sao-registo) a última previsão antes de cada jogo, por jogador: probabilidade de titular (pTit), probabilidade de entrar, média de titular, média total e a probabilidade de titular do Sorare. Guarda também as equipas propostas (melhor equipa e vidas 2 a 4). Fica 60 dias.
- Versão 5.11, para medir o sistema completo na cauda (440/480): por jogador guarda ainda pSorare normalizada, minutos até ao jogo e fase (perto-do-jogo se faltarem 90 minutos ou menos, senão antes), carta e bónus, e os quantis da distribuição (q10 a q90) para os jogadores das equipas guardadas e do top 20. Por equipa guardada guarda pAlvos (probabilidades simuladas de passar 400, 440 e 480, mesmo quando o nível jogado é outro), desvio-padrão e quantis do total, e por carta posição, data do jogo, proj, start, pSorare, pHist, pTit, mu, média e desvio-padrão.
- Guarda também as 20 melhores candidatas avaliadas por simulação completa na melhor opção (tipo candidata, com ordem 1 a 20; a melhor equipa não se repete, já está guardada como proposta). As candidatas ocupam muito mais espaço: ficam só 14 dias e das últimas 10 corridas, para não encher o localStorage. Copiar o registo pelo menos uma vez por semana continua a ser importante, e agora mais: candidatas com mais de 14 dias desaparecem do Chrome.
- No fim do painel há o botão Copiar registo de previsões.
- No Mac, no Terminal, dentro da pasta do projeto: pbpaste > registo/$(date +%F-%H%M).json
- Depois: node teste/registo.js. Junta todos os ficheiros da pasta registo, vai buscar os resultados à API pública e mostra, no total e por semana: titular previsto contra real por faixas, Brier e log loss da probabilidade de titular (incluindo pesos do Sorare contra o histórico e separação por fase), erro dos pontos com viés por posição e por faixa de proj, PIT e desvio dos erros padronizados, e para as equipas propostas a probabilidade prevista de passar contra o que aconteceu, com calibração a 400, 440 e 480. As candidatas do top 20 são analisadas à parte, deduplicadas por equipa e capitão (fica a previsão mais recente antes do primeiro jogo), também a 400, 440 e 480. Guarda registo/resumo.json com estas métricas estruturadas. Compatível com registos antigos: sem pAlvos, quantis, fase nem candidatas, essas partes são simplesmente omitidas.
- Como interpretar: Brier e log loss mais baixos são melhores (o log loss castiga mais as certezas erradas). PIT médio perto de 0,5 e cerca de 10 % dos resultados abaixo de 0,1 e acima de 0,9 indicam distribuição bem calibrada; desvio dos erros padronizados acima de 1 indica dispersão subestimada. Nas candidatas, atenção: as da mesma corrida sobrepõem-se muito e não são observações independentes, por isso servem para comparar calibração na cauda, não como amostra grande. Os quantis por jogador só existem para jogadores das equipas guardadas/top 20, uma amostra selecionada.
- Ainda sem dados: começa a contar a partir da primeira vez que correres a versão 5.2; a parte da cauda, a partir da 5.11.

## Resultados reais
- Nível 4 (400 pontos), 5/12/2026 com v5: melhor equipa 13 % (Berke Özer, Vanderson C, Unai López, Pablo Pagis, Jordan Teze); 4 vidas já 37 %; uma de cada vez cerca de 42 %.

## Uso
- Pode trocar jogadores até começar o primeiro jogo da equipa. Correr de novo cerca de 1 hora antes desse jogo, com os onzes conhecidos.
- Memória no localStorage: histórico 12 horas (sao-hist:slug), odds 1 hora (sao-jogos).

## Jogos com mais potencial e alertas (13/12/2026, teste/potencial.js)
- Uso: NODE_USE_ENV_PROXY=1 node teste/potencial.js [AAAA-MM-DD]; sem dia, usa o de hoje em Lisboa. Só API pública sem autenticação, ao ritmo de teste/api.js; guarda o progresso em dados/potencial-DIA.json (fora do git).
- Só as ligas a que o utilizador tem acesso no Arcade: inglesa, espanhola, alemã e francesa (sem a Serie A; variável LIGAS). Pede o próximo jogo de cada clube dessas ligas (salta clubes já encontrados), depois as odds e as projeções do Sorare de cada jogo do dia.
- Potencial = média das 5 melhores projeções do Sorare no jogo. Mostra também golos esperados (das odds de baliza inviolada) e os 3 jogadores com melhor projeção.
- Propõe alertas 50 minutos antes dos 4 melhores jogos (TOPO), agrupados por hora de início.
- Tarefa agendada "Jogos com mais potencial do dia": todos os dias às 8:38 de Lisboa, numa sessão nova, corre o script, envia a lista por notificação e cria uma tarefa única "Alerta onzes DIA HH:MM" para cada alerta, sem duplicar. Cada alerta só lembra de confirmar os onzes e correr o otimizador: os onzes não se leem na API sem autenticação.

## Próximos passos
1. Feito: teste em Node, revalidação e nova afinação (5.2), registo de previsões, teste de equipas e versão 5.3.
2. Correr o marcador 5.3 antes de cada vida e copiar o registo pelo menos uma vez por semana; correr node teste/registo.js para medir a probabilidade de titular e a calibração das equipas.
3. Com 2 a 3 semanas de registo: verificar se a probabilidade de titular do Sorare está calibrada e se o Sorare a atualiza quando saem os onzes.
4. Confirmar se o plano de 4 vidas lida bem com duas cartas do mesmo jogador (Jeffrey de Lange apareceu nas vidas 2 e 4).
5. Feito: ligação entre jogadores do mesmo jogo corrigida (5.8).
5b. Afinar PESO_SORARE (5.9) com o registo de previsões, logo que haja 30 ou mais casos, comparando Brier e log loss e separando por fase (perto do jogo pode merecer mais peso do Sorare).
5c. Com o registo alargado da 5.11: medir a calibração a 400, 440 e 480 nas equipas propostas e nas candidatas do top 20, e o PIT/desvio dos erros padronizados, antes de afinar dispersão, titularidade ou procura.
6. Feito: taças europeias, casa e fora e forma recente testados; nenhum melhorou as equipas.
7. Antes de afinar outra vez: node teste/recolher.js só pede os jogos novos.
