-- Tabelas da ferramenta de exceções (PostgreSQL; adapte os tipos se o app usar outro banco).
-- "clientes" e "usuarios" são as tabelas que o App da FAZ já tem: ajuste os nomes das chaves.

-- Quem recebe os lotes de cada restaurante.
-- A social media pode vir do "responsável" do cliente no app (usuarios.whatsapp);
-- os gestores do restaurante são cadastrados aqui.
CREATE TABLE contatos_alerta (
  id                  SERIAL PRIMARY KEY,
  cliente_id          INTEGER NOT NULL REFERENCES clientes(id),
  usuario_id          INTEGER NULL REFERENCES usuarios(id),  -- preenchido quando é alguém da FAZ
  nome                TEXT NOT NULL,
  whatsapp            TEXT NOT NULL,                         -- só dígitos, com 55 e DDD
  papel               TEXT NOT NULL CHECK (papel IN ('social_media', 'gestor')),
  recebe_mencoes      BOOLEAN NOT NULL DEFAULT TRUE,         -- vale só para social_media
  recebe_reclamacoes  BOOLEAN NOT NULL DEFAULT TRUE,
  ativo               BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON contatos_alerta (cliente_id) WHERE ativo;

-- Cada reclamação ou menção detectada.
CREATE TABLE excecoes (
  id                  SERIAL PRIMARY KEY,
  cliente_id          INTEGER NOT NULL REFERENCES clientes(id),
  tipo                TEXT NOT NULL CHECK (tipo IN ('reclamacao', 'mencao')),
  canal               TEXT NOT NULL CHECK (canal IN ('direct', 'comentario', 'story', 'post')),
  id_externo          TEXT NOT NULL UNIQUE,      -- mid do Direct / id do comentário: barra webhook repetido
  mensagem_id         INTEGER NULL,              -- liga com a mensagem que já aparece na Caixa do app
  autor_ig_id         TEXT,
  autor_username      TEXT,
  texto               TEXT,
  midia_url_original  TEXT,                      -- URL da Meta: expira
  midia_url           TEXT,                      -- cópia guardada no storage do app
  media_id            TEXT,                      -- post/reel onde foi o comentário
  gravidade           TEXT NOT NULL DEFAULT 'nenhuma' CHECK (gravidade IN ('nenhuma', 'baixa', 'media', 'alta')),
  resumo              TEXT,
  recebida_em         TIMESTAMPTZ NOT NULL,
  status              TEXT NOT NULL DEFAULT 'nova'
                      CHECK (status IN ('nova', 'repostada', 'descartada', 'resolvida', 'respondida')),
  tratado_por         INTEGER NULL REFERENCES usuarios(id),
  tratado_em          TIMESTAMPTZ NULL,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON excecoes (status, recebida_em);
CREATE INDEX ON excecoes (cliente_id, tipo, recebida_em DESC);

-- Cada mensagem de WhatsApp enviada (um lote = uma pessoa + um tipo + uma hora).
CREATE TABLE lotes (
  id          SERIAL PRIMARY KEY,
  tipo        TEXT NOT NULL CHECK (tipo IN ('reclamacao', 'mencao')),
  whatsapp    TEXT NOT NULL,
  nome        TEXT,
  chave       TEXT NOT NULL,                     -- "2026-12-21 14" ou "imediato:123"
  token       TEXT NOT NULL UNIQUE,              -- final do link do botão
  expira_em   TIMESTAMPTZ NOT NULL,
  status      TEXT NOT NULL DEFAULT 'enviando' CHECK (status IN ('enviando', 'enviado', 'erro')),
  wamid       TEXT,                              -- id da mensagem no WhatsApp
  erro        TEXT,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Trava contra envio duplicado: só um lote por pessoa, tipo e hora que não deu erro.
CREATE UNIQUE INDEX lotes_unico ON lotes (whatsapp, tipo, chave) WHERE status <> 'erro';

-- O que foi em cada lote, e para quem.
CREATE TABLE lote_itens (
  lote_id     INTEGER NOT NULL REFERENCES lotes(id) ON DELETE CASCADE,
  excecao_id  INTEGER NOT NULL REFERENCES excecoes(id),
  contato_id  INTEGER NOT NULL REFERENCES contatos_alerta(id),
  PRIMARY KEY (lote_id, excecao_id, contato_id)
);

-- "Entregue" = existe em lote_itens de um lote com status 'enviado':
-- SELECT li.excecao_id, li.contato_id FROM lote_itens li JOIN lotes l ON l.id = li.lote_id
--  WHERE l.status = 'enviado' AND li.excecao_id = ANY($1);
