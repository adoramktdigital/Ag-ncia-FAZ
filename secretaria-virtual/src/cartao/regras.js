// Regras do controle de cartão de crédito, sem acesso à planilha nem ao WhatsApp
// (tudo aqui é testável isoladamente).
//
// Cada compra é uma linha em Cartao_Lancamentos. Uma compra parcelada continua
// sendo uma linha só: ela "cai" em várias faturas, uma parcela por mês.
// Uma fatura é identificada pelo mês do vencimento: "2027-01" = a que vence em 15/01/2027.

import { lerValor, valorEmReais } from "../dados.js";
import { normalizarData, diasEntre, somarDias } from "../util/datas.js";

export const GRUPO_A_CLASSIFICAR = "A classificar";

/** Categoria usada quando não dá para saber o que foi a compra. */
export const CATEGORIA_A_CLASSIFICAR = "A Classificar";

/**
 * Categorias (subcategorias do painel financeiro) e o grupo (categoria-mãe) de cada uma.
 * Ficam na aba Cartao_Categorias e podem ser editadas lá. As palavras-chave só ajudam a
 * entender mensagens livres sem IA; o nome da fatura é classificado pela aba Cartao_Regras.
 */
export const CATEGORIAS_PADRAO = [
  // [categoria, grupo, palavras-chave]
  ["Moradia", "Essencial", "aluguel, condomínio, casa, obra, reparo, conserto, móveis, ar condicionado, tinta"],
  ["Alimentação", "Essencial", "mercado, supermercado, hortifruti, feira, padaria, açougue, peixaria, sacolão"],
  ["Contas Básicas", "Essencial", "light, tim, vivo, claro, internet, gás, naturgy, água, cedae"],
  ["Saúde e Educação", "Essencial", "farmácia, drogaria, remédio, médico, consulta, exame, dentista, escola, curso, livro, academia"],
  ["Transporte", "Essencial", "uber, 99, gasolina, combustível, posto, estacionamento, pedágio, metrô, ônibus"],
  ["Lazer", "Qualidade", "cinema, show, ingresso, passeio, viagem, hotel, pousada, passagem"],
  ["Alimentação Fora", "Qualidade", "restaurante, bar, ifood, lanche, lanchonete, pizza, hambúrguer, sushi, café, almoço, jantar, sorvete, açaí, delivery"],
  ["Assinaturas", "Qualidade", "assinatura, netflix, spotify, canva, streaming, prime"],
  ["Cuidados Pessoais", "Qualidade", "salão, manicure, barbearia, cabelo, beleza, estética"],
  ["Compras Pessoais", "Supérfluos", "roupa, sapato, tênis, presente, perfume, maquiagem, brinquedo, shopee, shein, mercado livre, amazon"],
  ["Peças de Carros", "Reparo de Lotes", "peça, peças, pneu, bateria, autopeças, carro do leilão"],
  ["Serviços de Oficina", "Reparo de Lotes", "oficina, mecânico, funilaria, lanternagem, pintura do carro, borracharia"],
  ["Doações", "Outros", "doação, igreja, paróquia, dízimo, oferta"],
  ["Tarifas e Encargos", "Outros", "anuidade, tarifa, iof, juros, encargo"],
  [CATEGORIA_A_CLASSIFICAR, "Outros", ""],
];

const SEM_ACENTO = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const arred = (n) => Math.round(n * 100) / 100;

export function reais(n) {
  return `R$ ${valorEmReais(arred(n))}`;
}

/** "R$ 1.234" sem centavos, para o painel ficar curto. */
export function reaisCurto(n) {
  return `R$ ${Math.round(n).toLocaleString("pt-BR")}`;
}

// ---------- Fatura ----------

/** "2027-01" + 1 -> "2027-02" */
export function somarMeses(mes, n) {
  const [a, m] = mes.split("-").map(Number);
  const total = a * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function mesesEntre(de, ate) {
  const [a1, m1] = de.split("-").map(Number);
  const [a2, m2] = ate.split("-").map(Number);
  return (a2 * 12 + m2) - (a1 * 12 + m1);
}

function diaValido(ano, mes, dia) {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return Math.min(dia, ultimo);
}

/**
 * Em que fatura cai uma compra feita na data informada.
 * melhorDia = primeiro dia de compras da fatura nova (o dia em que "o cartão vira").
 * Ex.: melhorDia 11, vencimento 15: compras de 11/12 a 10/01 vencem em 15/01.
 */
export function faturaDaCompra(data, { melhorDia, diaVencimento }) {
  const [a, m, d] = normalizarData(data).split("-").map(Number);
  const base = diaVencimento > melhorDia ? 0 : 1;
  const virou = d >= melhorDia ? 1 : 0;
  return somarMeses(`${a}-${String(m).padStart(2, "0")}`, base + virou);
}

/** Período de compras e vencimento de uma fatura. */
export function periodoDaFatura(fatura, { melhorDia, diaVencimento }) {
  const base = diaVencimento > melhorDia ? 0 : 1;
  const mesFim = somarMeses(fatura, -base);         // mês em que a fatura fecha
  const mesInicio = somarMeses(mesFim, -1);
  const [ai, mi] = mesInicio.split("-").map(Number);
  const [af, mf] = mesFim.split("-").map(Number);
  const [av, mv] = fatura.split("-").map(Number);
  const inicio = `${mesInicio}-${String(diaValido(ai, mi, melhorDia)).padStart(2, "0")}`;
  const proximoInicio = `${mesFim}-${String(diaValido(af, mf, melhorDia)).padStart(2, "0")}`;
  return {
    inicio,
    fim: somarDias(proximoInicio, -1),
    vencimento: `${fatura}-${String(diaValido(av, mv, diaVencimento)).padStart(2, "0")}`,
  };
}

// ---------- Lançamentos ----------

/** Lê uma linha da planilha e devolve os números já convertidos. */
export function normalizarLancamento(l) {
  const parcelas = Math.max(1, parseInt(l.parcelas, 10) || 1);
  const parcelaInicial = Math.min(parcelas, Math.max(1, parseInt(l.parcela_inicial, 10) || 1));
  let valorParcela = lerValor(l.valor_parcela);
  const valorTotal = lerValor(l.valor_total);
  if (!Number.isFinite(valorParcela) && Number.isFinite(valorTotal)) valorParcela = arred(valorTotal / parcelas);
  return {
    ...l,
    parcelas,
    parcelaInicial,
    valorParcela: Number.isFinite(valorParcela) ? valorParcela : 0,
    valorTotal: Number.isFinite(valorTotal) ? valorTotal : arred((Number.isFinite(valorParcela) ? valorParcela : 0) * parcelas),
    fatura: String(l.fatura_inicial || "").trim(),
    ativo: !["cancelado", "apagado"].includes(SEM_ACENTO(l.situacao).trim()),
  };
}

/** Quanto este lançamento pesa na fatura informada (0 se não cai nela). */
export function valorNaFatura(lanc, fatura) {
  if (!lanc.ativo || !lanc.fatura) return 0;
  const k = mesesEntre(lanc.fatura, fatura);
  if (k < 0) return 0;
  return lanc.parcelaInicial + k <= lanc.parcelas ? lanc.valorParcela : 0;
}

/** Número da parcela que cai na fatura ("3/10"), ou "" se for à vista. */
export function parcelaNaFatura(lanc, fatura) {
  if (lanc.parcelas <= 1) return "";
  return `${lanc.parcelaInicial + mesesEntre(lanc.fatura, fatura)}/${lanc.parcelas}`;
}

/**
 * Monta um lançamento novo a partir do que a pessoa disse.
 * valor pode ser o total ou o valor de cada parcela (valorEParcela).
 */
export function montarLancamento(item, { cartao, hojeData }) {
  const parcelas = Math.max(1, Math.min(48, parseInt(item.parcelas, 10) || 1));
  const valor = lerValor(item.valor);
  const valorParcela = item.valor_e_parcela ? arred(valor) : arred(valor / parcelas);
  const valorTotal = item.valor_e_parcela ? arred(valor * parcelas) : arred(valor);
  const data = normalizarData(item.data) || hojeData;
  const parcelaInicial = Math.max(1, Math.min(parcelas, parseInt(item.parcela_atual, 10) || 1));
  const fatura = /^\d{4}-\d{2}$/.test(String(item.fatura || "")) ? item.fatura : faturaDaCompra(data, cartao);
  return {
    data_compra: data,
    descricao: String(item.descricao || "").trim(),
    estabelecimento: String(item.estabelecimento || "").trim(),
    categoria: String(item.categoria || "").trim(),
    valor_total: valorTotal,
    parcelas,
    parcela_inicial: parcelaInicial,
    valor_parcela: valorParcela,
    fatura_inicial: fatura,
  };
}

// ---------- Categorias ----------

export function mapaDeGrupos(categorias) {
  const mapa = new Map();
  for (const c of categorias) if (c.categoria) mapa.set(SEM_ACENTO(c.categoria).trim(), String(c.grupo || GRUPO_A_CLASSIFICAR).trim());
  return mapa;
}

export function grupoDa(categoria, mapa) {
  return mapa.get(SEM_ACENTO(categoria).trim()) || GRUPO_A_CLASSIFICAR;
}

/** Reconhece a categoria pelas palavras-chave (sem IA). */
export function categoriaPorPalavras(texto, categorias) {
  const t = ` ${SEM_ACENTO(texto)} `;
  let melhor = null;
  for (const c of categorias) {
    for (const p of String(c.palavras_chave || "").split(",")) {
      const chave = SEM_ACENTO(p).trim();
      if (chave.length < 2) continue;
      const re = new RegExp(`(^|[^a-z0-9])${chave.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`);
      if (re.test(t) && (!melhor || chave.length > melhor.tamanho)) melhor = { categoria: c.categoria, tamanho: chave.length };
    }
  }
  return melhor?.categoria || "";
}

/**
 * Regras de classificação (aba Cartao_Regras), iguais às do painel financeiro:
 * se a descrição contém o `padrao`, a compra vai para a `categoria`. `*` é curinga
 * ("MERCADOLIVRE*PECA" pega "MERCADOLIVRE*AUTOPECAS"). Quando mais de uma regra bate,
 * vale a de baixo: regras novas entram no fim e têm prioridade.
 */
export function categoriaPorRegra(texto, regras = []) {
  const t = SEM_ACENTO(texto).replace(/\s+/g, " ");
  let achada = "";
  for (const r of regras) {
    // O espaço no fim faz parte da regra: "BAR " não pega "BARBEARIA".
    const padrao = SEM_ACENTO(r.padrao).replace(/\s+/g, " ").replace(/^ /, "");
    if (padrao.replace(/[*\s]/g, "").length < 2 || !r.categoria) continue;
    // Número na ponta da regra não vale no meio de outro número: "99*" (a 99) não pega "58999470".
    const corpo = padrao.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    const re = new RegExp(`${/^\d/.test(padrao) ? "(?<!\\d)" : ""}${corpo}${/\d$/.test(padrao) ? "(?!\\d)" : ""}`);
    if (re.test(t)) achada = String(r.categoria).trim();
  }
  return achada;
}

// ---------- Entendimento sem IA ----------

/**
 * Entende mensagens simples, sem IA:
 *   "120 mercado", "R$ 1.250,90 oficina em 3x", "450 peça do carro 5 vezes", "3x de 150 farmácia"
 * Devolve [] se não achar um valor.
 */
export function entenderSemIA(texto, categorias = []) {
  const linhas = String(texto || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const itens = [];
  for (const linha of linhas) {
    let resto = linha;
    let parcelas = 1;
    let valorEParcela = false;
    const p = resto.match(/(\d{1,2})\s*(?:x|vezes|parcelas?)\b(?:\s*de\s*(?:r\$\s*)?([\d.,]+))?/i);
    if (p) {
      parcelas = Number(p[1]);
      if (p[2]) { valorEParcela = true; resto = resto.replace(p[0], ` R$ ${p[2]} `); }
      else resto = resto.replace(p[0], " ");
    }
    if (/\b(a|à)\s*vista\b/i.test(resto)) { parcelas = 1; resto = resto.replace(/\b(a|à)\s*vista\b/i, " "); }
    const v = resto.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i);
    if (!v) continue;
    const valor = lerValor(v[1]);
    if (!Number.isFinite(valor) || valor <= 0) continue;
    const descricao = resto.replace(v[0], " ")
      .replace(/\b(gastei|paguei|comprei|passei|no cartão|no cartao|cartão|cartao|reais|em|de|no|na|com)\b/gi, " ")
      .replace(/[,;:-]+/g, " ").replace(/\s+/g, " ").trim();
    itens.push({
      descricao: descricao || "Compra",
      estabelecimento: "",
      valor,
      valor_e_parcela: valorEParcela,
      parcelas,
      parcela_atual: 1,
      data: "",
      fatura: "",
      categoria: categoriaPorPalavras(linha, categorias) || CATEGORIA_A_CLASSIFICAR,
    });
  }
  return itens;
}

// ---------- Painel ----------

/** Fixos esperados que ainda não apareceram nos lançamentos desta fatura. */
export function fixosQueFaltam(fixos, lancamentosDaFatura) {
  const textos = lancamentosDaFatura.map((l) => SEM_ACENTO(`${l.descricao} ${l.estabelecimento}`));
  return fixos.filter((f) => {
    const chaves = String(f.palavras_chave || f.descricao || "").split(",").map((c) => SEM_ACENTO(c).trim()).filter(Boolean);
    return !chaves.some((c) => textos.some((t) => t.includes(c)));
  });
}

/**
 * Consolida a fatura: total, por grupo, por categoria, por pessoa, fixos que faltam,
 * ritmo até o fechamento e quanto já está comprometido na fatura seguinte.
 */
export function resumoDaFatura({ lancamentos, categorias, fixos = [], cartao, fatura, hojeData, teto }) {
  const mapa = mapaDeGrupos(categorias);
  const itens = [];
  for (const l of lancamentos) {
    const valor = valorNaFatura(l, fatura);
    if (valor > 0) itens.push({ ...l, valor, grupo: grupoDa(l.categoria, mapa), parcela: parcelaNaFatura(l, fatura) });
  }
  const soma = (lista) => arred(lista.reduce((s, x) => s + x.valor, 0));
  const agrupar = (chave) => {
    const m = new Map();
    for (const i of itens) {
      const k = String(i[chave] || "").trim() || (chave === "categoria" ? CATEGORIA_A_CLASSIFICAR : "?");
      m.set(k, arred((m.get(k) || 0) + i.valor));
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };

  const total = soma(itens);
  const deParcelasAntigas = soma(itens.filter((i) => i.fatura !== fatura || i.parcelaInicial > 1));
  const faltam = fixosQueFaltam(fixos, itens).map((f) => ({ ...f, valor: lerValor(f.valor_estimado) || 0 }));
  const fixosPrevistos = arred(faltam.reduce((s, f) => s + f.valor, 0));
  const comprometido = arred(total + fixosPrevistos);
  const periodo = periodoDaFatura(fatura, cartao);
  const diasRestantes = Math.max(0, diasEntre(hojeData, periodo.fim) + 1);
  const livre = arred(teto - comprometido);
  const proxima = somarMeses(fatura, 1);
  const naProxima = arred(lancamentos.reduce((s, l) => s + (l.fatura && mesesEntre(l.fatura, proxima) > 0 ? valorNaFatura(l, proxima) : 0), 0));

  return {
    fatura,
    periodo,
    teto,
    total,
    percentual: teto > 0 ? (total / teto) * 100 : 0,
    comprometido,
    percentualComprometido: teto > 0 ? (comprometido / teto) * 100 : 0,
    livre,
    diasRestantes,
    porDia: diasRestantes > 0 && livre > 0 ? livre / diasRestantes : 0,
    deParcelasAntigas,
    fixosQueFaltam: faltam,
    fixosPrevistos,
    porGrupo: agrupar("grupo"),
    porCategoria: agrupar("categoria"),
    porPessoa: agrupar("quem"),
    quantidade: itens.length,
    proxima: { fatura: proxima, jaComprometido: naProxima },
    itens,
  };
}

function barra(percentual, tamanho = 12) {
  const cheios = Math.max(0, Math.min(tamanho, Math.round((percentual / 100) * tamanho)));
  return "▓".repeat(cheios) + "░".repeat(tamanho - cheios);
}

function sinal(percentual) {
  if (percentual >= 100) return "🔴";
  if (percentual >= 85) return "🟠";
  if (percentual >= 65) return "🟡";
  return "🟢";
}

const pct = (n) => `${Math.round(n)}%`;
const dataCurta = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Texto do painel para o WhatsApp. */
export function textoDoPainel(r, { novidades = [], titulo = "💳 *Cartão*" } = {}) {
  const linhas = [];
  linhas.push(`${titulo} · fatura que vence ${dataCurta(r.periodo.vencimento)}/${r.periodo.vencimento.slice(0, 4)}`);
  linhas.push(`Compras de ${dataCurta(r.periodo.inicio)} a ${dataCurta(r.periodo.fim)}`);
  linhas.push("");
  linhas.push(`${sinal(r.percentualComprometido)} *${pct(r.percentual)} do teto* — ${reais(r.total)} de ${reaisCurto(r.teto)}`);
  linhas.push(barra(r.percentual));
  if (r.fixosPrevistos > 0) {
    linhas.push(`Com os fixos que ainda vão cair: ${reais(r.comprometido)} (${pct(r.percentualComprometido)})`);
  }
  if (r.livre > 0) {
    linhas.push(`Ainda cabe: *${reais(r.livre)}*` + (r.diasRestantes > 0 ? ` em ${r.diasRestantes} dia${r.diasRestantes > 1 ? "s" : ""} · até *${reaisCurto(r.porDia)}/dia*` : ""));
  } else {
    linhas.push(`⚠️ *Teto estourado em ${reais(-r.livre)}*`);
  }

  if (r.porGrupo.length) {
    linhas.push("");
    linhas.push("*Por tipo*");
    for (const [g, v] of r.porGrupo) linhas.push(`• ${g}: ${reais(v)} (${pct(r.total ? (v / r.total) * 100 : 0)})`);
  }
  if (r.porCategoria.length) {
    linhas.push("");
    linhas.push("*Por categoria*");
    for (const [c, v] of r.porCategoria.slice(0, 8)) linhas.push(`• ${c}: ${reais(v)}`);
    const resto = r.porCategoria.slice(8);
    if (resto.length) linhas.push(`• Outras ${resto.length}: ${reais(resto.reduce((s, [, v]) => s + v, 0))}`);
  }
  if (r.porPessoa.length > 1) {
    linhas.push("");
    linhas.push("*Por pessoa*: " + r.porPessoa.map(([p, v]) => `${p} ${reais(v)}`).join(" · "));
  }
  if (r.deParcelasAntigas > 0) {
    linhas.push("");
    linhas.push(`Parcelas de compras antigas nesta fatura: ${reais(r.deParcelasAntigas)}`);
  }
  if (r.fixosQueFaltam.length) {
    linhas.push(`Fixos que ainda não caíram: ${r.fixosQueFaltam.map((f) => (f.valor > 0 ? `${f.descricao} ~${reaisCurto(f.valor)}` : f.descricao)).join(", ")}`);
  }
  if (r.proxima.jaComprometido > 0) {
    linhas.push(`A próxima fatura já tem ${reais(r.proxima.jaComprometido)} em parcelas.`);
  }
  if (novidades.length) {
    linhas.push("");
    linhas.push(`*Novos desde o último painel* (${novidades.length})`);
    for (const n of novidades.slice(0, 10)) {
      linhas.push(`• ${n.quem ? n.quem + ": " : ""}${n.descricao || n.estabelecimento} ${reais(n.valor)}${n.parcela ? ` (${n.parcela})` : ""}`);
    }
    if (novidades.length > 10) linhas.push(`• e mais ${novidades.length - 10}`);
  }
  return linhas.join("\n");
}

/** Versão de uma linha só (para o template, que não aceita quebra de linha). */
export function resumoEmUmaLinha(r) {
  const grupos = r.porGrupo.slice(0, 4).map(([g, v]) => `${g} ${reaisCurto(v)}`).join(", ");
  return `${grupos || "nenhum gasto ainda"}. Ainda cabe ${reaisCurto(Math.max(0, r.livre))}` +
    (r.diasRestantes > 0 && r.livre > 0 ? ` (até ${reaisCurto(r.porDia)}/dia)` : "");
}

/** Faixas de alerta cruzadas ao passar de `antes` para `depois` (em %). */
export function alertasCruzados(antes, depois, faixas = [50, 70, 90, 100]) {
  return faixas.filter((f) => antes < f && depois >= f);
}

// ---------- Conciliação com a fatura exportada ----------

/**
 * Casa as linhas da fatura exportada com os lançamentos do WhatsApp:
 * mesmo valor (diferença de até R$ 0,05) e data próxima (até 4 dias) na primeira parcela;
 * nas parcelas seguintes, o valor da parcela e o número da parcela quando a fatura informa.
 */
export function conciliar(linhasFatura, lancamentos, fatura, categorias = [], regras = []) {
  const usados = new Set();
  const candidatos = lancamentos
    .map((l) => ({ l, valor: valorNaFatura(l, fatura), parcela: parcelaNaFatura(l, fatura) }))
    .filter((c) => c.valor > 0);

  const resultado = linhasFatura.map((linha) => {
    const valor = Math.abs(lerValor(linha.valor));
    const parcelaFatura = (String(linha.descricao).match(/(\d{1,2})\s*\/\s*(\d{1,2})/) || [])[0]?.replace(/\s/g, "");
    const pontuar = (c) => {
      if (usados.has(c.l.id) || Math.abs(c.valor - valor) > 0.05) return -1;
      let pontos = 1;
      if (parcelaFatura && c.parcela === parcelaFatura) pontos += 3;
      const d = normalizarData(linha.data);
      if (d && c.l.data_compra && c.l.fatura === fatura) {
        const dist = Math.abs(diasEntre(normalizarData(c.l.data_compra), d));
        if (dist <= 4) pontos += 2 - dist / 4;
        else if (!parcelaFatura) pontos -= 0.5;
      }
      return pontos;
    };
    let melhor = null;
    for (const c of candidatos) {
      const p = pontuar(c);
      if (p > 0 && (!melhor || p > melhor.p)) melhor = { c, p };
    }
    if (melhor) {
      usados.add(melhor.c.l.id);
      return { ...linha, valor, situacao: "conciliado", lancamento: melhor.c.l, categoria: melhor.c.l.categoria };
    }
    const sugestao = categoriaPorRegra(linha.descricao, regras) || categoriaPorPalavras(linha.descricao, categorias);
    return { ...linha, valor, situacao: sugestao ? "sugerido" : "a classificar", lancamento: null, categoria: sugestao };
  });

  const naoEncontrados = candidatos.filter((c) => !usados.has(c.l.id)).map((c) => ({ ...c.l, valor: c.valor, parcela: c.parcela }));
  return { linhas: resultado, naoEncontrados };
}

// ---------- Leitura do CSV da fatura exportada ----------

function separarCsv(linha, sep) {
  const campos = [];
  let atual = "";
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (c === '"') {
      if (aspas && linha[i + 1] === '"') { atual += '"'; i++; } else aspas = !aspas;
    } else if (c === sep && !aspas) { campos.push(atual.trim()); atual = ""; } else atual += c;
  }
  campos.push(atual.trim());
  return campos;
}

/**
 * Lê o CSV exportado do banco. Reconhece as colunas pelo nome
 * (data / descrição, lançamento, estabelecimento, title / valor, amount).
 * Devolve [{ data: "AAAA-MM-DD", descricao, valor }]. Pagamentos e créditos (valores negativos) ficam de fora.
 */
export function lerCsvFatura(texto) {
  const linhas = String(texto).replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!linhas.length) return [];
  const sep = (linhas[0].match(/;/g) || []).length > (linhas[0].match(/,/g) || []).length ? ";" : ",";
  const cab = separarCsv(linhas[0], sep).map((c) => SEM_ACENTO(c));
  const idx = (...nomes) => cab.findIndex((c) => nomes.some((n) => c.includes(n)));
  const iData = idx("data", "date");
  const iDesc = idx("descri", "lancamento", "estabelecimento", "title", "historico", "titulo");
  const iValor = idx("valor", "amount", "value", "r$");
  if (iData < 0 || iDesc < 0 || iValor < 0) throw new Error(`Não reconheci as colunas do CSV: ${linhas[0]}`);
  const saida = [];
  for (const l of linhas.slice(1)) {
    const c = separarCsv(l, sep);
    const bruto = String(c[iValor] || "").replace(/\s/g, "");
    // CSV com ponto decimal ("123.45") x formato brasileiro ("1.234,56")
    const valor = /^-?\d+\.\d{1,2}$/.test(bruto) ? Number(bruto) : lerValor(bruto);
    if (!Number.isFinite(valor) || valor <= 0) continue;
    saida.push({ data: normalizarData(c[iData]), descricao: c[iDesc] || "", valor });
  }
  return saida;
}
