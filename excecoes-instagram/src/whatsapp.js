// Envio pelo WhatsApp Cloud API. Para iniciar conversa com a equipe, a Meta exige template aprovado.
// O template tem um botão de link ("Ver no app") cujo final é o código do lote.
import { config } from "./config.js";

export async function enviarTemplateComLink({ para, template, parametros, sufixoLink }) {
  const corpo = {
    messaging_product: "whatsapp",
    to: para,
    type: "template",
    template: {
      name: template,
      language: { code: config.whatsapp.idioma },
      components: [
        { type: "body", parameters: parametros.map((p) => ({ type: "text", text: String(p) })) },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: sufixoLink }] },
      ],
    },
  };

  if (config.whatsapp.simulacao) {
    console.log("[WhatsApp simulação] enviaria:", JSON.stringify(corpo));
    return { simulacao: true, id: `simulado-${Date.now()}` };
  }

  const url = `https://graph.facebook.com/${config.whatsapp.versaoApi}/${config.whatsapp.phoneNumberId}/messages`;
  const resposta = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.whatsapp.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(`WhatsApp API ${resposta.status}: ${dados?.error?.message || "erro desconhecido"}`);
  return { id: dados?.messages?.[0]?.id || "" };
}
