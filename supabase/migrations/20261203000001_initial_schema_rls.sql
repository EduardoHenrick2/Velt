-- supabase/migrations/20261203000001_initial_schema_rls.sql
--
-- Velt Fase 3 — Migração inicial para Supabase (Postgres + Auth + Storage + RLS).
-- Equivalente ao schema de server/db/schema.sql adaptado para auth.users / auth.uid(),
-- com Row Level Security (RLS) obrigatório em 100% das tabelas.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- ============================================================================
-- 1. TABELAS PRINCIPAIS
-- ============================================================================

-- Perfis públicos dos usuários, vinculados 1:1 a auth.users (Supabase Auth).
-- Credenciais (senha/OAuth) são gerenciadas exclusivamente por auth.users.
CREATE TABLE IF NOT EXISTS public.users (
    id                UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    username          VARCHAR(32)  NOT NULL UNIQUE,
    email             VARCHAR(254) NOT NULL UNIQUE,
    avatar_url        TEXT,
    terms_version     VARCHAR(32),
    terms_accepted_at TIMESTAMPTZ,
    google_sub        VARCHAR(255),
    google_avatar_url TEXT,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT users_terms_acceptance_check
        CHECK ((terms_version IS NULL) = (terms_accepted_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_key
    ON public.users (lower(username));

CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key
    ON public.users (google_sub)
    WHERE google_sub IS NOT NULL;

-- Servidores (comunidades).
CREATE TABLE IF NOT EXISTS public.servers (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       VARCHAR(64) NOT NULL,
    owner_id   UUID        NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
    icon_url   TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS servers_owner_id_idx
    ON public.servers (owner_id);

-- Membros de cada servidor.
CREATE TABLE IF NOT EXISTS public.server_members (
    server_id UUID        NOT NULL REFERENCES public.servers (id) ON DELETE CASCADE,
    user_id   UUID        NOT NULL REFERENCES public.users (id)   ON DELETE CASCADE,
    role      VARCHAR(16) NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (server_id, user_id)
);

CREATE INDEX IF NOT EXISTS server_members_user_id_idx
    ON public.server_members (user_id);

-- Canais de texto e voz dentro de um servidor.
CREATE TABLE IF NOT EXISTS public.channels (
    id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id UUID        NOT NULL REFERENCES public.servers (id) ON DELETE CASCADE,
    name      VARCHAR(64) NOT NULL,
    type      VARCHAR(8)  NOT NULL CHECK (type IN ('text', 'voice')),
    position  INTEGER     NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS channels_server_id_position_idx
    ON public.channels (server_id, position);

-- Salas de mídia/voz (mapeamento para salas LiveKit SFU e proteção opcional por senha).
CREATE TABLE IF NOT EXISTS public.rooms (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id        UUID        NOT NULL REFERENCES public.servers (id)  ON DELETE CASCADE,
    channel_id       UUID        NOT NULL UNIQUE REFERENCES public.channels (id) ON DELETE CASCADE,
    livekit_room_name TEXT       NOT NULL UNIQUE,
    is_locked        BOOLEAN     NOT NULL DEFAULT false,
    password_hash    TEXT,
    max_participants INTEGER     CHECK (max_participants IS NULL OR max_participants > 0),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rooms_server_id_idx
    ON public.rooms (server_id);

-- Histórico de mensagens de texto por canal (paginação por cursor created_at DESC, id DESC).
CREATE TABLE IF NOT EXISTS public.messages (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id UUID        NOT NULL REFERENCES public.channels (id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL REFERENCES public.users (id)    ON DELETE CASCADE,
    content    TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_channel_id_created_at_idx
    ON public.messages (channel_id, created_at DESC);

CREATE INDEX IF NOT EXISTS messages_channel_created_id_idx
    ON public.messages (channel_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS messages_user_id_idx
    ON public.messages (user_id);

-- Convites para entrar num servidor (/invite/{code}).
CREATE TABLE IF NOT EXISTS public.invites (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id  UUID        NOT NULL REFERENCES public.servers (id) ON DELETE CASCADE,
    code       VARCHAR(16) NOT NULL UNIQUE,
    created_by UUID        NOT NULL REFERENCES public.users (id)   ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    max_uses   INTEGER     CHECK (max_uses IS NULL OR max_uses > 0),
    uses_count INTEGER     NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invites_server_id_idx
    ON public.invites (server_id);

CREATE INDEX IF NOT EXISTS invites_created_by_idx
    ON public.invites (created_by);

-- Metadados de avatar do usuário (storage_path aponta para o bucket 'avatars'; data opcional na transição).
CREATE TABLE IF NOT EXISTS public.user_avatars (
    user_id      UUID PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
    content_type VARCHAR(32) NOT NULL,
    storage_path TEXT,
    data         BYTEA,
    sha256       CHAR(64)    NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sessões de usuário / rotação de refresh token (equivalente a refresh_tokens do schema Go).
CREATE TABLE IF NOT EXISTS public.user_sessions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    family_id           UUID        NOT NULL,
    token_hash          CHAR(64)    NOT NULL UNIQUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at          TIMESTAMPTZ NOT NULL,
    absolute_expires_at TIMESTAMPTZ NOT NULL,
    used_at             TIMESTAMPTZ,
    revoked_at          TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_sessions_family_id_idx
    ON public.user_sessions (family_id);

CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx
    ON public.user_sessions (user_id);

-- ============================================================================
-- 2. FUNÇÕES AUXILIARES DE AUTORIZAÇÃO (SECURITY DEFINER + search_path = public)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_server_member(p_server_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.server_members sm
        WHERE sm.server_id = p_server_id
          AND sm.user_id = (SELECT auth.uid())
    );
$$;

CREATE OR REPLACE FUNCTION public.is_server_owner(p_server_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.servers s
        WHERE s.id = p_server_id
          AND s.owner_id = (SELECT auth.uid())
    );
$$;

CREATE OR REPLACE FUNCTION public.is_server_admin(p_server_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.server_members sm
        WHERE sm.server_id = p_server_id
          AND sm.user_id = (SELECT auth.uid())
          AND sm.role IN ('owner', 'admin')
    )
    OR public.is_server_owner(p_server_id);
$$;

CREATE OR REPLACE FUNCTION public.is_channel_member(p_channel_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.channels c
        JOIN public.server_members sm ON sm.server_id = c.server_id
        WHERE c.id = p_channel_id
          AND sm.user_id = (SELECT auth.uid())
    );
$$;

REVOKE ALL ON FUNCTION public.is_server_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_server_member(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.is_server_owner(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_server_owner(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.is_server_admin(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_server_admin(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.is_channel_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_channel_member(UUID) TO authenticated;

-- ============================================================================
-- 3. HABILITAR RLS EM 100% DAS TABELAS (ZERO TABELA EXPOSTA)
-- ============================================================================

ALTER TABLE public.users          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.servers        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.server_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channels       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invites        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_avatars   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions  ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 4. POLICIES RESTRITIVAS POR TABELA
-- ============================================================================

-- ---- users ----
CREATE POLICY users_select_self_or_shared_server ON public.users
    FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = id
        OR EXISTS (
            SELECT 1
            FROM public.server_members sm1
            JOIN public.server_members sm2 ON sm1.server_id = sm2.server_id
            WHERE sm1.user_id = (SELECT auth.uid())
              AND sm2.user_id = users.id
        )
    );

CREATE POLICY users_insert_self ON public.users
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT auth.uid()) = id);

CREATE POLICY users_update_self ON public.users
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = id)
    WITH CHECK ((SELECT auth.uid()) = id);

CREATE POLICY users_delete_self ON public.users
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = id);

-- ---- servers ----
CREATE POLICY servers_select_member_or_owner ON public.servers
    FOR SELECT TO authenticated
    USING (
        (SELECT public.is_server_member(id))
        OR owner_id = (SELECT auth.uid())
    );

CREATE POLICY servers_insert_owner ON public.servers
    FOR INSERT TO authenticated
    WITH CHECK (owner_id = (SELECT auth.uid()));

CREATE POLICY servers_update_owner ON public.servers
    FOR UPDATE TO authenticated
    USING ((SELECT public.is_server_owner(id)))
    WITH CHECK (owner_id = (SELECT auth.uid()));

CREATE POLICY servers_delete_owner ON public.servers
    FOR DELETE TO authenticated
    USING ((SELECT public.is_server_owner(id)));

-- ---- server_members ----
CREATE POLICY server_members_select_member ON public.server_members
    FOR SELECT TO authenticated
    USING ((SELECT public.is_server_member(server_id)));

CREATE POLICY server_members_insert_admin_or_owner_bootstrap ON public.server_members
    FOR INSERT TO authenticated
    WITH CHECK (
        ((SELECT public.is_server_admin(server_id)) AND role <> 'owner')
        OR (
            user_id = (SELECT auth.uid())
            AND role = 'owner'
            AND (SELECT public.is_server_owner(server_id))
        )
    );

CREATE POLICY server_members_update_admin ON public.server_members
    FOR UPDATE TO authenticated
    USING (
        (SELECT public.is_server_owner(server_id))
        OR ((SELECT public.is_server_admin(server_id)) AND role <> 'owner')
    )
    WITH CHECK (
        (SELECT public.is_server_owner(server_id))
        OR ((SELECT public.is_server_admin(server_id)) AND role <> 'owner')
    );

CREATE POLICY server_members_delete_admin_or_self ON public.server_members
    FOR DELETE TO authenticated
    USING (
        (SELECT public.is_server_owner(server_id))
        OR ((SELECT public.is_server_admin(server_id)) AND role <> 'owner')
        OR (user_id = (SELECT auth.uid()) AND role <> 'owner')
    );

-- ---- channels ----
CREATE POLICY channels_select_member ON public.channels
    FOR SELECT TO authenticated
    USING ((SELECT public.is_server_member(server_id)));

CREATE POLICY channels_insert_admin ON public.channels
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_server_admin(server_id)));

CREATE POLICY channels_update_admin ON public.channels
    FOR UPDATE TO authenticated
    USING ((SELECT public.is_server_admin(server_id)))
    WITH CHECK ((SELECT public.is_server_admin(server_id)));

CREATE POLICY channels_delete_admin ON public.channels
    FOR DELETE TO authenticated
    USING ((SELECT public.is_server_admin(server_id)));

-- ---- rooms ----
CREATE POLICY rooms_select_member ON public.rooms
    FOR SELECT TO authenticated
    USING ((SELECT public.is_server_member(server_id)));

CREATE POLICY rooms_insert_admin ON public.rooms
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_server_admin(server_id)));

CREATE POLICY rooms_update_admin ON public.rooms
    FOR UPDATE TO authenticated
    USING ((SELECT public.is_server_admin(server_id)))
    WITH CHECK ((SELECT public.is_server_admin(server_id)));

CREATE POLICY rooms_delete_admin ON public.rooms
    FOR DELETE TO authenticated
    USING ((SELECT public.is_server_admin(server_id)));

-- ---- messages ----
CREATE POLICY messages_select_channel_member ON public.messages
    FOR SELECT TO authenticated
    USING ((SELECT public.is_channel_member(channel_id)));

CREATE POLICY messages_insert_author_member ON public.messages
    FOR INSERT TO authenticated
    WITH CHECK (
        user_id = (SELECT auth.uid())
        AND (SELECT public.is_channel_member(channel_id))
    );

CREATE POLICY messages_update_author_member ON public.messages
    FOR UPDATE TO authenticated
    USING (
        user_id = (SELECT auth.uid())
        AND (SELECT public.is_channel_member(channel_id))
    )
    WITH CHECK (
        user_id = (SELECT auth.uid())
        AND (SELECT public.is_channel_member(channel_id))
    );

CREATE POLICY messages_delete_author_or_admin ON public.messages
    FOR DELETE TO authenticated
    USING (
        (
            user_id = (SELECT auth.uid())
            AND (SELECT public.is_channel_member(channel_id))
        )
        OR EXISTS (
            SELECT 1
            FROM public.channels c
            WHERE c.id = messages.channel_id
              AND (SELECT public.is_server_admin(c.server_id))
        )
    );

-- ---- invites ----
CREATE POLICY invites_select_member ON public.invites
    FOR SELECT TO authenticated
    USING ((SELECT public.is_server_member(server_id)));

CREATE POLICY invites_insert_member ON public.invites
    FOR INSERT TO authenticated
    WITH CHECK (
        created_by = (SELECT auth.uid())
        AND (SELECT public.is_server_member(server_id))
    );

CREATE POLICY invites_update_admin ON public.invites
    FOR UPDATE TO authenticated
    USING ((SELECT public.is_server_admin(server_id)))
    WITH CHECK ((SELECT public.is_server_admin(server_id)));

CREATE POLICY invites_delete_admin_or_creator ON public.invites
    FOR DELETE TO authenticated
    USING (
        (SELECT public.is_server_admin(server_id))
        OR created_by = (SELECT auth.uid())
    );

-- ---- user_avatars ----
CREATE POLICY user_avatars_select_self_or_shared_server ON public.user_avatars
    FOR SELECT TO authenticated
    USING (
        user_id = (SELECT auth.uid())
        OR EXISTS (
            SELECT 1
            FROM public.server_members sm1
            JOIN public.server_members sm2 ON sm1.server_id = sm2.server_id
            WHERE sm1.user_id = (SELECT auth.uid())
              AND sm2.user_id = user_avatars.user_id
        )
    );

CREATE POLICY user_avatars_insert_self ON public.user_avatars
    FOR INSERT TO authenticated
    WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY user_avatars_update_self ON public.user_avatars
    FOR UPDATE TO authenticated
    USING (user_id = (SELECT auth.uid()))
    WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY user_avatars_delete_self ON public.user_avatars
    FOR DELETE TO authenticated
    USING (user_id = (SELECT auth.uid()));

-- ---- user_sessions ----
CREATE POLICY user_sessions_select_self ON public.user_sessions
    FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));

CREATE POLICY user_sessions_insert_self ON public.user_sessions
    FOR INSERT TO authenticated
    WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY user_sessions_update_self ON public.user_sessions
    FOR UPDATE TO authenticated
    USING (user_id = (SELECT auth.uid()))
    WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY user_sessions_delete_self ON public.user_sessions
    FOR DELETE TO authenticated
    USING (user_id = (SELECT auth.uid()));

-- ============================================================================
-- 5. SUPABASE STORAGE: BUCKET 'avatars' E POLICIES + NOTA DE CORS PARA TAURI
-- ============================================================================
-- CORS para Tauri (configurar no Supabase Dashboard / API Gateway / Storage):
--   Origens permitidas:
--     - tauri://localhost        (Tauri macOS / Linux WebView)
--     - https://tauri.localhost  (Tauri v2 Windows WebView2)
--     - http://localhost:*       (Vite dev server: http://localhost:5173, etc.)
--   Métodos: GET, POST, PUT, DELETE, OPTIONS
--   Headers: authorization, apikey, content-type, x-client-info

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'avatars',
    'avatars',
    true,
    2097152, -- 2 MiB
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY avatars_storage_select_public ON storage.objects
    FOR SELECT TO public
    USING (bucket_id = 'avatars');

CREATE POLICY avatars_storage_insert_own_folder ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

CREATE POLICY avatars_storage_update_own_folder ON storage.objects
    FOR UPDATE TO authenticated
    USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    )
    WITH CHECK (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

CREATE POLICY avatars_storage_delete_own_folder ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );
