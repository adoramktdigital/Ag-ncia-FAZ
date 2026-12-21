// Configuração lida do ambiente. Nada aqui é obrigatório para rodar os testes.

function lista(valor, padrao) {
  const texto = valor == null || valor === "" ? padrao : valor;
  return String(texto).split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n));
}

export const config = {
  fuso: process.env.TZ || "America/Sao_Paulo",

  janela: {
    horaInicio: Number(process.env.LOTES_HORA_INICIO ?? 9),
    horaFim: Number(process.env.LOTES_HORA_FIM ?? 19),
    dias: lista(process.env.LOTES_DIAS, "0,1,2,3,4,5,6"),
  },

  graveImediata: process.env.RECLAMACAO_GRAVE_IMEDIATA === "true",

  link: {
    base: process.env.LOTES_URL_BASE || "https://app.agenciafazmkt.com.br/portal/lote/{token}",
    validadeHoras: Number(process.env.LOTES_LINK_VALIDADE_H || 72),
  },

  whatsapp: {
    token: process.env.WHATSAPP_TOKEN || "",
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
    versaoApi: process.env.WHATSAPP_API_VERSION || "v23.0",
    simulacao: process.env.WHATSAPP_DRY_RUN !== "false",
    templateMencoes: process.env.TEMPLATE_MENCOES || "lote_mencoes",
    templateReclamacoes: process.env.TEMPLATE_RECLAMACOES || "lote_reclamacoes",
    idioma: process.env.TEMPLATE_IDIOMA || "pt_BR",
  },

  claude: {
    modelo: process.env.CLAUDE_MODEL || "claude-opus-5-5",
  },
};
