// Controle do cartão: regras puras e fluxo completo com planilha em memória,
// WhatsApp em simulação e um servidor falso no lugar da API do Claude.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// ---- planilha em memória ----
const abas = {
  Config: [{ chave: "telefone_humano", valor: "5521900000000" }],
  Conversas: [],
  Cartao_Lancamentos: [],
  Cartao_Categorias: [],
  Cartao_Fixos: [{ descricao: "Light", categoria: "Contas Básicas", valor_estimado: "R$ 400,00", palavras_chave: "light" }],
  Cartao_Pessoas: [
    { nome: "Rapha", telefone: "21 98888-1111" },
    { nome: "Jéssica", telefone: "21 97777-2222" },
  ],
  Cartao_Config: [{ chave: "teto_fatura", valor: "1000" }, { chave: "melhor_dia_compra", valor: "11" }, { chave: "dia_vencimento", valor: "15" }],
};
const comLinha = (aba) => (abas[aba] || []).map((o, i) => ({ ...o, _linha: i + 2 }));
mock.module("../src/planilha.js", { namedExports: {
  lerTabela: async (aba) => comLinha(aba),
  adicionarLinha: async (aba, obj) => { (abas[aba] ||= []).push({ ...obj }); },
  atualizarLinha: async (aba, linha, campos) => { Object.assign(abas[aba][linha - 2], campos); },
  garantirAbas: async () => [],
  aplicarListas: async () => {},
} });

// ---- WhatsApp: captura o que seria enviado ----
const enviados = [];
process.env.WHATSAPP_DRY_RUN = "true";
process.env.MODULOS = "cobrancas,cartao";
process.env.GOOGLE_SHEET_ID = "x";
process.env.WHATSAPP_PHONE_NUMBER_ID = "1"; process.env.WHATSAPP_TOKEN = "x"; process.env.WHATSAPP_VERIFY_TOKEN = "x";
delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN;
const logOriginal = console.log;
console.log = (...a) => { if (String(a[0]).includes("[WhatsApp simulação]")) enviados.push(JSON.parse(a[1])); };

const regras = await import("../src/cartao/regras.js");
const { receberMensagem } = await import("../src/atendimento.js");
const { executarRotinas } = await import("../src/rotinas/index.js");
const { hoje } = await import("../src/util/datas.js");

after(() => { console.log = logOriginal; });

const RAPHA = "5521988881111";
const JESSICA = "5521977772222";
let seq = 0;
const mandar = (de, texto, extra = {}) => receberMensagem({ id: `m${++seq}`, de, nome: "", tipo: "text", texto, ...extra });
const esperar = (ms = 4600) => new Promise((r) => setTimeout(r, ms));
const textosPara = (tel) => enviados.filter((e) => e.to === tel && e.type === "text").map((e) => e.text.body);

// ---------- regras ----------

const cartao = { melhorDia: 11, diaVencimento: 15 };

test("fatura de cada compra conforme o dia em que o cartão vira", () => {
  assert.equal(regras.faturaDaCompra("2026-12-10", cartao), "2026-12");
  assert.equal(regras.faturaDaCompra("2026-12-11", cartao), "2027-01");
  assert.equal(regras.faturaDaCompra("2027-01-10", cartao), "2027-01");
  assert.equal(regras.faturaDaCompra("2027-01-11", cartao), "2027-02");
  // vencimento antes do dia de virada (fecha 28, vence 5 do mês seguinte)
  assert.equal(regras.faturaDaCompra("2026-11-27", { melhorDia: 28, diaVencimento: 5 }), "2026-12");
  assert.equal(regras.faturaDaCompra("2026-11-28", { melhorDia: 28, diaVencimento: 5 }), "2027-01");
  assert.deepEqual(regras.periodoDaFatura("2027-01", cartao), { inicio: "2026-12-11", fim: "2027-01-10", vencimento: "2027-01-15" });
});

test("parcelas caem uma por fatura, inclusive compras antigas vindas do print", () => {
  const nova = regras.normalizarLancamento({ id: "A", valor_total: "R$ 900,00", parcelas: "3", parcela_inicial: "1", fatura_inicial: "2027-01" });
  assert.equal(regras.valorNaFatura(nova, "2026-12"), 0);
  assert.equal(regras.valorNaFatura(nova, "2027-01"), 300);
  assert.equal(regras.valorNaFatura(nova, "2027-03"), 300);
  assert.equal(regras.valorNaFatura(nova, "2027-04"), 0);
  assert.equal(regras.parcelaNaFatura(nova, "2027-02"), "2/3");
  // print mostra 8/10 na fatura de janeiro: sobram 8, 9 e 10
  const antiga = regras.normalizarLancamento({ id: "B", valor_parcela: "150", parcelas: "10", parcela_inicial: "8", fatura_inicial: "2027-01" });
  assert.equal(regras.valorNaFatura(antiga, "2027-03"), 150);
  assert.equal(regras.valorNaFatura(antiga, "2027-04"), 0);
  const cancelado = regras.normalizarLancamento({ id: "C", valor_total: "50", fatura_inicial: "2027-01", situacao: "cancelado" });
  assert.equal(regras.valorNaFatura(cancelado, "2027-01"), 0);
});

test("entende mensagens simples sem IA", () => {
  const cats = regras.CATEGORIAS_PADRAO.map(([categoria, grupo, palavras_chave]) => ({ categoria, grupo, palavras_chave }));
  const [a] = regras.entenderSemIA("230 mercado", cats);
  assert.equal(a.valor, 230); assert.equal(a.parcelas, 1); assert.equal(a.categoria, "Alimentação");
  const [b] = regras.entenderSemIA("R$ 1.200,50 oficina do carro em 3x", cats);
  assert.equal(b.valor, 1200.5); assert.equal(b.parcelas, 3); assert.equal(b.valor_e_parcela, false);
  assert.equal(b.categoria, "Serviços de Oficina");
  const [c] = regras.entenderSemIA("3x de 150 farmácia", cats);
  assert.equal(c.valor, 150); assert.equal(c.parcelas, 3); assert.equal(c.valor_e_parcela, true);
  const l = regras.montarLancamento(c, { cartao, hojeData: "2026-12-15" });
  assert.equal(l.valor_total, 450); assert.equal(l.fatura_inicial, "2027-01");
  assert.deepEqual(regras.entenderSemIA("bom dia!", cats), []);
});

test("painel soma por tipo, conta fixos que faltam e calcula o ritmo", () => {
  const cats = regras.CATEGORIAS_PADRAO.map(([categoria, grupo, palavras_chave]) => ({ categoria, grupo, palavras_chave }));
  const lancs = [
    { id: "1", quem: "Rapha", descricao: "Mercado", categoria: "Alimentação", valor_total: "3000", fatura_inicial: "2027-01" },
    { id: "2", quem: "Jéssica", descricao: "Restaurante", categoria: "Alimentação Fora", valor_total: "1500", fatura_inicial: "2027-01" },
    { id: "3", quem: "Rapha", descricao: "TIM", estabelecimento: "TIM SA", categoria: "Contas Básicas", valor_total: "200", fatura_inicial: "2027-01" },
    { id: "4", quem: "Rapha", descricao: "Pneus", categoria: "Peças de Carros", valor_parcela: "500", parcelas: "4", parcela_inicial: "2", fatura_inicial: "2026-12" },
  ].map(regras.normalizarLancamento);
  const fixos = [{ descricao: "Light", valor_estimado: "400", palavras_chave: "light" }, { descricao: "TIM", valor_estimado: "200", palavras_chave: "tim" }];
  const r = regras.resumoDaFatura({ lancamentos: lancs, categorias: cats, fixos, cartao, fatura: "2027-01", hojeData: "2026-12-21", teto: 15000 });
  assert.equal(r.total, 5200);
  assert.equal(r.deParcelasAntigas, 500);
  assert.deepEqual(r.fixosQueFaltam.map((f) => f.descricao), ["Light"]);
  assert.equal(r.comprometido, 5600);
  assert.equal(r.diasRestantes, 21); // 21/12 a 10/01
  assert.equal(r.porGrupo[0][0], "Essencial");
  assert.equal(r.proxima.jaComprometido, 500); // parcela 4/4 do pneu
  const texto = regras.textoDoPainel(r);
  assert.match(texto, /35% do teto/);
  assert.match(texto, /Reparo de Lotes: R\$ 500,00/);
  assert.match(texto, /Fixos que ainda não caíram: Light/);
  assert.deepEqual(regras.alertasCruzados(45, 72), [50, 70]);
});

test("regras de classificação: curinga e a regra de baixo vence", () => {
  const lista = [{ padrao: "MERCADOLIVRE", categoria: "Compras pessoais" }, { padrao: "MERCADOLIVRE*PECA", categoria: "Peças de Carros" }];
  assert.equal(regras.categoriaPorRegra("MERCADOLIVRE*AUTOPECAS", lista), "Peças de Carros");
  assert.equal(regras.categoriaPorRegra("BRASA", [{ padrao: "brasa", categoria: "A" }, { padrao: "BRASA", categoria: "B" }]), "B");
  assert.equal(regras.categoriaPorRegra("MERCADOLIVRE*FRIOPECA", lista), "Peças de Carros");
  assert.equal(regras.categoriaPorRegra("mercadolivre*easyshop", lista), "Compras pessoais");
  assert.equal(regras.categoriaPorRegra("PADARIA", lista), "");
  const espaco = [{ padrao: "BAR ", categoria: "Alimentação Fora" }, { padrao: "BARBEARIA", categoria: "Cuidados Pessoais" }];
  assert.equal(regras.categoriaPorRegra("BAR DO ZE", espaco.slice(0, 1)), "Alimentação Fora");
  assert.equal(regras.categoriaPorRegra("BARBEARIA DO ZE", espaco.slice(0, 1)), "");
  const noventaENove = [{ padrao: "99*", categoria: "Transporte" }];
  assert.equal(regras.categoriaPorRegra("99*POP", noventaENove), "Transporte");
  assert.equal(regras.categoriaPorRegra("PROPIG *58999470 CRIST", noventaENove), "");
  const { linhas } = regras.conciliar([{ data: "2026-12-01", descricao: "MERCADOLIVRE*FRIOPECA 2/10", valor: 322.95 }], [], "2027-01", [], lista);
  assert.equal(linhas[0].categoria, "Peças de Carros");
});

test("conciliação casa a fatura exportada com o que foi descrito", () => {
  const cats = regras.CATEGORIAS_PADRAO.map(([categoria, grupo, palavras_chave]) => ({ categoria, grupo, palavras_chave }));
  const lancs = [
    { id: "L1", data_compra: "2026-12-12", descricao: "Peça do Gol do leilão", categoria: "Peças de Carros", valor_total: "389,90", fatura_inicial: "2027-01" },
    { id: "L2", data_compra: "2026-11-02", descricao: "Geladeira", categoria: "Moradia", valor_parcela: "250", parcelas: "10", parcela_inicial: "1", fatura_inicial: "2026-11" },
    { id: "L3", data_compra: "2026-12-20", descricao: "Jantar", categoria: "Alimentação Fora", valor_total: "180", fatura_inicial: "2027-01" },
  ].map(regras.normalizarLancamento);
  const csv = "data;lançamento;valor\n12/12/2026;MERCPAGO*JOSEAUTOPECAS;389,90\n02/11/2026;MAGAZINE LUIZA 3/10;250,00\n22/12/2026;DROGARIA RAIA;45,00\n05/12/2026;PAGAMENTO RECEBIDO;-3000,00";
  const linhas = regras.lerCsvFatura(csv);
  assert.equal(linhas.length, 3);
  const { linhas: r, naoEncontrados } = regras.conciliar(linhas, lancs, "2027-01", cats);
  assert.equal(r[0].lancamento.id, "L1");
  assert.equal(r[1].lancamento.id, "L2");
  assert.equal(r[2].situacao, "sugerido");
  assert.equal(r[2].categoria, "Saúde e Educação");
  assert.deepEqual(naoEncontrados.map((l) => l.id), ["L3"]);
  // CSV do Nubank (vírgula e ponto decimal)
  assert.deepEqual(regras.lerCsvFatura("date,title,amount\n2026-12-14,Ifood,52.30"), [{ data: "2026-12-14", descricao: "Ifood", valor: 52.3 }]);
});

// ---------- fluxo pelo WhatsApp ----------

test("gasto mandado no WhatsApp é registrado e responde com o percentual", async () => {
  mandar(RAPHA, "230 mercado");
  await esperar();
  assert.equal(abas.Cartao_Lancamentos.length, 1);
  const l = abas.Cartao_Lancamentos[0];
  assert.equal(l.quem, "Rapha");
  assert.equal(l.valor_total, 230);
  assert.equal(l.categoria, "Alimentação");
  assert.equal(l.data_compra, hoje());
  const resposta = textosPara(RAPHA).at(-1);
  assert.match(resposta, /Anotado, Rapha/);
  assert.match(resposta, /23% do teto/);
  // A conversa do cartão não vai para a aba Conversas da agência
  assert.equal(abas.Conversas.length, 0);
  // A Jéssica não falou nas últimas 24h: não recebe o aviso solto (só o painel, por template)
  assert.equal(textosPara(JESSICA).length, 0);
});

test("parcelado, alerta de faixa do teto e aviso para a outra pessoa", async () => {
  mandar(JESSICA, "painel");
  await esperar();
  assert.match(textosPara(JESSICA).at(-1), /do teto/);
  mandar(JESSICA, "1.200 oficina do carro do leilão em 3x");
  await esperar();
  const l = abas.Cartao_Lancamentos.at(-1);
  assert.equal(l.parcelas, 3);
  assert.equal(l.valor_parcela, 400);
  // 230 + 400 = 630 de 1000: cruza 50%
  const alertas = enviados.filter((e) => e.type === "template" || /Atingimos 50%/.test(e.text?.body || ""));
  assert.ok(textosPara(JESSICA).some((t) => /Atingimos 50%/.test(t)));
  assert.ok(alertas.some((e) => e.to === RAPHA)); // Rapha falou há pouco: recebe o alerta em texto
});

test("desfazer, recategorizar e comandos", async () => {
  mandar(RAPHA, "45 coisa estranha");
  await esperar();
  const id = abas.Cartao_Lancamentos.at(-1).id;
  assert.match(textosPara(RAPHA).at(-1), new RegExp(`${id} = Alimentação`));
  mandar(RAPHA, `${id} = saude`);
  await esperar();
  assert.equal(abas.Cartao_Lancamentos.at(-1).categoria, "Saúde e Educação");
  mandar(RAPHA, "desfazer");
  await esperar();
  assert.equal(abas.Cartao_Lancamentos.at(-1).situacao, "cancelado");
  assert.match(textosPara(RAPHA).at(-1), /Desfeito/);
});

test("painel dos horários vai para todos, com template para quem está fora da janela", async () => {
  abas.Cartao_Pessoas.push({ nome: "Sem conversa", telefone: "21 96666-3333" });
  const antes = enviados.length;
  const r = await executarRotinas(["cartao"]);
  assert.equal(r.cartao.enviadas, 3);
  const novos = enviados.slice(antes);
  assert.ok(novos.some((e) => e.to === RAPHA && e.type === "text" && /Por tipo/.test(e.text.body)));
  const tpl = novos.find((e) => e.to === "5521966663333");
  assert.equal(tpl.type, "template");
  assert.equal(tpl.template.name, "cartao_resumo");
  assert.equal(tpl.template.components[0].parameters.length, 6);
  const cfg = Object.fromEntries(abas.Cartao_Config.map((c) => [c.chave, c.valor]));
  assert.ok(cfg.ultimo_painel);
});

// ---------- print com o Claude (servidor falso) ----------

test("print da fatura é lido pela IA e as parcelas entram", async () => {
  const pedidos = [];
  const servidor = http.createServer((req, res) => {
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      pedidos.push(JSON.parse(corpo));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({
        id: "msg", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: "text", text: JSON.stringify({ intencao: "registrar", observacao: "", lancamentos: [
          { descricao: "Pneus", estabelecimento: "PNEUSTORE", valor: 250, valor_e_parcela: true, parcelas: 6, parcela_atual: 2, data: "2026-11-20", fatura: "2027-01", categoria: "Peças de Carros" },
        ] }) }],
      }));
    });
  });
  await new Promise((r) => servidor.listen(0, r));
  process.env.ANTHROPIC_API_KEY = "teste";
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${servidor.address().port}`;
  // A mídia é baixada da Meta: troca o fetch só para as URLs do Graph.
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("graph.facebook.com/v")) return new Response(JSON.stringify({ url: "https://midia.exemplo/arquivo", mime_type: "image/jpeg" }), { status: 200 });
    if (u.startsWith("https://midia.exemplo")) return new Response(Buffer.from("imagem"), { status: 200 });
    return fetchOriginal(url, opts);
  };
  try {
    const total = abas.Cartao_Lancamentos.length;
    mandar(RAPHA, "[cliente enviou uma imagem]", { tipo: "image", legenda: "", midia: { id: "MID1", mime: "image/jpeg" } });
    await esperar(5500);
    assert.equal(abas.Cartao_Lancamentos.length, total + 1);
    const l = abas.Cartao_Lancamentos.at(-1);
    assert.equal(l.origem, "print");
    assert.equal(l.parcela_inicial, 2);
    assert.equal(l.valor_total, 1500);
    const pedido = pedidos[0];
    assert.equal(pedido.messages[0].content[0].type, "image");
    assert.equal(pedido.output_config.format.type, "json_schema");
    assert.match(pedido.system, /Rapha/);
  } finally {
    globalThis.fetch = fetchOriginal;
    delete process.env.ANTHROPIC_API_KEY;
    servidor.close();
  }
});
