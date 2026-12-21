// Montagem dos lotes: quem recebe o quê, e o texto de cada mensagem.
//
// Regras:
//   - Menção (story ou post)  → social media da conta.
//   - Reclamação              → social media da conta + gestores do restaurante.
//   - Um lote por pessoa e por tipo, juntando todas as contas daquela pessoa
//     (a social media que cuida de 3 casas recebe 1 mensagem de menções, não 3).
//   - O que já foi entregue a uma pessoa não vai de novo para ela.
import crypto from "node:crypto";

/** Contatos que devem receber este item. */
export function destinatariosDoItem(item, contatos = []) {
  return contatos.filter((c) => {
    if (c.ativo === false || !c.whatsapp) return false;
    if (item.tipo === "mencao") return c.papel === "social_media" && c.recebeMencoes !== false;
    if (item.tipo === "reclamacao") {
      if (c.recebeReclamacoes === false) return false;
      return c.papel === "social_media" || c.papel === "gestor";
    }
    return false;
  });
}

/**
 * Agrupa os itens pendentes em lotes por (pessoa, tipo).
 * @param {Array} itens exceções ainda não tratadas
 * @param {(clienteId) => Array} contatosDe contatos de cada cliente
 * @param {(itemId, contatoId) => boolean} foiEntregue
 * @returns {Array<{ tipo, destinatario, itens }>}
 */
export function montarLotes(itens, contatosDe, foiEntregue = () => false) {
  const lotes = new Map();
  for (const item of itens) {
    for (const contato of destinatariosDoItem(item, contatosDe(item.clienteId))) {
      if (foiEntregue(item.id, contato.id)) continue;
      // Uma pessoa pode estar cadastrada em mais de um cliente: agrupa pelo WhatsApp.
      const chave = `${contato.whatsapp}|${item.tipo}`;
      if (!lotes.has(chave)) lotes.set(chave, { tipo: item.tipo, destinatario: contato, contatos: new Set(), itens: [] });
      const lote = lotes.get(chave);
      lote.contatos.add(contato.id);
      lote.itens.push({ ...item, contatoId: contato.id });
    }
  }
  return [...lotes.values()].map((l) => ({ ...l, contatos: [...l.contatos] }));
}

/** Parâmetro de template: a Meta recusa quebra de linha, tab e mais de 4 espaços seguidos. */
export function paraParametro(texto, max = 300) {
  const limpo = String(texto ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  return (limpo.length > max ? limpo.slice(0, max - 1).trimEnd() + "…" : limpo) || "-";
}

function primeiroNome(nome) {
  return String(nome || "").trim().split(/\s+/)[0] || "equipe";
}

/** "Capiau (3), Bafo da Prainha (1)" */
export function resumoPorConta(itens, nomeDoCliente) {
  const contagem = new Map();
  for (const i of itens) contagem.set(i.clienteId, (contagem.get(i.clienteId) || 0) + 1);
  return [...contagem.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => `${nomeDoCliente(id)} (${n})`)
    .join(", ");
}

/** Resumo de uma linha das reclamações, das mais graves para as mais leves. */
export function resumoReclamacoes(itens, nomeDoCliente, max = 3) {
  const peso = { alta: 0, media: 1, baixa: 2 };
  const ordenados = [...itens].sort((a, b) => (peso[a.gravidade] ?? 3) - (peso[b.gravidade] ?? 3));
  const partes = ordenados.slice(0, max).map((i) => {
    const marca = i.gravidade === "alta" ? "🔴 " : "";
    return `${marca}${nomeDoCliente(i.clienteId)}: ${i.resumo || "ver detalhes"}`;
  });
  if (ordenados.length > max) partes.push(`e mais ${ordenados.length - max}`);
  return partes.join(" | ");
}

/**
 * Variáveis do template, na ordem do texto aprovado na Meta (veja o README).
 *   lote_mencoes:     {{1}} nome, {{2}} quantidade, {{3}} contas
 *   lote_reclamacoes: {{1}} nome, {{2}} quantidade, {{3}} contas, {{4}} resumo
 */
export function parametrosDoLote(lote, nomeDoCliente) {
  const nome = primeiroNome(lote.destinatario.nome);
  const qtd = String(lote.itens.length);
  const contas = resumoPorConta(lote.itens, nomeDoCliente);
  if (lote.tipo === "mencao") return [nome, qtd, paraParametro(contas, 200)];
  return [nome, qtd, paraParametro(contas, 200), paraParametro(resumoReclamacoes(lote.itens, nomeDoCliente), 600)];
}

/** Código do link do lote: aleatório e difícil de adivinhar. */
export function novoToken() {
  return crypto.randomBytes(18).toString("base64url");
}
