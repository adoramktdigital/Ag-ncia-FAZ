// Prepara a planilha do Google: cria as abas das funções ligadas (MODULOS),
// os cabeçalhos, os menus de opções e as configurações padrão.
// Uso: npm run setup-planilha
import { garantirAbas, lerTabela, adicionarLinha, aplicarListas } from "../src/planilha.js";
import { estruturaAtiva, CONFIG_PADRAO, LISTAS, FORMATOS } from "../src/dados.js";
import { config } from "../src/config.js";

const estrutura = estruturaAtiva();
const novas = await garantirAbas(estrutura);
console.log(`Funções ligadas: ${config.modulos.join(", ")}`);
console.log(novas.length ? `Abas criadas: ${novas.join(", ")}` : "Todas as abas já existiam.");

for (const aba of Object.keys(estrutura)) {
  await aplicarListas(aba, LISTAS[aba], FORMATOS[aba]);
}

// Configurações de cada função só aparecem se a função estiver ligada.
const daFuncao = (chave) =>
  chave.startsWith("acompanhamento_") ? config.ligado("acompanhamentos")
  : chave.startsWith("agenda_") ? config.ligado("agenda")
  : ["nome_secretaria", "informacoes_empresa"].includes(chave) ? config.ligado("ia")
  : chave === "encaminhar_respostas" ? !config.ligado("ia")
  : true;

const existentes = new Set((await lerTabela("Config")).map((l) => l.chave));
for (const [chave, valor, explicacao] of CONFIG_PADRAO) {
  if (existentes.has(chave) || !daFuncao(chave)) continue;
  await adicionarLinha("Config", { chave, valor, explicacao });
  console.log(`Config adicionada: ${chave}`);
}
console.log("Planilha pronta! Preencha a aba Config (principalmente telefone_humano e chave_pix).");

// ---------- Controle do cartão (MODULOS com "cartao") ----------
if (config.ligado("cartao")) {
  const { ESTRUTURA_CARTAO, LISTAS_CARTAO, FORMATOS_CARTAO, CONFIG_CARTAO_PADRAO } = await import("../src/cartao/index.js");
  const { CATEGORIAS_PADRAO } = await import("../src/cartao/regras.js");
  const planilha = config.cartao.planilhaId;
  const criadas = await garantirAbas(ESTRUTURA_CARTAO, planilha);
  console.log(criadas.length ? `Cartão: abas criadas: ${criadas.join(", ")}` : "Cartão: todas as abas já existiam.");
  for (const aba of Object.keys(ESTRUTURA_CARTAO)) {
    await aplicarListas(aba, LISTAS_CARTAO[aba], FORMATOS_CARTAO[aba], planilha);
  }
  const cfgExistente = new Set((await lerTabela("Cartao_Config", planilha)).map((l) => l.chave));
  for (const [chave, valor, explicacao] of CONFIG_CARTAO_PADRAO) {
    if (!cfgExistente.has(chave)) await adicionarLinha("Cartao_Config", { chave, valor, explicacao }, planilha);
  }
  if (!(await lerTabela("Cartao_Categorias", planilha)).length) {
    for (const [categoria, grupo, palavras_chave] of CATEGORIAS_PADRAO) {
      await adicionarLinha("Cartao_Categorias", { categoria, grupo, palavras_chave }, planilha);
    }
    console.log("Cartão: categorias iniciais gravadas (edite à vontade na aba Cartao_Categorias).");
  }
  if (!(await lerTabela("Cartao_Fixos", planilha)).length) {
    for (const [descricao, palavras_chave] of [["Light", "light"], ["TIM", "tim"]]) {
      await adicionarLinha("Cartao_Fixos", { descricao, categoria: "Contas Básicas", valor_estimado: "", palavras_chave }, planilha);
    }
  }
  console.log("Cartão: preencha a aba Cartao_Pessoas (nome e WhatsApp de quem usa o cartão) e o valor médio dos fixos em Cartao_Fixos.");
}
