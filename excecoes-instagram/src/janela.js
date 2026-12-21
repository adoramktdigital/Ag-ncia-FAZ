// Janela de envio dos lotes: de hora em hora, das 9h às 19h (padrão), no fuso da agência.
import { config } from "./config.js";

/** Hora (0-23) e dia da semana (0 = domingo) no fuso informado. */
export function horaLocal(agora = new Date(), fuso = config.fuso) {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: fuso, hour: "2-digit", hourCycle: "h23", weekday: "short" });
  const p = Object.fromEntries(fmt.formatToParts(agora).map((x) => [x.type, x.value]));
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { hora: Number(p.hour), diaSemana: dias[p.weekday] };
}

/** true se agora é um horário de envio de lote. */
export function dentroDaJanela(agora = new Date(), janela = config.janela, fuso = config.fuso) {
  const { hora, diaSemana } = horaLocal(agora, fuso);
  return janela.dias.includes(diaSemana) && hora >= janela.horaInicio && hora <= janela.horaFim;
}

/** Expressão do node-cron para "minuto 0 de cada hora da janela". Ex.: "0 9-19 * * 0,1,2,3,4,5,6". */
export function expressaoCron(janela = config.janela) {
  return `0 ${janela.horaInicio}-${janela.horaFim} * * ${janela.dias.join(",")}`;
}

/** "Chave da hora" (AAAA-MM-DD HH) usada para não mandar dois lotes na mesma hora. */
export function chaveDaHora(agora = new Date(), fuso = config.fuso) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(fmt.formatToParts(agora).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}`;
}
