// Controle dos gastos do cartão de crédito pelo WhatsApp da agência.
//
// As pessoas cadastradas na aba Cartao_Pessoas contam cada gasto ("230 mercado",
// "1.200 oficina do carro do leilão em 3x") ou mandam um print. A secretária
// registra na planilha, responde com o percentual do teto e, nos horários
// configurados (padrão 0h, 12h e 18h), manda o painel completo para todos.
import { lerTabela, adicionarLinha, atualizarLinha } from "../planilha.js";
import { enviarTexto, enviarTemplate, baixarMidia } from "../whatsapp.js";
import { TEMPLATES, IDIOMA_TEMPLATES } from "../templates.js";
import { paraParametro } from "../avisos.js";
import { config } from "../config.js";
import { lerValor } from "../dados.js";
import { mesmoTelefone, normalizarTelefone } from "../util/telefone.js";
import { agoraTexto, hoje, paraDate } from "../util/datas.js";
import { interpretar } from "./interpretar.js";
import {
  CATEGORIAS_PADRAO, CATEGORIA_A_CLASSIFICAR, normalizarLancamento, montarLancamento, faturaDaCompra,
  resumoDaFatura, textoDoPainel, resumoEmUmaLinha, alertasCruzados, mapaDeGrupos, grupoDa,
  reais, reaisCurto, somarMeses, valorNaFatura, parcelaNaFatura, categoriaPorRegra,
} from "./regras.js";

// ---------- Planilha ----------

export const ESTRUTURA_CARTAO = {
  Cartao_Lancamentos: ["id", "registrado_em", "quem", "data_compra", "descricao", "estabelecimento", "categoria",
    "valor_total", "parcelas", "parcela_inicial", "valor_parcela", "fatura_inicial", "origem", "mensagem", "situacao"],
  Cartao_Categorias: ["categoria", "grupo", "palavras_chave"],
  Cartao_Fixos: ["descricao", "categoria", "valor_estimado", "palavras_chave"],
  // Regras de classificação: nome na fatura (ou parte dele) -> categoria. Ex.: "CSPHONE" -> "Celular".
  Cartao_Regras: ["padrao", "categoria", "observacao"],
  Cartao_Pessoas: ["nome", "telefone", "ultima_mensagem"],
  Cartao_Config: ["chave", "valor", "explicacao"],
};

export const LISTAS_CARTAO = {
  Cartao_Lancamentos: { situacao: ["ativo", "cancelado"], origem: ["whatsapp", "print", "planilha"] },
};

export const FORMATOS_CARTAO = {
  Cartao_Lancamentos: {
    registrado_em: "TEXT", data_compra: "TEXT", fatura_inicial: "TEXT",
    valor_total: "MOEDA", valor_parcela: "MOEDA", parcelas: "NUMERO", parcela_inicial: "NUMERO",
  },
  Cartao_Fixos: { valor_estimado: "MOEDA" },
  Cartao_Pessoas: { telefone: "TEXT", ultima_mensagem: "TEXT" },
  Cartao_Config: { valor: "TEXT" },
};

export const CONFIG_CARTAO_PADRAO = [
  ["teto_fatura", "15000", "Gasto máximo por fatura, em reais. Para um mês específico, crie a chave teto_AAAA-MM (ex.: teto_2027-02)"],
  ["dia_vencimento", "15", "Dia do vencimento da fatura"],
  ["melhor_dia_compra", "8", "Dia em que o cartão vira: compras a partir deste dia já caem na fatura seguinte (no C6, um dia antes do \"melhor dia de compra\" do app)"],
  ["alertas", "50,70,90,100", "Percentuais do teto que disparam um alerta na hora para todos"],
  ["avisar_o_outro", "sim", "sim = quando um lança um gasto, o outro recebe um aviso curto (se tiver falado com o número nas últimas 24h)"],
  ["ultimo_painel", "", "Preenchido pelo sistema: quando o último painel foi enviado"],
  ["ultima_fatura_painel", "", "Preenchido pelo sistema: fatura do último painel (para avisar quando a fatura vira)"],
];

const P = () => config.cartao.planilhaId;
const ler = (aba) => lerTabela(aba, P());

export async function lerConfigCartao() {
  const cfg = Object.fromEntries(CONFIG_CARTAO_PADRAO.map(([k, v]) => [k, v]));
  const linhas = await ler("Cartao_Config");
  for (const l of linhas) if (l.chave) cfg[String(l.chave).trim()] = String(l.valor ?? "").trim();
  cfg._linhas = linhas;
  return cfg;
}

async function gravarConfig(cfg, chave, valor) {
  const linha = cfg._linhas.find((l) => String(l.chave).trim() === chave);
  if (linha) await atualizarLinha("Cartao_Config", linha._linha, { valor }, P());
  else await adicionarLinha("Cartao_Config", { chave, valor, explicacao: "" }, P());
}

function parametrosDoCartao(cfg) {
  return {
    melhorDia: Number(cfg.melhor_dia_compra) || 8,
    diaVencimento: Number(cfg.dia_vencimento) || 15,
  };
}

function tetoDa(cfg, fatura) {
  const t = lerValor(cfg[`teto_${fatura}`] || cfg.teto_fatura);
  return Number.isFinite(t) && t > 0 ? t : 15000;
}

export async function lerCategorias() {
  const linhas = (await ler("Cartao_Categorias")).filter((c) => c.categoria);
  return linhas.length ? linhas : CATEGORIAS_PADRAO.map(([categoria, grupo, palavras_chave]) => ({ categoria, grupo, palavras_chave }));
}

export async function lerRegras() {
  return (await ler("Cartao_Regras").catch(() => [])).filter((r) => r.padrao && r.categoria);
}

export async function lerLancamentos() {
  return (await ler("Cartao_Lancamentos")).map(normalizarLancamento);
}

export async function lerPessoas() {
  return (await ler("Cartao_Pessoas")).filter((p) => normalizarTelefone(p.telefone));
}

let cachePessoas = { lista: null, quando: 0 };
/** A pessoa do cartão com este telefone, ou null. */
export async function pessoaDoCartao(telefone) {
  if (!cachePessoas.lista || Date.now() - cachePessoas.quando > 60_000) {
    cachePessoas = { lista: await lerPessoas(), quando: Date.now() };
  }
  return cachePessoas.lista.find((p) => mesmoTelefone(p.telefone, telefone)) || null;
}

/** Monta tudo o que é preciso para calcular o painel de hoje. */
async function contexto() {
  const [cfg, categorias, lancamentos, fixos, pessoas, regras] = await Promise.all([
    lerConfigCartao(), lerCategorias(), lerLancamentos(), ler("Cartao_Fixos"), lerPessoas(), lerRegras(),
  ]);
  const cartao = parametrosDoCartao(cfg);
  const hojeData = hoje();
  const fatura = faturaDaCompra(hojeData, cartao);
  return { cfg, categorias, lancamentos, fixos: fixos.filter((f) => f.descricao), pessoas, regras, cartao, hojeData, fatura };
}

function resumo(ctx, fatura = ctx.fatura, lancamentos = ctx.lancamentos) {
  return resumoDaFatura({
    lancamentos, categorias: ctx.categorias, fixos: ctx.fixos, cartao: ctx.cartao,
    fatura, hojeData: ctx.hojeData, teto: tetoDa(ctx.cfg, fatura),
  });
}

// ---------- Envio respeitando a janela de 24h do WhatsApp ----------

// Última mensagem recebida de cada pessoa (também gravada na planilha, para sobreviver a reinícios).
const ultimaMensagem = new Map();
const JANELA_MS = 23 * 3600_000; // margem de 1h na janela de 24h da Meta

function janelaAberta(pessoa) {
  const tel = normalizarTelefone(pessoa.telefone);
  let quando = ultimaMensagem.get(tel);
  if (!quando && pessoa.ultima_mensagem) {
    try { quando = paraDate(String(pessoa.ultima_mensagem).trim()).getTime(); } catch { quando = 0; }
  }
  return Boolean(quando) && Date.now() - quando < JANELA_MS;
}

async function enviarTextoLongo(telefone, texto) {
  for (let i = 0; i < texto.length; i += 4000) await enviarTexto(telefone, texto.slice(i, i + 4000));
}

const primeiroNome = (p) => String(p?.nome || "").trim().split(/\s+/)[0] || "";

/**
 * Manda o texto se a janela de 24h estiver aberta. Fora dela, a Meta só aceita template:
 * com `r` (resumo) manda o template cartao_resumo; sem `r`, não manda nada.
 */
async function enviarParaPessoa(pessoa, texto, r = null) {
  const telefone = normalizarTelefone(pessoa.telefone);
  try {
    if (janelaAberta(pessoa)) return await enviarTextoLongo(telefone, texto);
    if (!r) return;
    const venc = r.periodo.vencimento;
    await enviarTemplate(telefone, TEMPLATES.cartaoResumo, IDIOMA_TEMPLATES, [
      primeiroNome(pessoa) || "tudo bem",
      `${venc.slice(8, 10)}/${venc.slice(5, 7)}`,
      `${Math.round(r.percentual)}%`,
      reais(r.total),
      reaisCurto(r.teto),
      paraParametro(resumoEmUmaLinha(r)),
    ]);
  } catch (e) {
    console.error(`[Cartão] não consegui enviar para ${pessoa.nome || telefone}:`, e.message);
  }
}

// ---------- Mensagens recebidas ----------

const SEM_ACENTO = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const AJUDA = `💳 *Controle do cartão*
Sempre que usar o cartão, mande aqui o valor, o que foi e se foi parcelado. Exemplos:
• 230 mercado
• 89,90 ifood
• 1.200 oficina do carro do leilão em 3x
• 3x de 150 farmácia
Também pode mandar o print do app do banco ou da fatura.

Comandos:
• *painel*: ver como está a fatura agora
• *desfazer*: apaga o seu último lançamento
• *apagar L1AB2*: apaga um lançamento pelo código
• *L1AB2 = Alimentação*: troca a categoria de um lançamento
• *categorias*: lista as categorias`;

function descreverLancamento(l, grupo) {
  const forma = l.parcelas > 1
    ? `em ${l.parcelas}x de ${reais(l.valor_parcela)}` + (l.parcela_inicial > 1 ? ` (parcela ${l.parcela_inicial}/${l.parcelas})` : "")
    : "à vista";
  return `• ${l.descricao || l.estabelecimento}: ${reais(l.valor_total)} ${forma} → ${l.categoria} (${grupo}) [${l.id}]`;
}

function linhaDeStatus(r) {
  const venc = r.periodo.vencimento;
  const cabe = r.livre > 0
    ? ` · ainda cabe ${reaisCurto(r.livre)}` + (r.diasRestantes > 0 ? ` (${reaisCurto(r.porDia)}/dia)` : "")
    : ` · ⚠️ ${reais(-r.livre)} acima do teto`;
  return `Fatura ${venc.slice(8, 10)}/${venc.slice(5, 7)}: *${Math.round(r.percentual)}% do teto* (${reaisCurto(r.total)} de ${reaisCurto(r.teto)})${cabe}`;
}

function novoId() {
  const aleatorio = Math.floor(Math.random() * 36 ** 2).toString(36).padStart(2, "0");
  return `L${Date.now().toString(36).slice(-4)}${aleatorio}`.toUpperCase();
}

function acharCategoria(texto, categorias) {
  const t = SEM_ACENTO(texto);
  return categorias.find((c) => SEM_ACENTO(c.categoria) === t)
    || categorias.find((c) => SEM_ACENTO(c.categoria).startsWith(t))
    || categorias.find((c) => SEM_ACENTO(c.categoria).includes(t))
    || null;
}

/**
 * Trata as mensagens de uma pessoa do cartão.
 * @param {{ pessoa: object, telefone: string, textos: string[], midias: {id: string, mime: string}[] }} p
 */
export async function tratarMensagemCartao({ pessoa, telefone, textos, midias = [] }) {
  const agora = agoraTexto();
  ultimaMensagem.set(normalizarTelefone(telefone), Date.now());
  if (pessoa._linha) atualizarLinha("Cartao_Pessoas", pessoa._linha, { ultima_mensagem: agora }, P())
    .catch((e) => console.warn("[Cartão] não gravei ultima_mensagem:", e.message));

  const texto = textos.filter(Boolean).join("\n").trim();
  const responder = (t) => enviarTextoLongo(telefone, t);
  const cmd = SEM_ACENTO(texto).replace(/^#/, "");

  // Comandos diretos (não precisam de IA).
  if (!midias.length) {
    if (/^(ajuda|help|menu|\?)$/.test(cmd)) return responder(AJUDA);
    if (/^(painel|resumo|status|saldo|ver painel|como estamos|quanto (ja )?gastamos\??)$/.test(cmd)) {
      const ctx = await contexto();
      return responder(textoDoPainel(resumo(ctx)));
    }
    if (/^categorias?$/.test(cmd)) {
      const cats = await lerCategorias();
      return responder("*Categorias*\n" + cats.map((c) => `• ${c.categoria} (${c.grupo})`).join("\n"));
    }
    if (/^(desfazer|apagar (o )?ultimo|cancelar (o )?ultimo)$/.test(cmd)) return desfazer(pessoa, responder);
    let m = texto.match(/^#?\s*(?:apagar|cancelar)\s+(L[0-9A-Z]{3,})\s*$/i);
    if (m) return apagar(m[1].toUpperCase(), responder);
    m = texto.match(/^#?\s*(L[0-9A-Z]{3,})\s*(?:=|->|é|e)\s*(.+)$/i);
    if (m) return recategorizar(m[1].toUpperCase(), m[2], responder);
  }

  const ctx = await contexto();
  let imagem = null;
  if (midias.length) {
    try {
      imagem = await baixarMidia(midias.at(-1).id);
    } catch (e) {
      console.error("[Cartão] erro ao baixar print:", e.message);
      return responder("Não consegui abrir o print. Pode mandar de novo ou escrever o gasto em texto?");
    }
  }

  let entendido;
  try {
    entendido = await interpretar({
      texto, imagem, categorias: ctx.categorias, hojeData: ctx.hojeData,
      quem: pessoa.nome || "", faturaAberta: ctx.fatura, regras: ctx.regras,
    });
  } catch (e) {
    console.error("[Cartão] erro ao interpretar:", e);
    return responder("Tive um problema para entender agora. Pode mandar de novo daqui a pouco? Ex.: 230 mercado à vista");
  }

  if (entendido.intencao === "painel") return responder(textoDoPainel(resumo(ctx)));
  if (entendido.intencao === "desfazer") return desfazer(pessoa, responder);
  if (!entendido.lancamentos.length) {
    return responder(entendido.observacao || `Não achei um gasto nessa mensagem. Mande assim: *230 mercado* ou *1.200 oficina em 3x*. Para ver o painel, mande *painel*.`);
  }

  // Registra.
  const antes = resumo(ctx);
  const mapa = mapaDeGrupos(ctx.categorias);
  const nomesCategorias = new Set(ctx.categorias.map((c) => SEM_ACENTO(c.categoria)));
  const novos = [];
  const base = Date.now().toString(36).slice(-4).toUpperCase();
  for (const [i, item] of entendido.lancamentos.entries()) {
    const l = montarLancamento(item, { cartao: ctx.cartao, hojeData: ctx.hojeData });
    if (!nomesCategorias.has(SEM_ACENTO(l.categoria))) l.categoria = CATEGORIA_A_CLASSIFICAR;
    // Nome da fatura conhecido nas regras: a regra manda (vale para prints e nomes de loja).
    const porRegra = l.estabelecimento ? categoriaPorRegra(l.estabelecimento, ctx.regras) : "";
    if (porRegra && nomesCategorias.has(SEM_ACENTO(porRegra))) l.categoria = ctx.categorias.find((c) => SEM_ACENTO(c.categoria) === SEM_ACENTO(porRegra)).categoria;
    const linha = {
      id: entendido.lancamentos.length > 1 ? `L${base}${i.toString(36).toUpperCase()}${Math.floor(Math.random() * 36).toString(36).toUpperCase()}` : novoId(),
      registrado_em: agora,
      quem: pessoa.nome || telefone,
      ...l,
      origem: imagem ? "print" : "whatsapp",
      mensagem: (texto || "(print)").slice(0, 500),
      situacao: "ativo",
    };
    await adicionarLinha("Cartao_Lancamentos", linha, P());
    novos.push(linha);
  }

  const lancamentos = [...ctx.lancamentos, ...novos.map(normalizarLancamento)];
  const depois = resumo(ctx, ctx.fatura, lancamentos);

  const linhas = [`✅ Anotado${primeiroNome(pessoa) ? `, ${primeiroNome(pessoa)}` : ""}!`];
  for (const l of novos) linhas.push(descreverLancamento(l, grupoDa(l.categoria, mapa)));
  const foraDaFatura = novos.filter((l) => l.fatura_inicial !== ctx.fatura);
  if (foraDaFatura.length) linhas.push(`(${foraDaFatura.length === 1 ? "Esse cai" : "Esses caem"} a partir da fatura de ${foraDaFatura[0].fatura_inicial.slice(5, 7)}/${foraDaFatura[0].fatura_inicial.slice(0, 4)}.)`);
  linhas.push("");
  linhas.push(linhaDeStatus(depois));
  const semCategoria = novos.find((l) => SEM_ACENTO(l.categoria) === SEM_ACENTO(CATEGORIA_A_CLASSIFICAR));
  if (semCategoria) {
    linhas.push(`Não sei a categoria de algum item. Responda, por exemplo: *${semCategoria.id} = Alimentação*`);
  }
  if (entendido.observacao) linhas.push(entendido.observacao);
  await responder(linhas.join("\n"));

  // Aviso curto para a outra pessoa.
  const outros = ctx.pessoas.filter((p) => !mesmoTelefone(p.telefone, telefone));
  const faixas = String(ctx.cfg.alertas || "").split(",").map(Number).filter((n) => n > 0);
  const cruzou = alertasCruzados(antes.percentual, depois.percentual, faixas);
  if (cruzou.length) {
    const faixa = Math.max(...cruzou);
    const alerta = faixa >= 100
      ? `🔴 *Atenção: o cartão passou do teto!* ${linhaDeStatus(depois)}`
      : `⚠️ *Atingimos ${faixa}% do teto do cartão.* ${linhaDeStatus(depois)}` +
        (depois.diasRestantes > 0 ? `\nFaltam ${depois.diasRestantes} dias para a fatura fechar.` : "");
    for (const p of ctx.pessoas) {
      if (mesmoTelefone(p.telefone, telefone)) await responder(alerta);
      else await enviarParaPessoa(p, alerta, depois);
    }
  } else if (["sim", "s"].includes(SEM_ACENTO(ctx.cfg.avisar_o_outro))) {
    const aviso = `📝 ${primeiroNome(pessoa) || "Lançamento"}: ` +
      novos.map((l) => `${l.descricao || l.estabelecimento} ${reais(l.valor_total)}${l.parcelas > 1 ? ` em ${l.parcelas}x` : ""}`).join(", ") +
      `\n${linhaDeStatus(depois)}`;
    for (const p of outros) await enviarParaPessoa(p, aviso);
  }
}

async function desfazer(pessoa, responder) {
  const lancs = (await lerLancamentos()).filter((l) => l.ativo && SEM_ACENTO(l.quem) === SEM_ACENTO(pessoa.nome));
  const ultimo = lancs.sort((a, b) => String(a.registrado_em).localeCompare(String(b.registrado_em))).at(-1);
  if (!ultimo) return responder("Não achei nenhum lançamento seu para desfazer.");
  // Lançamentos registrados juntos (mesma mensagem) são desfeitos juntos.
  const juntos = lancs.filter((l) => l.registrado_em === ultimo.registrado_em && l.mensagem === ultimo.mensagem);
  for (const l of juntos) await atualizarLinha("Cartao_Lancamentos", l._linha, { situacao: "cancelado" }, P());
  return responder(`↩️ Desfeito: ${juntos.map((l) => `${l.descricao || l.estabelecimento} ${reais(l.valorTotal)} [${l.id}]`).join(", ")}`);
}

async function apagar(id, responder) {
  const l = (await lerLancamentos()).find((x) => String(x.id).toUpperCase() === id);
  if (!l) return responder(`Não achei o lançamento ${id}.`);
  await atualizarLinha("Cartao_Lancamentos", l._linha, { situacao: "cancelado" }, P());
  return responder(`🗑️ Apagado: ${l.descricao || l.estabelecimento} ${reais(l.valorTotal)} [${l.id}]`);
}

async function recategorizar(id, textoCategoria, responder) {
  const [lancs, categorias] = await Promise.all([lerLancamentos(), lerCategorias()]);
  const l = lancs.find((x) => String(x.id).toUpperCase() === id);
  if (!l) return responder(`Não achei o lançamento ${id}.`);
  const cat = acharCategoria(textoCategoria, categorias);
  if (!cat) return responder(`Não achei a categoria "${textoCategoria.trim()}". Mande *categorias* para ver a lista.`);
  await atualizarLinha("Cartao_Lancamentos", l._linha, { categoria: cat.categoria }, P());
  return responder(`✏️ ${l.descricao || l.estabelecimento} [${l.id}] agora está em ${cat.categoria} (${cat.grupo}).`);
}

// ---------- Painel nos horários ----------

/** Envia o painel para todas as pessoas do cartão. Usado pela rotina das 0h, 12h e 18h. */
export async function executarPainelCartao() {
  const ctx = await contexto();
  if (!ctx.pessoas.length) return { enviadas: 0, erros: 0, motivo: "Nenhuma pessoa na aba Cartao_Pessoas" };
  const r = resumo(ctx);

  const desde = String(ctx.cfg.ultimo_painel || "");
  const novidades = ctx.lancamentos
    .filter((l) => l.ativo && String(l.registrado_em) > desde && valorNaFatura(l, ctx.fatura) > 0)
    .map((l) => ({ ...l, valor: valorNaFatura(l, ctx.fatura), parcela: parcelaNaFatura(l, ctx.fatura) }));

  let texto = textoDoPainel(r, { novidades: desde ? novidades : [] });

  // A fatura virou desde o último painel: fecha a conta da anterior.
  const anterior = String(ctx.cfg.ultima_fatura_painel || "");
  if (anterior && anterior !== ctx.fatura && anterior === somarMeses(ctx.fatura, -1)) {
    const ra = resumo(ctx, anterior);
    texto = `📅 *A fatura que vence ${ra.periodo.vencimento.slice(8, 10)}/${ra.periodo.vencimento.slice(5, 7)} fechou* em ${reais(ra.total)}` +
      ` (${Math.round(ra.percentual)}% do teto de ${reaisCurto(ra.teto)}). Começou uma fatura nova.\n\n` + texto;
  }

  let enviadas = 0;
  for (const p of ctx.pessoas) {
    await enviarParaPessoa(p, texto, r);
    enviadas++;
  }
  await gravarConfig(ctx.cfg, "ultimo_painel", agoraTexto());
  if (anterior !== ctx.fatura) await gravarConfig(await lerConfigCartao(), "ultima_fatura_painel", ctx.fatura);
  return { enviadas, erros: 0, percentual: Math.round(r.percentual) };
}
