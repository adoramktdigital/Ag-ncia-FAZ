// Entrada: transforma os eventos do webhook em "exceções" guardadas para o próximo lote.
//
// Chame processarWebhook() no MESMO handler do webhook que já faz as respostas automáticas,
// ANTES de responder automaticamente: se o retorno disser bloquearResposta, a resposta
// automática não deve sair (não se responde "confira nosso cardápio" para quem está reclamando).
import { extrairEventos } from "./meta.js";
import { classificarMensagem } from "./classificar.js";
import { config } from "./config.js";

/**
 * @param {object} payload corpo do webhook da Meta (já com a assinatura conferida)
 * @param {object} deps
 * @param {object} deps.repo            repositório (veja src/repositorio-memoria.js)
 * @param {Function} [deps.classificar] (msg) => { reclamacao, gravidade, resumo }
 * @param {Function} [deps.guardarMidia] (url, excecao) => url permanente. A URL do story expira.
 * @param {Function} [deps.aoGrave]     (excecao) => envio imediato de reclamação grave
 * @returns {Promise<Array<{ idExterno: string, tipo: string, acao: string, bloquearResposta: boolean }>>}
 */
export async function processarWebhook(payload, deps) {
  return processarEventos(extrairEventos(payload), deps);
}

export async function processarEventos(eventos, { repo, classificar = classificarMensagem, guardarMidia, aoGrave } = {}) {
  const decisoes = [];
  for (const ev of eventos) {
    const cliente = await repo.clientePorContaIg(ev.contaIgId);
    if (!cliente) { decisoes.push({ idExterno: ev.idExterno, tipo: ev.tipo, acao: "conta_desconhecida", bloquearResposta: false }); continue; }

    if (ev.tipo === "story_mention" || ev.tipo === "mencao_post") {
      const excecao = {
        tipo: "mencao",
        canal: ev.tipo === "story_mention" ? "story" : "post",
        clienteId: cliente.id,
        idExterno: ev.idExterno,
        autorIgId: ev.autorIgId,
        autorUsername: ev.autorUsername,
        texto: ev.texto,
        midiaUrlOriginal: ev.midiaUrl,
        midiaUrl: ev.midiaUrl,
        gravidade: "nenhuma",
        resumo: "",
        recebidaEm: ev.recebidaEm,
      };
      if (guardarMidia && ev.midiaUrl) {
        try { excecao.midiaUrl = await guardarMidia(ev.midiaUrl, excecao); }
        catch (e) { console.warn(`[Exceções] Não consegui guardar a mídia do story ${ev.idExterno}:`, e.message); }
      }
      const nova = await repo.salvarExcecao(excecao);
      // A menção continua recebendo o agradecimento automático, se houver resposta salva.
      decisoes.push({ idExterno: ev.idExterno, tipo: ev.tipo, acao: nova ? "mencao_guardada" : "repetido", bloquearResposta: false });
      continue;
    }

    // Direct ou comentário: só vira exceção se for reclamação.
    let analise;
    try {
      analise = await classificar({ texto: ev.texto, canal: ev.tipo, nomeCliente: cliente.nome });
    } catch (e) {
      console.error(`[Exceções] Falha ao classificar ${ev.idExterno}:`, e.message);
      decisoes.push({ idExterno: ev.idExterno, tipo: ev.tipo, acao: "erro_classificacao", bloquearResposta: false });
      continue;
    }
    if (!analise.reclamacao) {
      decisoes.push({ idExterno: ev.idExterno, tipo: ev.tipo, acao: "nao_e_reclamacao", bloquearResposta: false });
      continue;
    }

    const excecao = {
      tipo: "reclamacao",
      canal: ev.tipo, // "direct" ou "comentario"
      clienteId: cliente.id,
      idExterno: ev.idExterno,
      autorIgId: ev.autorIgId,
      autorUsername: ev.autorUsername,
      texto: ev.texto,
      midiaUrlOriginal: "",
      midiaUrl: "",
      mediaId: ev.mediaId,
      gravidade: analise.gravidade,
      resumo: analise.resumo,
      recebidaEm: ev.recebidaEm,
    };
    const nova = await repo.salvarExcecao(excecao);
    if (nova && aoGrave && config.graveImediata && analise.gravidade === "alta") {
      try { await aoGrave(excecao); } catch (e) { console.error("[Exceções] Falha no envio imediato:", e.message); }
    }
    decisoes.push({ idExterno: ev.idExterno, tipo: ev.tipo, acao: nova ? "reclamacao_guardada" : "repetido", bloquearResposta: true });
  }
  return decisoes;
}
