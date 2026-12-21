// Leitura dos webhooks do Instagram (Graph API / Instagram API with Instagram Login).
// É o MESMO webhook que já alimenta as respostas automáticas: este módulo só lê os eventos
// de novo, depois que o app já os recebeu. Não precisa de um segundo webhook na Meta.
//
// Campos que precisam estar assinados no app da Meta:
//   - messages  → Direct e menções em stories (chegam como Direct com anexo "story_mention")
//   - comments  → comentários nos posts e reels da conta
//   - mentions  → (opcional) @ da conta em legendas/comentários de posts de outras pessoas
//
// Formato devolvido (um por evento):
// { tipo: "story_mention" | "direct" | "comentario" | "mencao_post",
//   contaIgId, idExterno, autorIgId, autorUsername, texto, midiaUrl, mediaId, recebidaEm }

export function extrairEventos(payload) {
  const eventos = [];
  if (!payload || (payload.object !== "instagram" && payload.object !== "page")) return eventos;

  for (const entrada of payload.entry || []) {
    const contaIgId = String(entrada.id || "");

    // Direct (e menções em stories)
    for (const m of entrada.messaging || []) {
      const msg = m.message;
      if (!msg || msg.is_echo || msg.is_deleted) continue; // ignora o que a própria conta mandou
      const recebidaEm = new Date(Number(m.timestamp) || Date.now()).toISOString();
      const base = { contaIgId, autorIgId: String(m.sender?.id || ""), autorUsername: "", recebidaEm };
      const anexos = msg.attachments || [];
      const stories = anexos.filter((a) => a.type === "story_mention");

      stories.forEach((a, i) => {
        eventos.push({
          ...base,
          tipo: "story_mention",
          idExterno: stories.length > 1 ? `${msg.mid}#${i}` : String(msg.mid),
          texto: msg.text || "",
          midiaUrl: a.payload?.url || "",
          mediaId: "",
        });
      });
      if (stories.length) continue;

      eventos.push({ ...base, tipo: "direct", idExterno: String(msg.mid), texto: msg.text || "", midiaUrl: "", mediaId: "" });
    }

    // Comentários e @ em posts
    for (const mudanca of entrada.changes || []) {
      const v = mudanca.value || {};
      const t = Number(entrada.time) || 0; // a Meta manda em segundos (às vezes em milissegundos)
      const recebidaEm = new Date(t ? (t > 1e12 ? t : t * 1000) : Date.now()).toISOString();
      if (mudanca.field === "comments" || mudanca.field === "live_comments") {
        if (v.from?.id && String(v.from.id) === contaIgId) continue; // resposta da própria conta
        eventos.push({
          tipo: "comentario",
          contaIgId,
          idExterno: String(v.id),
          autorIgId: String(v.from?.id || ""),
          autorUsername: v.from?.username || "",
          texto: v.text || "",
          midiaUrl: "",
          mediaId: String(v.media?.id || ""),
          recebidaEm,
        });
      } else if (mudanca.field === "mentions") {
        // Aqui a Meta só manda os ids. O texto e a mídia vêm de uma chamada extra:
        // GET /{conta}?fields=mentioned_comment.comment_id(ID){text,username} ou mentioned_media.media_id(ID){...}
        eventos.push({
          tipo: "mencao_post",
          contaIgId,
          idExterno: String(v.comment_id || v.media_id),
          autorIgId: "",
          autorUsername: "",
          texto: "",
          midiaUrl: "",
          mediaId: String(v.media_id || ""),
          recebidaEm,
        });
      }
    }
  }
  return eventos;
}
