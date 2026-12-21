// Repositório em memória. Serve para os testes e como CONTRATO: o app implementa
// os mesmos métodos sobre o banco dele (veja sql/schema.sql).

export function criarRepositorioMemoria({ clientes = [], contatos = [] } = {}) {
  const excecoes = [];
  const lotes = [];
  const entregas = new Set(); // "excecaoId:contatoId"
  let seq = 0;

  return {
    // --- dados que o app já tem ---
    async clientePorContaIg(contaIgId) {
      return clientes.find((c) => String(c.contaIgId) === String(contaIgId)) || null;
    },
    async cliente(id) {
      return clientes.find((c) => c.id === id) || null;
    },
    /** Social media(s) responsável(is) + gestores do restaurante, com WhatsApp. */
    async contatosDoCliente(clienteId) {
      return contatos.filter((c) => c.clienteId === clienteId);
    },

    // --- exceções ---
    /** Guarda a exceção. Devolve false se o mesmo evento já tinha chegado (a Meta reenvia webhooks). */
    async salvarExcecao(dados) {
      if (excecoes.some((e) => e.idExterno === dados.idExterno)) return false;
      excecoes.push({ ...dados, id: ++seq, status: "nova" });
      return true;
    },
    async excecaoPorIdExterno(idExterno) {
      return excecoes.find((e) => e.idExterno === idExterno) || null;
    },
    /** Exceções que ainda não foram tratadas no app (status "nova"). */
    async excecoesAbertas() {
      return excecoes.filter((e) => e.status === "nova");
    },
    /** Marcar no app: repostada, descartada, resolvida. */
    async mudarStatus(id, status, por = "") {
      const e = excecoes.find((x) => x.id === id);
      if (e) Object.assign(e, { status, tratadoPor: por, tratadoEm: new Date().toISOString() });
    },

    // --- lotes ---
    async entregas(excecaoIds) {
      const ids = new Set(excecaoIds);
      return new Set([...entregas].filter((k) => ids.has(Number(k.split(":")[0]))));
    },
    /**
     * Cria o lote. Devolve null se já existe um lote para o mesmo WhatsApp, tipo e hora
     * (no banco: índice único em whatsapp + tipo + chave). Isso impede envio duplicado
     * quando há mais de uma instância rodando ou alguém dispara a rotina à mão.
     */
    async criarLote(lote) {
      if (lotes.some((l) => l.whatsapp === lote.whatsapp && l.tipo === lote.tipo && l.chave === lote.chave)) return null;
      const novo = { ...lote, id: `L${lotes.length + 1}`, status: "enviando", criadoEm: new Date().toISOString() };
      lotes.push(novo);
      return novo.id;
    },
    async concluirLote(id, { status, wamid = "", erro = "" }) {
      const l = lotes.find((x) => x.id === id);
      Object.assign(l, { status, wamid, erro });
      if (status === "enviado") for (const i of l.itens) entregas.add(`${i.excecaoId}:${i.contatoId}`);
      if (status === "erro") l.chave = `${l.chave}:erro:${id}`; // libera nova tentativa
    },
    /** Para a página do link: itens do lote, se o token for válido e não tiver expirado. */
    async lotePorToken(token, agora = new Date()) {
      const l = lotes.find((x) => x.token === token);
      if (!l || new Date(l.expiraEm) < agora) return null;
      return { ...l, itens: l.itens.map((i) => excecoes.find((e) => e.id === i.excecaoId)) };
    },

    _estado: { excecoes, lotes, entregas },
  };
}
