// Cliente da API publica do Sorare, sem autenticacao.
// Nunca envia tokens, cookies nem cabecalhos de autenticacao: so content-type.
// Ritmo: no maximo 1 pedido a cada 2,3 segundos e no maximo 120 pedidos em 5 minutos
// (a API bloqueia cerca de 10 minutos acima de 170 pedidos em 5 minutos).
// Se a API recusar (429, erro de rede ou mensagem de limite), espera 10 minutos e tenta outra vez.
'use strict';

const URL_API = 'https://api.sorare.com/graphql';
const INTERVALO_MS = 2300;
const JANELA_MS = 5 * 60 * 1000;
const MAX_JANELA = 120;
const ESPERA_BLOQUEIO_MS = 10 * 60 * 1000;

const feitos = [];
let ultimo = 0;
let total = 0;

function espera(ms) { return new Promise((ok) => setTimeout(ok, ms)); }

async function aguardarVez() {
  for (;;) {
    const agora = Date.now();
    while (feitos.length && agora - feitos[0] > JANELA_MS) feitos.shift();
    const porIntervalo = ultimo + INTERVALO_MS - agora;
    const porJanela = feitos.length >= MAX_JANELA ? feitos[0] + JANELA_MS - agora + 50 : 0;
    const t = Math.max(porIntervalo, porJanela);
    if (t <= 0) break;
    await espera(t);
  }
  ultimo = Date.now();
  feitos.push(ultimo);
  total++;
}

function pareceLimite(js) {
  const msg = JSON.stringify((js && js.errors) || '').toLowerCase();
  return /rate|throttl|too many|limit exceeded/.test(msg) && !/complexity/.test(msg);
}

// Faz um pedido GraphQL. Devolve o JSON (com data e/ou errors).
async function pedir(query, opcoes) {
  const maxBloqueios = (opcoes && opcoes.maxBloqueios) || 6;
  let bloqueios = 0;
  for (let tent = 0; ; tent++) {
    await aguardarVez();
    let js = null, estado = 0;
    try {
      const r = await fetch(URL_API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      estado = r.status;
      if (r.status !== 429) js = await r.json();
    } catch (e) {
      estado = -1;
    }
    if (js && !pareceLimite(js)) return js;
    if (estado === -1 && tent < 2) { await espera(15000); continue; }
    bloqueios++;
    if (bloqueios > maxBloqueios) throw new Error('A API continua a recusar pedidos depois de ' + maxBloqueios + ' esperas.');
    console.log('[api] A API recusou o pedido (estado ' + estado + '). Espero 10 minutos e retomo. Pedidos feitos ate agora: ' + total + '.');
    await espera(ESPERA_BLOQUEIO_MS);
  }
}

module.exports = { pedir, espera, totalPedidos: () => total };
