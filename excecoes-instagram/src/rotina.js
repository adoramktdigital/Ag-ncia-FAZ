// Rotina de hora em hora: junta o que entrou desde o último lote e manda pelo WhatsApp.
import { config } from "./config.js";
import { dentroDaJanela, chaveDaHora } from "./janela.js";
import { montarLotes, parametrosDoLote, novoToken } from "./lotes.js";
import { enviarTemplateComLink } from "./whatsapp.js";

function templateDo(tipo) {
  return tipo === "mencao" ? config.whatsapp.templateMencoes : config.whatsapp.templateReclamacoes;
}

async function carregarContexto(repo, itens) {
  const ids = [...new Set(itens.map((i) => i.clienteId))];
  const contatos = new Map();
  const nomes = new Map();
  for (const id of ids) {
    contatos.set(id, await repo.contatosDoCliente(id));
    nomes.set(id, (await repo.cliente(id))?.nome || "Cliente");
  }
  const entregues = await repo.entregas(itens.map((i) => i.id)); // Set de "itemId:contatoId"
  return {
    contatosDe: (id) => contatos.get(id) || [],
    nomeDoCliente: (id) => nomes.get(id) || "Cliente",
    foiEntregue: (itemId, contatoId) => entregues.has(`${itemId}:${contatoId}`),
  };
}

async function enviarLotes(lotes, { repo, enviar, agora, chave, nomeDoCliente }) {
  const resultado = { lotes: 0, enviados: 0, erros: 0, pulados: 0, detalhes: [] };
  for (const lote of lotes) {
    resultado.lotes++;
    const token = novoToken();
    const expiraEm = new Date(agora.getTime() + config.link.validadeHoras * 3600 * 1000).toISOString();
    const loteId = await repo.criarLote({
      tipo: lote.tipo,
      whatsapp: lote.destinatario.whatsapp,
      nome: lote.destinatario.nome,
      contatos: lote.contatos,
      itens: lote.itens.map((i) => ({ excecaoId: i.id, contatoId: i.contatoId })),
      token,
      chave,
      expiraEm,
    });
    if (!loteId) { resultado.pulados++; continue; } // outro processo já mandou este lote nesta hora

    try {
      const r = await enviar({
        para: lote.destinatario.whatsapp,
        template: templateDo(lote.tipo),
        parametros: parametrosDoLote(lote, nomeDoCliente),
        sufixoLink: token,
      });
      await repo.concluirLote(loteId, { status: "enviado", wamid: r?.id || "" });
      resultado.enviados++;
      resultado.detalhes.push({ para: lote.destinatario.nome, tipo: lote.tipo, itens: lote.itens.length });
    } catch (e) {
      // Fica sem entrega registrada: na próxima hora tenta de novo.
      await repo.concluirLote(loteId, { status: "erro", erro: e.message });
      resultado.erros++;
      console.error(`[Exceções] Lote para ${lote.destinatario.nome} falhou:`, e.message);
    }
  }
  return resultado;
}

/**
 * Roda um ciclo. Fora da janela (9h–19h) não faz nada, a não ser com forcar = true.
 * Itens que chegam depois das 19h saem no lote das 9h do dia seguinte.
 */
export async function executarLotes({ repo, enviar = enviarTemplateComLink, agora = new Date(), forcar = false }) {
  if (!forcar && !dentroDaJanela(agora)) return { foraDaJanela: true, lotes: 0, enviados: 0, erros: 0, pulados: 0 };
  const itens = await repo.excecoesAbertas();
  if (!itens.length) return { lotes: 0, enviados: 0, erros: 0, pulados: 0, detalhes: [] };
  const ctx = await carregarContexto(repo, itens);
  const lotes = montarLotes(itens, ctx.contatosDe, ctx.foiEntregue);
  return enviarLotes(lotes, { repo, enviar, agora, chave: chaveDaHora(agora), nomeDoCliente: ctx.nomeDoCliente });
}

/**
 * Envio na hora de uma reclamação grave (só com RECLAMACAO_GRAVE_IMEDIATA=true).
 * Fica registrada como entregue, então não se repete no lote seguinte.
 * Pode ser passada como `aoGrave` para processarWebhook.
 */
export async function enviarImediato(excecao, { repo, enviar = enviarTemplateComLink, agora = new Date() }) {
  const item = excecao.id ? excecao : await repo.excecaoPorIdExterno(excecao.idExterno);
  const ctx = await carregarContexto(repo, [item]);
  const lotes = montarLotes([item], ctx.contatosDe, ctx.foiEntregue);
  return enviarLotes(lotes, { repo, enviar, agora, chave: `imediato:${item.id}`, nomeDoCliente: ctx.nomeDoCliente });
}
