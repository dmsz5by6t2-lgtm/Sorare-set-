# Otimizador Arcade Sorare: estado em 10/12/2026 (versão 5.1)

## O que é
Marcador do Chrome que corre no compositor de equipa de um nível do Arcade do Sorare (tabuleiro Divination, alvos 260, 300, 360, 400, 440, 480; 4 vidas por nível; o set acaba por volta de 5/1/2027). Lê as cartas elegíveis através do cliente Apollo da própria página (window.__APOLLO_CLIENT__), vai buscar histórico e odds à API pública do Sorare sem credenciais, simula 20 mil cenários e escolhe a equipa e o capitão com maior probabilidade de passar o alvo. Também propõe um plano de 4 vidas sem repetir cartas.

## Ficheiros (repositório GitHub Sorare-set-, cópia de Documentos/sorare-arcade)
- otimizador-arcade.js: código fonte do otimizador. É o único que se edita.
- modelo-pagina.html: página de instalação, com o marcador nos sítios __BOOKMARKLET__.
- construir.js: node construir.js gera compacto.js, bookmarklet.txt e index.html a partir dos dois anteriores.
- teste/api.js: cliente da API pública, sem autenticação, com ritmo controlado (1 pedido a cada 2,3 segundos, no máximo 120 em 5 minutos; se a API recusar, espera 10 minutos e retoma).
- teste/recolher.js: node teste/recolher.js recolhe os jogos terminados das 5 grandes ligas (e das taças europeias desses clubes) desde 1 de agosto. Guarda dados/clubes.json, dados/lista-jogos.json e um ficheiro por jogo em dados/jogos. Se parar, volta a correr e retoma onde ficou.
- teste/modelo.js: cópia fiel do modelo de titular do otimizador, com os parâmetros abertos para o teste.
- teste/avaliar.js: node teste/avaliar.js faz o teste histórico e a afinação sobre os dados guardados. Escreve dados/resultado-teste.json.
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
- Mistura titular, suplente e não joga. Média do titular ancorada na previsão do Sorare mais correção por posição.

## Afinação (backtest de 5/12/2026: 1361 titularidades, 554 jogos, setembro a dezembro de 2026)
- Referência (só previsão do Sorare, desvio 18): CRPS 11,273.
- v4: CRPS 11,160, viés -4,7, cobertura 10-90 de 76 %.
- Afinado: CRPS 10,624, viés -0,6, cobertura 82 %, PIT quase uniforme. Brier a 70 pontos de 0,198 para 0,191.
- Parâmetros: soma por posição GR 5, DEF 6,5, MED 8, AV 6,5 (viés por posição depois da soma de 6: GR +1,0, DEF -0,4, MED -2,3, AV -0,3); escDisp 1,2; pesoReal 0,35; kPasse 0,12; golosComuns 0,7.
- Correlação real entre colegas do mesmo jogo (resíduos): 0,047 em 982 pares. O modelo dava 0,111 com golos partilhados a 100 %, daí golosComuns 0,7.
- A soma por posição da 5.1 ainda não foi revalidada no backtest.

## Resultados reais
- Nível 4 (400 pontos), 5/12/2026 com v5: melhor equipa 13 % (Berke Özer, Vanderson C, Unai López, Pablo Pagis, Jordan Teze); 4 vidas já 37 %; uma de cada vez cerca de 42 %.

## Uso
- Pode trocar jogadores até começar o primeiro jogo da equipa. Correr de novo cerca de 1 hora antes desse jogo, com os onzes conhecidos.
- Memória no localStorage: histórico 12 horas (sao-hist:slug), odds 1 hora (sao-jogos).

## Próximos passos
1. Passar o backtest para Node, a correr no Mac, com os dados guardados em ficheiro JSON (sem browser).
2. Revalidar a soma por posição e afinar de novo com mais jogos.
3. Registo de previsões contra resultados reais, para medir a probabilidade de titular e a calibração ao longo das semanas.
4. Verificar se o Sorare atualiza a probabilidade de titular quando saem os onzes.
5. Confirmar se o plano de 4 vidas lida bem com duas cartas do mesmo jogador (Jeffrey de Lange apareceu nas vidas 2 e 4).
