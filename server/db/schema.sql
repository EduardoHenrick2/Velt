-- server/db/schema.sql
--
-- Schema inicial do Velt (Fase 1). O servidor Go aplica este arquivo ao iniciar
-- (internal/database.Migrate), dentro de uma transação e sob um advisory lock,
-- então ele DEVE continuar idempotente: só CREATE ... IF NOT EXISTS.
-- Mudanças futuras em tabelas existentes entram como ALTER ... IF NOT EXISTS
-- no fim deste arquivo, ou numa ferramenta de migração versionada (Fase 2).
--
-- Requer PostgreSQL 13+ (gen_random_uuid() é nativo).

CREATE TABLE IF NOT EXISTS users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username      VARCHAR(32)  NOT NULL UNIQUE,
    email         VARCHAR(254) NOT NULL UNIQUE,
    password_hash TEXT         NOT NULL,
    avatar_url    TEXT,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Nome de usuário único sem distinguir maiúsculas ("Ana" e "ana" são a mesma conta).
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_key ON users (lower(username));

CREATE TABLE IF NOT EXISTS servers (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       VARCHAR(64) NOT NULL,
    owner_id   UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    icon_url   TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS servers_owner_id_idx ON servers (owner_id);

CREATE TABLE IF NOT EXISTS server_members (
    server_id UUID        NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    user_id   UUID        NOT NULL REFERENCES users (id)   ON DELETE CASCADE,
    role      VARCHAR(16) NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (server_id, user_id)
);

-- "Quais servidores desta conta?" (a chave primária cobre o caminho inverso).
CREATE INDEX IF NOT EXISTS server_members_user_id_idx ON server_members (user_id);

CREATE TABLE IF NOT EXISTS channels (
    id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id UUID        NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    name      VARCHAR(64) NOT NULL,
    type      VARCHAR(8)  NOT NULL CHECK (type IN ('text', 'voice')),
    position  INTEGER     NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS channels_server_id_position_idx ON channels (server_id, position);

-- Histórico de chat. Só a estrutura entra na Fase 1; o envio em tempo real é da Fase 2.
CREATE TABLE IF NOT EXISTS messages (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id UUID        NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL REFERENCES users (id)    ON DELETE CASCADE,
    content    TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Paginação do histórico de um canal: mensagens mais recentes primeiro.
CREATE INDEX IF NOT EXISTS messages_channel_id_created_at_idx ON messages (channel_id, created_at DESC);

-- Convites para entrar num servidor. O código é o que vai no link /invite/{code}.
-- expires_at é sempre preenchido (convite sem validade não existe); max_uses NULL = uso ilimitado.
-- Revogar apaga a linha.
CREATE TABLE IF NOT EXISTS invites (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id   UUID        NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    code        VARCHAR(16) NOT NULL UNIQUE,
    created_by  UUID        NOT NULL REFERENCES users (id)   ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ NOT NULL,
    max_uses    INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
    uses_count  INTEGER     NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invites_server_id_idx ON invites (server_id);

-- Paginação por cursor do chat (created_at, id): o desempate por id mantém a ordem total
-- quando duas mensagens têm o mesmo created_at. Cobre o ORDER BY e a comparação de linha.
CREATE INDEX IF NOT EXISTS messages_channel_created_id_idx ON messages (channel_id, created_at DESC, id DESC);
-- Aceite dos termos de uso e da política de privacidade (LGPD). terms_version é a
-- versão aceita no cadastro e terms_accepted_at o momento do aceite, no relógio do
-- servidor. Os dois ficam NULL nas contas criadas antes do aceite existir.
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version     VARCHAR(32);
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;

-- Os dois andam juntos: versão sem data (ou o contrário) é um aceite que não vale.
-- ADD CONSTRAINT não tem IF NOT EXISTS, por isso o bloco confere antes.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_terms_acceptance_check') THEN
        ALTER TABLE users ADD CONSTRAINT users_terms_acceptance_check
            CHECK ((terms_version IS NULL) = (terms_accepted_at IS NULL));
    END IF;
END
$$;

-- Login com Google: id estável da conta Google (sub). Nulo nas contas por senha.
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255);
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key ON users (google_sub) WHERE google_sub IS NOT NULL;

-- Foto de perfil (T4). google_avatar_url guarda a foto do Google (https em
-- googleusercontent.com) para voltar a ela quando a foto enviada é removida.
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_avatar_url TEXT;

-- Foto enviada pela pessoa: só a versão regravada (JPEG 256x256, ~20-40 KB), nunca
-- o original. sha256 (hex) é a versão usada na URL e no ETag.
CREATE TABLE IF NOT EXISTS user_avatars (
    user_id      UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    content_type VARCHAR(32) NOT NULL,
    data         BYTEA       NOT NULL,
    sha256       CHAR(64)    NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sessões de login (T33): refresh tokens rotativos. Só o SHA-256 do token é
-- guardado. family_id é a sessão (vai no JWT como "sid"); reuso de um token já
-- usado revoga a família inteira. expires_at = 7 dias sem uso;
-- absolute_expires_at = 30 dias desde o login.
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id                  UUID PRIMARY KEY,
    user_id             UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    family_id           UUID        NOT NULL,
    token_hash          CHAR(64)    NOT NULL UNIQUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at          TIMESTAMPTZ NOT NULL,
    absolute_expires_at TIMESTAMPTZ NOT NULL,
    used_at             TIMESTAMPTZ,
    revoked_at          TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS refresh_tokens_family_id_idx ON refresh_tokens (family_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_user_id_idx ON refresh_tokens (user_id);
