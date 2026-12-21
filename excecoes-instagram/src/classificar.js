// Detecta se um Direct ou comentário é uma RECLAMAÇÃO de cliente.
//
// O ideal é NÃO fazer uma segunda chamada à IA: o App da FAZ já classifica cada mensagem
// para as respostas automáticas (é de lá que vem o "motivo"). Basta acrescentar os campos
// abaixo (reclamacao, gravidade, resumo) na saída daquela classificação. Esta função existe
// para quando isso não for possível e para servir de referência do critério.
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";

export const CRITERIO = `Você recebe uma mensagem que um cliente mandou para o Instagram de um bar ou restaurante do Rio de Janeiro (por Direct ou em comentário).
Diga se é uma RECLAMAÇÃO: uma experiência ruim ou insatisfação com a casa. Exemplos: demora, atendimento ruim, comida fria, errada ou com problema, conta ou cobrança errada, preço, sujeira, barulho, reserva não respeitada, delivery que não chegou, mal-estar depois de comer, falta de acessibilidade, discriminação.
NÃO são reclamação: perguntas (horário, cardápio, reserva, endereço), elogios, emojis, propostas comerciais, divulgação de terceiros, spam, ironia claramente elogiosa.
Na dúvida entre reclamação e não reclamação, marque como reclamação com gravidade "baixa": é melhor uma pessoa ver.
Gravidade:
- "alta": risco à saúde (intoxicação, objeto ou bicho na comida, alergia), agressão, assédio, discriminação, ameaça de processo, Procon ou imprensa, ou cobrança indevida.
- "media": experiência ruim concreta (atendimento, demora, pedido errado, comida ruim, reserva).
- "baixa": insatisfação leve ou vaga.
Resumo: uma frase curta em português, sem quebra de linha, dizendo do que o cliente reclama (ex.: "Pedido de delivery chegou frio e atrasado").`;

const ESQUEMA = {
  type: "object",
  properties: {
    reclamacao: { type: "boolean" },
    gravidade: { type: "string", enum: ["nenhuma", "baixa", "media", "alta"] },
    resumo: { type: "string" },
  },
  required: ["reclamacao", "gravidade", "resumo"],
  additionalProperties: false,
};

let clienteClaude;
function claude() {
  if (!clienteClaude) clienteClaude = new Anthropic();
  return clienteClaude;
}

/**
 * @param {{ texto: string, canal: "direct"|"comentario", nomeCliente?: string }} msg
 * @param {{ cliente?: object }} [opcoes] cliente da API (para testes)
 * @returns {Promise<{ reclamacao: boolean, gravidade: string, resumo: string }>}
 */
export async function classificarMensagem(msg, opcoes = {}) {
  const texto = String(msg.texto || "").trim();
  if (texto.length < 3) return { reclamacao: false, gravidade: "nenhuma", resumo: "" }; // emoji, figurinha, foto

  const api = opcoes.cliente || claude();
  const resposta = await api.beta.messages.create({
    model: config.claude.modelo,
    max_tokens: 1024,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: ESQUEMA } },
    system: CRITERIO,
    messages: [{
      role: "user",
      content: `Casa: ${msg.nomeCliente || "-"}\nCanal: ${msg.canal === "comentario" ? "comentário" : "Direct"}\nMensagem:\n${texto}`,
    }],
  });

  if (resposta.stop_reason === "refusal") {
    // Sem resposta da IA: manda para uma pessoa ver, por segurança.
    return { reclamacao: true, gravidade: "baixa", resumo: "Mensagem não classificada automaticamente, conferir" };
  }
  const bloco = resposta.content.find((b) => b.type === "text");
  const dados = JSON.parse(bloco?.text || "{}");
  return {
    reclamacao: Boolean(dados.reclamacao),
    gravidade: dados.reclamacao ? (dados.gravidade === "nenhuma" ? "baixa" : dados.gravidade) : "nenhuma",
    resumo: String(dados.resumo || "").replace(/\s+/g, " ").trim(),
  };
}
