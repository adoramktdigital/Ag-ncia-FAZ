// Ponto de entrada para plugar no App da FAZ.
//
//   import { processarWebhook, agendarLotes, enviarImediato } from "excecoes-instagram";
//
//   // 1) no handler do webhook do Instagram que já existe:
//   const decisoes = await processarWebhook(req.body, { repo, guardarMidia,
//     aoGrave: (e) => enviarImediato(e, { repo }) });
//   const bloquear = new Set(decisoes.filter((d) => d.bloquearResposta).map((d) => d.idExterno));
//   // ...as respostas automáticas pulam as mensagens cujo id está em `bloquear`.
//
//   // 2) ao subir o servidor:
//   agendarLotes({ repo });
import cron from "node-cron";
import { config } from "./config.js";
import { expressaoCron } from "./janela.js";
import { executarLotes } from "./rotina.js";

export { processarWebhook, processarEventos } from "./entrada.js";
export { executarLotes, enviarImediato } from "./rotina.js";
export { extrairEventos } from "./meta.js";
export { classificarMensagem, CRITERIO } from "./classificar.js";
export { criarRepositorioMemoria } from "./repositorio-memoria.js";

/** Agenda os lotes de hora em hora dentro da janela (padrão: 9h às 19h, todos os dias). */
export function agendarLotes({ repo, enviar }) {
  const expressao = expressaoCron();
  cron.schedule(expressao, async () => {
    try {
      console.log("[Exceções] Lote:", await executarLotes({ repo, enviar }));
    } catch (e) {
      console.error("[Exceções] Rotina de lotes falhou:", e);
    }
  }, { timezone: config.fuso });
  console.log(`[Exceções] Lotes agendados (${expressao}, ${config.fuso}).`);
}
