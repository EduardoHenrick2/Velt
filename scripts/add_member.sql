-- scripts/add_member.sql
--
-- Adiciona uma conta como membro de um servidor, direto no banco.
-- Util em testes locais e enquanto nao houver convites no ambiente.
--
-- Uso (banco local do docker-compose.yml):
--   docker compose exec -T postgres psql -U velt -d velt \
--     -v server_name="Meu Servidor" -v member_email="ana@example.com" -f - < scripts/add_member.sql
--
-- Variaveis psql:
--   server_name   nome exato do servidor (se houver varios com o mesmo nome, o mais antigo)
--   member_email  e-mail da conta que entra (a conta precisa existir)
-- Papel: 'member'. Rodar de novo nao duplica (ON CONFLICT DO NOTHING).
INSERT INTO server_members (server_id, user_id, role)
SELECT s.id, u.id, 'member'
FROM (SELECT id FROM servers WHERE name = :'server_name' ORDER BY created_at LIMIT 1) AS s,
     (SELECT id FROM users WHERE email = lower(:'member_email')) AS u
ON CONFLICT (server_id, user_id) DO NOTHING
RETURNING server_id, user_id, role;
