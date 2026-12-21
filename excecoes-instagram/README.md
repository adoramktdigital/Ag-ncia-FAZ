# Exceções do Instagram: reclamações e menções pelo WhatsApp

Ferramenta que roda **ao lado das respostas automáticas** do App da FAZ. As respostas automáticas cuidam das perguntas frequentes. Esta ferramenta cuida do que elas não devem responder:

| O que chega no Instagram | O que a ferramenta faz | Quem recebe no WhatsApp |
|---|---|---|
| **Reclamação** num Direct ou comentário | Detecta, segura a resposta automática e guarda para o lote | Social media da conta + gestores do restaurante |
| **Story marcando o restaurante** | Guarda o story (com cópia da mídia) para o lote | Social media da conta |
| Pergunta frequente, elogio etc. | Nada. Segue para as respostas automáticas, como hoje | — |

**Os envios saem em lotes, de hora em hora, das 9h às 19h** (11 envios por dia, no máximo). O que chegar depois das 19h sai às 9h do dia seguinte. Se nada novo chegou naquela hora, ninguém recebe mensagem.

Cada pessoa recebe **uma mensagem por tipo**, juntando todas as contas que ela cuida. A social media com 3 restaurantes recebe "5 menções novas: Capiau (3), Bafo da Prainha (2)" e não 3 mensagens separadas. A mensagem traz um botão **Ver no app** que abre uma página com os itens do lote.

```
Instagram ──► Meta (webhook que já existe) ──► App da FAZ
                                                 ├─► respostas automáticas (como hoje)
                                                 └─► processarWebhook()  ← esta ferramenta
                                                        ├─ story  → guarda menção
                                                        └─ texto  → classifica → reclamação? guarda + segura a resposta automática
                                                                                    │
            WhatsApp da social media / gestores ◄── lote de hora em hora, 9h–19h ◄──┘
```

---

## Respostas rápidas para a agência

**A entrada é automática pela integração com a Meta?** Sim. A Meta avisa o app em segundos (webhook) a cada Direct, comentário e menção em story. O App da FAZ já recebe tudo isso: a Caixa já mostra Direct, Comentário e Menção. A ferramenta reaproveita esse mesmo webhook, sem nova conexão com a Meta. Há três limites da Meta para saber:

- **Story só chega quando tem @ da conta.** Story com a localização ou a hashtag do restaurante, sem marcar o @, não chega.
- **O link do story da Meta expira** (o story some em 24h). Por isso a ferramenta guarda uma cópia da mídia assim que ele chega, e o lote leva o link dessa cópia.
- **Conta privada:** se quem postou tem perfil fechado, a mídia pode não vir. O item aparece mesmo assim, com o @ da pessoa.

**Por que lote e não na hora?** Como foi pedido: menos interrupção para a equipe e menos mensagens pagas no WhatsApp. Há uma opção para **reclamações graves** saírem na hora (intoxicação, alergia, bicho ou objeto na comida, agressão, discriminação, ameaça de Procon ou processo): `RECLAMACAO_GRAVE_IMEDIATA=true`. Ela vem desligada. Recomendamos ligar.

**A social media decide o que repostar?** Sim. A página do lote mostra cada story com o @ de quem postou. Ela reposta pelo Instagram, como hoje, e marca no app **Repostado** ou **Descartado**. Isso também gera um número no fim do mês: quantas menções a casa recebeu e quantas foram aproveitadas.

---

## Para o desenvolvedor: como subir no App da FAZ

Esta pasta é um módulo Node.js (ESM, Node 20+) com a lógica toda e testes (`npm test`). O banco e o webhook são do app. O módulo recebe um **repositório** (um objeto com os métodos de `src/repositorio-memoria.js`) e não acessa banco nenhum por conta própria. Se o app não for em Node, a lógica é curta e dá para portar: os testes em `test/excecoes.test.js` descrevem o comportamento esperado.

### Passo 1. Banco

Rode `sql/schema.sql` (PostgreSQL; adapte se for outro). São 4 tabelas:

- `contatos_alerta`: quem recebe, por restaurante. Papel `social_media` ou `gestor`, com WhatsApp e liga/desliga para menções e reclamações.
- `excecoes`: cada reclamação ou menção. O `id_externo` é único, porque a Meta reenvia webhooks.
- `lotes`: cada mensagem de WhatsApp enviada. Um índice único em (whatsapp, tipo, hora) impede envio duplicado.
- `lote_itens`: o que foi em cada lote e para quem. "Entregue" quer dizer que o item está num lote com status `enviado`.

Implemente os métodos do repositório sobre essas tabelas, com os mesmos nomes e retornos de `src/repositorio-memoria.js`:

| Método | O que faz |
|---|---|
| `clientePorContaIg(id)` | Cliente do app pela conta do Instagram (o `entry.id` do webhook) |
| `cliente(id)` | `{ id, nome }` |
| `contatosDoCliente(id)` | Social media(s) + gestores com WhatsApp. A social media pode vir do **responsável** do cliente no app |
| `salvarExcecao(dados)` | `INSERT ... ON CONFLICT (id_externo) DO NOTHING`. Devolve `false` se já existia |
| `excecaoPorIdExterno(id)` | Para o envio imediato |
| `excecoesAbertas()` | `status = 'nova'` |
| `entregas(ids)` | `Set` de `"excecaoId:contatoId"` já entregues |
| `criarLote(lote)` | Insere em `lotes` e `lote_itens`. Devolve `null` se o índice único barrar |
| `concluirLote(id, { status, wamid, erro })` | Marca `enviado` ou `erro` |
| `lotePorToken(token)` | Para a página do link. `null` se expirou |
| `mudarStatus(id, status, por)` | Botões da página: repostada, descartada, resolvida, respondida |

### Passo 2. Webhook (o mesmo das respostas automáticas)

No handler do webhook do Instagram que já existe, **antes** de mandar a resposta automática:

```js
import { processarWebhook, enviarImediato } from "./excecoes-instagram/src/index.js";

const decisoes = await processarWebhook(req.body, {
  repo,
  guardarMidia: async (url, excecao) => urlPermanente, // baixe e suba no storage do app (S3, Supabase...)
  aoGrave: (excecao) => enviarImediato(excecao, { repo }), // só age com RECLAMACAO_GRAVE_IMEDIATA=true
});
const naoResponder = new Set(decisoes.filter((d) => d.bloquearResposta).map((d) => d.idExterno));
// as respostas automáticas pulam as mensagens (mid / id do comentário) que estão em naoResponder
```

- **Reclamação não recebe resposta automática.** Sem isso, quem reclama "a comida veio fria, cadê o cardápio novo?" receberia o link do cardápio. A mensagem continua pendente na Caixa, para uma pessoa responder.
- **Menção em story continua recebendo o agradecimento automático** que já existe ("Que alegria ver você por aqui!"). A ferramenta só acrescenta o envio para a social media.
- **Não chame a IA duas vezes.** O app já classifica cada mensagem para as respostas automáticas (é de lá que vem o "motivo" da Caixa). O melhor é acrescentar `reclamacao`, `gravidade` e `resumo` na saída dessa classificação e passar uma função `classificar` que só lê esses campos. O critério está em `CRITERIO`, em `src/classificar.js`. A `classificarMensagem` do módulo é a alternativa pronta, com uma chamada própria ao Claude.
- **Story:** chega pelo campo `messages` como Direct com anexo `story_mention`. O `@` de quem postou não vem no webhook. Busque com `GET /{sender_id}?fields=username`. O campo `mentions` (@ em post e legenda de outras pessoas) é opcional: o webhook só manda ids, e o texto vem numa chamada extra (comentado em `src/meta.js`).
- A Meta reenvia o webhook se o app demorar a responder com 200. Responda 200 primeiro e processe depois, como a secretária virtual já faz. O `id_externo` único segura as repetições.

### Passo 3. Rotina de lotes

Ao subir o servidor:

```js
import { agendarLotes } from "./excecoes-instagram/src/index.js";
agendarLotes({ repo }); // node-cron "0 9-19 * * 0,1,2,3,4,5,6" no fuso America/Sao_Paulo
```

Se o app roda em serverless ou com várias instâncias, troque o cron interno por um agendador externo chamando um endpoint protegido que roda `executarLotes({ repo })`. Rodar duas vezes na mesma hora não duplica nada (índice único em `lotes`).

O que a rotina faz a cada hora:

1. Fora da janela (antes das 9h, depois das 19h, ou dia desligado em `LOTES_DIAS`), não faz nada.
2. Pega as exceções com status `nova`.
3. Para cada item, vê quem deve receber: menção vai para a social media; reclamação vai para a social media e os gestores.
4. Tira o que já foi entregue àquela pessoa e agrupa por pessoa (pelo WhatsApp) e tipo.
5. Cria o lote com um código aleatório e manda o template.
6. Se o envio falhar, o lote fica com status `erro` e os itens são tentados de novo na hora seguinte.

### Passo 4. Templates do WhatsApp

Para iniciar conversa, a Meta exige template aprovado. Crie em **WhatsApp Manager > Modelos de mensagem**. Pode ser no mesmo número da secretária virtual. Use categoria **Utilidade** e idioma **Português (BR)**. A Meta pode reclassificar como Marketing; se acontecer, ajuste o texto para soar como aviso operacional.

| Nome | Texto | Botão |
|---|---|---|
| `lote_mencoes` | Olá, {{1}}! Chegaram *{{2}}* novas menções em stories: {{3}}.<br>Veja e escolha quais repostar. Os stories somem 24h depois de publicados. | URL dinâmica **Ver no app**: `https://app.agenciafazmkt.com.br/portal/lote/{{1}}` |
| `lote_reclamacoes` | Atenção, {{1}}: *{{2}}* reclamações novas de clientes: {{3}}.<br>Resumo: {{4}}<br>Veja os detalhes e combine a resposta pelo link. | URL dinâmica **Ver no app**: `https://app.agenciafazmkt.com.br/portal/lote/{{1}}` |

Variáveis: {{1}} primeiro nome de quem recebe, {{2}} quantidade, {{3}} contas com a quantidade de cada uma (ex.: "Capiau (2), Bafo da Prainha (1)"), {{4}} resumo de até 3 reclamações, as graves primeiro e marcadas com 🔴. O botão leva o código do lote no fim da URL. Exemplos para a aprovação: "Isadora", "3", "Capiau (2), Bafo da Prainha (1)", "Capiau: Pedido chegou frio | Bafo da Prainha: Demora no atendimento", e "AbC123" no botão.

A Meta recusa quebra de linha nas variáveis, e `paraParametro` já cuida disso. Cada template enviado é cobrado por mensagem pela Meta. Com lote por hora e uma mensagem por pessoa, o máximo é 11 por pessoa por tipo por dia, e só nas horas em que algo chegou.

### Passo 5. Página do lote (no app)

Rota `/portal/lote/:token`, que abre no celular:

- Valida o token com `lotePorToken` (expira em 72h, `LOTES_LINK_VALIDADE_H`). Como o lote mostra dados de clientes, o ideal é pedir o login do app se a pessoa não estiver logada. O token sozinho deve bastar só se a equipe preferir praticidade.
- **Menções:** cada story com a mídia (da cópia guardada), o @ com link para o perfil, a hora e um alerta se já passou de ~20h (vai sumir). Botões **Repostado** e **Descartar**, que chamam `mudarStatus`.
- **Reclamações:** restaurante, canal (Direct ou comentário), @, texto completo, gravidade e link para a conversa na Caixa do app. Botões **Respondida** e **Resolvida**.
- Itens tratados saem dos próximos lotes (`excecoesAbertas` só traz `nova`).

### Passo 6. Cadastro dos contatos

Na tela do cliente, uma seção **Alertas no WhatsApp**:

- **Social media:** por padrão, o responsável pelo cliente no app. Precisa do campo WhatsApp no cadastro do usuário.
- **Gestores do restaurante:** nome + WhatsApp, com liga/desliga de reclamações.

A Meta exige consentimento (opt-in) para mensagens que a empresa inicia. Peça o OK de cada gestor para receber avisos do número da FAZ na hora de cadastrar.

### Variáveis de ambiente

Veja `.env.example`. As principais são `LOTES_HORA_INICIO`/`LOTES_HORA_FIM` (9 e 19), `LOTES_DIAS`, `RECLAMACAO_GRAVE_IMEDIATA`, `LOTES_URL_BASE`, as do WhatsApp (as mesmas da secretária virtual) e `WHATSAPP_DRY_RUN=true` para testar sem enviar.

### Testes

```bash
cd excecoes-instagram
npm install
npm test
```

Os testes cobrem: leitura do webhook (story, Direct, comentário, ecos da própria conta), janela das 9h às 19h, quem recebe cada tipo, agrupamento por pessoa, texto dos templates, webhook repetido, nova tentativa quando o WhatsApp falha, não repetir o que já foi entregue, itens já tratados e a chamada ao classificador.

### Ordem sugerida para subir

1. Banco + repositório + `processarWebhook` gravando, **sem** segurar resposta automática nem enviar nada. Deixe uns dias e confira na Caixa se o que foi marcado como reclamação faz sentido.
2. Liga o `naoResponder` nas respostas automáticas.
3. Aprova os templates, cadastra os contatos e liga a rotina com `WHATSAPP_DRY_RUN=true`. Confere os logs.
4. Página do lote e `WHATSAPP_DRY_RUN=false`, primeiro com a equipe da FAZ e depois com os gestores.
