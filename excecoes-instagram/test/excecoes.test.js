import { test } from "node:test";
import assert from "node:assert/strict";
import { extrairEventos } from "../src/meta.js";
import { dentroDaJanela, expressaoCron, chaveDaHora } from "../src/janela.js";
import { montarLotes, parametrosDoLote, paraParametro, destinatariosDoItem } from "../src/lotes.js";
import { processarWebhook } from "../src/entrada.js";
import { executarLotes } from "../src/rotina.js";
import { classificarMensagem } from "../src/classificar.js";
import { criarRepositorioMemoria } from "../src/repositorio-memoria.js";

// ---------- payloads de exemplo no formato da Meta ----------
const CONTA_CAPIAU = "17841400000000001";
const CONTA_BAFO = "17841400000000002";

function webhookDirect(conta, mid, texto, anexos) {
  return {
    object: "instagram",
    entry: [{ id: conta, time: 1766329200, messaging: [{
      sender: { id: "9001" }, recipient: { id: conta }, timestamp: 1766329200000,
      message: { mid, ...(texto ? { text: texto } : {}), ...(anexos ? { attachments: anexos } : {}) },
    }] }],
  };
}
function webhookComentario(conta, id, texto, username = "cliente.bravo") {
  return {
    object: "instagram",
    entry: [{ id: conta, time: 1766329200, changes: [{ field: "comments", value: {
      id, text: texto, from: { id: "9002", username }, media: { id: "1800", media_product_type: "FEED" },
    } }] }],
  };
}
const story = (url) => [{ type: "story_mention", payload: { url } }];

// ---------- dados de exemplo ----------
function repoDeExemplo() {
  return criarRepositorioMemoria({
    clientes: [
      { id: 6, nome: "Capiau", contaIgId: CONTA_CAPIAU },
      { id: 2, nome: "Bafo da Prainha", contaIgId: CONTA_BAFO },
    ],
    contatos: [
      { id: 1, clienteId: 6, nome: "Isadora Morais", whatsapp: "5521900000001", papel: "social_media" },
      { id: 2, clienteId: 2, nome: "Isadora Morais", whatsapp: "5521900000001", papel: "social_media" },
      { id: 3, clienteId: 6, nome: "Seu Zé Gerente", whatsapp: "5521900000003", papel: "gestor" },
      { id: 4, clienteId: 2, nome: "Ana Gestora", whatsapp: "5521900000004", papel: "gestor", recebeReclamacoes: true },
      { id: 5, clienteId: 2, nome: "Sócio Desligado", whatsapp: "5521900000005", papel: "gestor", ativo: false },
    ],
  });
}

// Classificador falso: reclamação se tiver "frio", "demor" ou "passei mal".
async function classificarFalso({ texto }) {
  const t = texto.toLowerCase();
  if (t.includes("passei mal")) return { reclamacao: true, gravidade: "alta", resumo: "Passou mal depois de comer" };
  if (t.includes("fri") || t.includes("demor")) return { reclamacao: true, gravidade: "media", resumo: "Comida fria e demora" };
  return { reclamacao: false, gravidade: "nenhuma", resumo: "" };
}

// Horários em São Paulo (UTC-3)
const as = (hhmm, dia = "2026-12-21") => new Date(`${dia}T${hhmm}:00-03:00`);

// ---------- testes ----------
test("lê story, Direct e comentário do webhook e ignora o que a própria conta mandou", () => {
  const ev = extrairEventos(webhookDirect(CONTA_CAPIAU, "m1", "", story("https://lookaside.fbsbx.com/x")));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].tipo, "story_mention");
  assert.equal(ev[0].midiaUrl, "https://lookaside.fbsbx.com/x");

  const dm = extrairEventos(webhookDirect(CONTA_CAPIAU, "m2", "Oi"));
  assert.equal(dm[0].tipo, "direct");

  const eco = webhookDirect(CONTA_CAPIAU, "m3", "resposta");
  eco.entry[0].messaging[0].message.is_echo = true;
  assert.equal(extrairEventos(eco).length, 0);

  const c = extrairEventos(webhookComentario(CONTA_CAPIAU, "c1", "Comida fria"));
  assert.equal(c[0].tipo, "comentario");
  assert.equal(c[0].autorUsername, "cliente.bravo");
  assert.equal(c[0].recebidaEm, new Date(1766329200 * 1000).toISOString());

  const proprio = webhookComentario(CONTA_CAPIAU, "c2", "Obrigado!");
  proprio.entry[0].changes[0].value.from.id = CONTA_CAPIAU;
  assert.equal(extrairEventos(proprio).length, 0);
});

test("janela: de hora em hora das 9h às 19h", () => {
  assert.equal(dentroDaJanela(as("08:59")), false);
  assert.equal(dentroDaJanela(as("09:00")), true);
  assert.equal(dentroDaJanela(as("19:00")), true);
  assert.equal(dentroDaJanela(as("19:59")), true); // ainda é a hora das 19
  assert.equal(dentroDaJanela(as("20:00")), false);
  assert.equal(expressaoCron({ horaInicio: 9, horaFim: 19, dias: [1, 2, 3, 4, 5, 6] }), "0 9-19 * * 1,2,3,4,5,6");
  assert.equal(chaveDaHora(as("14:37")), "2026-12-21 14");
  assert.equal(dentroDaJanela(as("10:00"), { horaInicio: 9, horaFim: 19, dias: [1, 2, 3, 4, 5, 6] }, "America/Sao_Paulo"), true);
  assert.equal(dentroDaJanela(as("10:00", "2026-12-20"), { horaInicio: 9, horaFim: 19, dias: [1, 2, 3, 4, 5, 6] }), false); // domingo
});

test("destinatários: menção só para social media; reclamação para social media e gestores", () => {
  const contatos = [
    { id: 1, papel: "social_media", whatsapp: "1" },
    { id: 2, papel: "gestor", whatsapp: "2" },
    { id: 3, papel: "gestor", whatsapp: "3", recebeReclamacoes: false },
    { id: 4, papel: "gestor", whatsapp: "" },
  ];
  assert.deepEqual(destinatariosDoItem({ tipo: "mencao" }, contatos).map((c) => c.id), [1]);
  assert.deepEqual(destinatariosDoItem({ tipo: "reclamacao" }, contatos).map((c) => c.id), [1, 2]);
});

test("parâmetro de template sem quebra de linha e com limite", () => {
  assert.equal(paraParametro("a\nb\t c     d"), "a b c d");
  assert.equal(paraParametro(""), "-");
  assert.equal(paraParametro("x".repeat(20), 10).length, 10);
});

test("lotes juntam as contas da mesma social media numa mensagem só", () => {
  const itens = [
    { id: 1, tipo: "mencao", clienteId: 6 },
    { id: 2, tipo: "mencao", clienteId: 6 },
    { id: 3, tipo: "mencao", clienteId: 2 },
    { id: 4, tipo: "reclamacao", clienteId: 2, gravidade: "media", resumo: "Demora no atendimento" },
    { id: 5, tipo: "reclamacao", clienteId: 6, gravidade: "alta", resumo: "Cliente passou mal" },
  ];
  const contatos = {
    6: [{ id: 1, nome: "Isadora Morais", whatsapp: "111", papel: "social_media" }, { id: 3, nome: "Zé", whatsapp: "333", papel: "gestor" }],
    2: [{ id: 2, nome: "Isadora Morais", whatsapp: "111", papel: "social_media" }, { id: 4, nome: "Ana", whatsapp: "444", papel: "gestor" }],
  };
  const lotes = montarLotes(itens, (id) => contatos[id]);
  const nomes = { 6: "Capiau", 2: "Bafo da Prainha" };
  const nome = (id) => nomes[id];

  const mencoesIsa = lotes.find((l) => l.tipo === "mencao" && l.destinatario.whatsapp === "111");
  assert.equal(mencoesIsa.itens.length, 3);
  assert.deepEqual(parametrosDoLote(mencoesIsa, nome), ["Isadora", "3", "Capiau (2), Bafo da Prainha (1)"]);

  const reclIsa = lotes.find((l) => l.tipo === "reclamacao" && l.destinatario.whatsapp === "111");
  const p = parametrosDoLote(reclIsa, nome);
  assert.equal(p[1], "2");
  assert.equal(p[3], "🔴 Capiau: Cliente passou mal | Bafo da Prainha: Demora no atendimento"); // grave primeiro

  // Cada gestor só recebe a reclamação do próprio restaurante
  assert.deepEqual(lotes.find((l) => l.destinatario.whatsapp === "333").itens.map((i) => i.id), [5]);
  assert.deepEqual(lotes.find((l) => l.destinatario.whatsapp === "444").itens.map((i) => i.id), [4]);
  assert.equal(lotes.length, 4);
});

test("fluxo completo: webhook → exceções → lote das 10h → nada repete às 11h", async () => {
  const repo = repoDeExemplo();
  const deps = { repo, classificar: classificarFalso, guardarMidia: async (url) => url.replace("lookaside", "storage") };

  const d1 = await processarWebhook(webhookDirect(CONTA_CAPIAU, "s1", "", story("https://lookaside.fbsbx.com/a")), deps);
  assert.deepEqual(d1.map((d) => [d.acao, d.bloquearResposta]), [["mencao_guardada", false]]);

  const d2 = await processarWebhook(webhookDirect(CONTA_BAFO, "d1", "Qual o horário?"), deps);
  assert.deepEqual(d2.map((d) => [d.acao, d.bloquearResposta]), [["nao_e_reclamacao", false]]);

  const d3 = await processarWebhook(webhookComentario(CONTA_BAFO, "c9", "Esperei 1h e a comida veio fria"), deps);
  assert.deepEqual(d3.map((d) => [d.acao, d.bloquearResposta]), [["reclamacao_guardada", true]]);

  // A Meta reenviou o mesmo webhook: não duplica
  const d4 = await processarWebhook(webhookComentario(CONTA_BAFO, "c9", "Esperei 1h e a comida veio fria"), deps);
  assert.equal(d4[0].acao, "repetido");

  const desconhecida = await processarWebhook(webhookDirect("999", "x1", "oi"), deps);
  assert.equal(desconhecida[0].acao, "conta_desconhecida");

  assert.equal(repo._estado.excecoes.length, 2);
  assert.equal(repo._estado.excecoes[0].midiaUrl, "https://storage.fbsbx.com/a");

  // Fora da janela: nada sai
  const enviados = [];
  const enviar = async (m) => { enviados.push(m); return { id: `wamid.${enviados.length}` }; };
  const r0 = await executarLotes({ repo, enviar, agora: as("07:30") });
  assert.equal(r0.foraDaJanela, true);
  assert.equal(enviados.length, 0);

  // 10h: menção para a Isadora; reclamação para a Isadora e a Ana (o sócio desligado não recebe)
  const r1 = await executarLotes({ repo, enviar, agora: as("10:00") });
  assert.equal(r1.enviados, 3);
  const porPessoa = enviados.map((e) => `${e.para}:${e.template}`).sort();
  assert.deepEqual(porPessoa, [
    "5521900000001:lote_mencoes",
    "5521900000001:lote_reclamacoes",
    "5521900000004:lote_reclamacoes",
  ]);
  const recl = enviados.find((e) => e.template === "lote_reclamacoes" && e.para === "5521900000004");
  assert.deepEqual(recl.parametros, ["Ana", "1", "Bafo da Prainha (1)", "Bafo da Prainha: Comida fria e demora"]);
  assert.ok(recl.sufixoLink.length >= 20);

  // O link abre os itens do lote
  const lote = await repo.lotePorToken(recl.sufixoLink, as("10:05"));
  assert.equal(lote.itens[0].texto, "Esperei 1h e a comida veio fria");
  assert.equal(await repo.lotePorToken(recl.sufixoLink, as("10:00", "2026-12-25")), null); // expirou

  // Rodar de novo na mesma hora ou na próxima não repete nada
  assert.equal((await executarLotes({ repo, enviar, agora: as("10:20") })).enviados, 0);
  assert.equal((await executarLotes({ repo, enviar, agora: as("11:00") })).enviados, 0);
  assert.equal(enviados.length, 3);

  // Chega uma menção nova: às 12h só ela vai, só para a social media
  await processarWebhook(webhookDirect(CONTA_BAFO, "s2", "", story("https://lookaside.fbsbx.com/b")), deps);
  await executarLotes({ repo, enviar, agora: as("12:00") });
  assert.equal(enviados.length, 4);
  assert.deepEqual(enviados[3].parametros, ["Isadora", "1", "Bafo da Prainha (1)"]);
});

test("se o WhatsApp falhar, o lote é tentado de novo na hora seguinte", async () => {
  const repo = repoDeExemplo();
  await processarWebhook(webhookDirect(CONTA_CAPIAU, "s1", "", story("https://x")), { repo, classificar: classificarFalso });
  let falhar = true;
  const enviados = [];
  const enviar = async (m) => { if (falhar) throw new Error("rede"); enviados.push(m); return { id: "ok" }; };

  const r1 = await executarLotes({ repo, enviar, agora: as("09:00") });
  assert.equal(r1.erros, 1);
  falhar = false;
  const r2 = await executarLotes({ repo, enviar, agora: as("10:00") });
  assert.equal(r2.enviados, 1);
  assert.equal(enviados.length, 1);
});

test("menção já tratada no app (repostada/descartada) não entra em lote", async () => {
  const repo = repoDeExemplo();
  await processarWebhook(webhookDirect(CONTA_CAPIAU, "s1", "", story("https://x")), { repo, classificar: classificarFalso });
  await repo.mudarStatus(1, "descartada");
  const r = await executarLotes({ repo, enviar: async () => ({ id: "x" }), agora: as("09:00") });
  assert.equal(r.lotes, 0);
});

test("classificador: monta a chamada certa e lê o JSON; mensagem vazia nem chama a IA", async () => {
  let pedido;
  const clienteFalso = { beta: { messages: { create: async (p) => {
    pedido = p;
    return { stop_reason: "end_turn", content: [{ type: "text", text: '{"reclamacao":true,"gravidade":"media","resumo":"Pedido\\nerrado"}' }] };
  } } } };
  const r = await classificarMensagem({ texto: "Veio tudo errado", canal: "direct", nomeCliente: "Capiau" }, { cliente: clienteFalso });
  assert.deepEqual(r, { reclamacao: true, gravidade: "media", resumo: "Pedido errado" });
  assert.equal(pedido.output_config.format.type, "json_schema");
  assert.match(pedido.messages[0].content, /Capiau/);

  const vazio = await classificarMensagem({ texto: "🔥", canal: "direct" }, { cliente: { beta: { messages: { create: () => { throw new Error("não devia chamar"); } } } } });
  assert.equal(vazio.reclamacao, false);

  const recusa = await classificarMensagem({ texto: "texto qualquer", canal: "direct" }, { cliente: { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } } });
  assert.equal(recusa.reclamacao, true); // na dúvida, uma pessoa vê
});
