// Entende o que a pessoa mandou no WhatsApp (texto ou print) e devolve os gastos
// em formato estruturado. Usa o Claude quando há chave da API; sem chave, entende
// só mensagens simples ("120 mercado", "450 oficina 3x").
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { entenderSemIA, CATEGORIA_A_CLASSIFICAR } from "./regras.js";

let clienteClaude;
function claude() {
  if (!clienteClaude) clienteClaude = new Anthropic();
  return clienteClaude;
}

export function temIA() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

function esquema(categorias) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["intencao", "lancamentos", "observacao"],
    properties: {
      intencao: {
        type: "string",
        enum: ["registrar", "painel", "desfazer", "outro"],
        description: "registrar = informou gastos; painel = quer ver o resumo; desfazer = quer apagar o último lançamento; outro = qualquer outra coisa",
      },
      lancamentos: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["descricao", "estabelecimento", "valor", "valor_e_parcela", "parcelas", "parcela_atual", "data", "fatura", "categoria"],
          properties: {
            descricao: { type: "string", description: "O que foi comprado, em poucas palavras (ex.: 'Almoço no shopping', 'Pastilha de freio do Gol do leilão')" },
            estabelecimento: { type: "string", description: "Nome da loja ou como aparece na fatura, se souber; senão vazio" },
            valor: { type: "number", description: "Valor em reais" },
            valor_e_parcela: { type: "boolean", description: "true se o valor informado é o de cada parcela (ex.: '3x de 150'), false se é o total" },
            parcelas: { type: "integer", description: "Quantidade de parcelas (1 = à vista)" },
            parcela_atual: { type: "integer", description: "Parcela que cai na fatura indicada (prints de fatura mostram '3/10'); 1 para compra nova" },
            data: { type: "string", description: "Data da compra AAAA-MM-DD; vazio = hoje" },
            fatura: { type: "string", description: "Mês de vencimento da fatura AAAA-MM quando o item vem de um print da fatura; vazio para compra informada por mensagem" },
            categoria: { type: "string", enum: categorias },
          },
        },
      },
      observacao: { type: "string", description: "Uma frase curta para a pessoa, só se precisar (dúvida sobre a categoria, algo que não entendeu). Senão vazio" },
    },
  };
}

function instrucoes({ categorias, hojeData, quem, faturaAberta, regras = [] }) {
  const lista = categorias.map((c) => `- ${c.categoria} (${c.grupo})${c.palavras_chave ? `: ${c.palavras_chave}` : ""}`).join("\n");
  const conhecidos = regras.length
    ? `\n\nNomes de fatura já conhecidos (se o nome contém o padrão, use essa categoria):\n${regras.map((r) => `- "${r.padrao}" → ${r.categoria}`).join("\n")}`
    : "";
  return `Você organiza os gastos de cartão de crédito de um casal pelo WhatsApp. Cada mensagem é de uma das duas pessoas contando um gasto que acabou de fazer no cartão, mandando um print (da fatura, do app do banco ou de um comprovante) ou pedindo o resumo.

Hoje é ${hojeData}. Quem mandou: ${quem}. A fatura aberta agora vence em ${faturaAberta} (AAAA-MM).

Categorias (nome e tipo), com palavras que ajudam a reconhecer:
${lista}${conhecidos}

Regras:
- Uma mensagem pode ter vários gastos; devolva um item para cada.
- "à vista" ou sem menção de parcelas = 1 parcela. "3x", "em 3 vezes", "parcelado em 3" = 3 parcelas. "3x de 150" = valor 150 com valor_e_parcela true.
- Escolha a categoria pelo que foi comprado, não pelo nome da loja. O casal compra e conserta carros de leilão ("lotes"): peça para esses carros vai em "Peças de Carros" e oficina, mecânico ou funilaria em "Serviços de Oficina", mesmo quando comprado num site genérico. Use "A Classificar" só quando não der para saber.
- Contas fixas que caem no cartão (Light, TIM, internet, gás) vão em "Contas Básicas"; streaming e apps em "Assinaturas".
- Pagamentos da fatura ("Pagamento Fatura", "Inclusão de Pagamento") não são gastos: não registre.
- Print de fatura ou do app do banco: registre cada compra que aparece, com o nome como está na fatura em "estabelecimento", a parcela atual ("3/10" = parcela_atual 3, parcelas 10, valor = valor da parcela com valor_e_parcela true) e fatura = ${faturaAberta}, salvo se o print mostrar outro vencimento. Ignore pagamentos, créditos, estornos, IOF isolado e totais.
- Se a mensagem não for sobre gasto (um "bom dia", uma pergunta), use intencao "outro" e lancamentos vazio.
- Nunca invente valor. Se faltar o valor, não registre e explique em observacao.`;
}

/**
 * @param {{ texto?: string, imagem?: { base64: string, mime: string }, categorias: object[], hojeData: string, quem: string, faturaAberta: string }} p
 * @returns {Promise<{ intencao: string, lancamentos: object[], observacao: string, viaIA: boolean }>}
 */
export async function interpretar({ texto = "", imagem = null, categorias, hojeData, quem, faturaAberta, regras = [] }) {
  if (!temIA()) {
    if (imagem) return { intencao: "outro", lancamentos: [], observacao: "Para ler prints eu preciso da IA ligada (chave da API do Claude).", viaIA: false };
    return { intencao: "registrar", lancamentos: entenderSemIA(texto, categorias), observacao: "", viaIA: false };
  }

  const nomes = [...new Set(categorias.map((c) => String(c.categoria).trim()).filter(Boolean))];
  if (!nomes.includes(CATEGORIA_A_CLASSIFICAR)) nomes.push(CATEGORIA_A_CLASSIFICAR);

  const conteudo = [];
  if (imagem) conteudo.push({ type: "image", source: { type: "base64", media_type: imagem.mime, data: imagem.base64 } });
  conteudo.push({ type: "text", text: texto || "(print enviado sem legenda)" });

  const resposta = await claude().beta.messages.create({
    model: config.claude.modelo,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: esquema(nomes) } },
    system: instrucoes({ categorias, hojeData, quem, faturaAberta, regras }),
    messages: [{ role: "user", content: conteudo }],
  });

  if (resposta.stop_reason === "refusal") {
    return { intencao: "outro", lancamentos: [], observacao: "Não consegui ler essa mensagem. Pode mandar em texto, tipo: 120 mercado à vista?", viaIA: true };
  }
  const bloco = resposta.content.find((b) => b.type === "text");
  let dados;
  try {
    dados = JSON.parse(bloco?.text || "");
  } catch {
    // Resposta cortada ou fora do formato: tenta o modo simples.
    return { intencao: "registrar", lancamentos: imagem ? [] : entenderSemIA(texto, categorias), observacao: "", viaIA: false };
  }
  const lancamentos = (dados.lancamentos || []).filter((l) => Number(l.valor) > 0);
  return { intencao: dados.intencao || "outro", lancamentos, observacao: dados.observacao || "", viaIA: true };
}
