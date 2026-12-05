# TwoOrMore — backend

Infraestrutura da S4: [instalação, ambientes, CI/CD, monitoramento e backup](deploy/OPERATIONS.md). A modelagem e os fornecedores ficam em [docs/architecture](docs/architecture/README.md).

API em Fastify, TypeScript, Zod, Drizzle, PostgreSQL/PostGIS e Redis, com cadastro, login por senha, JWT, renovação e encerramento de sessão. Verificação de e-mail e 2FA ficam para a próxima etapa.

## Executar localmente

Requisitos: Node.js 22 ou superior e Docker Desktop iniciado, usando contêineres Linux. Execute os comandos dentro da pasta `back`:

```powershell
npm ci
npm run setup
npm run services:up
npm run db:migrate
npm run check:services
npm run dev
```

`setup` cria `.env` com um segredo JWT aleatório e preserva um arquivo existente. O `.env` é ignorado pelo Git. As credenciais do Compose são apenas para desenvolvimento local; os serviços publicam portas somente em `127.0.0.1`.

O Compose usa o projeto `twoormore`, preservando os nomes dos volumes existentes mesmo estando na pasta `back`. As imagens são `postgis/postgis:16-3.4-alpine` e `redis:7-bookworm`; essas variantes substituem as imagens locais anteriores que falhavam com `exec format error`. Os volumes foram conferidos vazios antes dessa troca.

- API: http://127.0.0.1:3333
- Swagger: http://127.0.0.1:3333/docs
- Estado da API: `GET /health`
- Conexão com PostgreSQL e Redis: `GET /health/ready` (200 quando disponíveis, 503 em caso de falha)
- PostgreSQL/PostGIS: `127.0.0.1:5433`, banco `social_db`
- Redis: `127.0.0.1:6379`

O servidor verifica as conexões antes de abrir a porta e encerra os clientes ao receber Ctrl+C/SIGTERM. Os dados dos serviços ficam em volumes Docker. `npm run services:down` apenas para os serviços, preservando os volumes.

## Configuração

`.env.example` documenta as variáveis. O ambiente é validado na inicialização; erros mostram os nomes dos campos, sem expor seus valores.

| Variável | Uso |
| --- | --- |
| `HOST`, `PORT` | Endereço da API; padrão `127.0.0.1:3333` |
| `NODE_ENV` | `development`, `test` ou `production` |
| `LOG_LEVEL` | Nível dos logs; use `silent` nos testes |
| `DATABASE_URL`, `REDIS_URL` | Conexões dos serviços |
| `CORS_ORIGINS` | Origens exatas do frontend, separadas por vírgula; Vite em `5173` por padrão |
| `JWT_SECRET` | Segredo com pelo menos 32 caracteres, gerado por `setup` |
| `JWT_ACCESS_TOKEN_TTL_SECONDS` | Expiração do access token; padrão 900 segundos |
| `REFRESH_TOKEN_TTL_DAYS` | Duração do refresh token a cada renovação; padrão 7 dias |
| `RESEND_API_KEY`, `EMAIL_FROM` | Opcionais nesta etapa; preencher juntos antes de habilitar envio real de e-mail |

Em produção, use configurações e credenciais próprias, origens CORS HTTPS e HTTPS na API. O Swagger fica desabilitado. O cookie de refresh usa `HttpOnly`, `SameSite=Lax`, caminho `/auth` e `Secure` em produção. Frontend e API devem pertencer ao mesmo site. Localmente, use o mesmo hostname nos dois: `localhost:5173` com `localhost:3333`, ou `127.0.0.1:5173` com `127.0.0.1:3333`.

O JWT usa HS256, emissor e audiência definidos e expiração obrigatória. `app.authenticate` protege rotas com `Authorization: Bearer <access-token>`: valida assinatura, expiração, `sub`, `role`, `sid` e a sessão no PostgreSQL. Uma sessão revogada ou expirada, uma conta indisponível ou uma mudança de papel invalidam o acesso imediatamente.

## Cadastro e autenticação

| Método e rota | Entrada | Resultado |
| --- | --- | --- |
| `POST /auth/register` | JSON com `username`, `email`, `password` | 201 com o usuário; faça login em seguida |
| `POST /auth/login` | JSON com `email`, `password` | 200 com usuário, `accessToken`, `tokenType`, `expiresIn` e cookie de refresh |
| `GET /auth/me` | Header `Authorization: Bearer <accessToken>` | 200 com o usuário da sessão |
| `POST /auth/refresh` | Cookie `refresh_token` | 200 com novo JWT e novo cookie; os tokens anteriores deixam de funcionar |
| `POST /auth/logout` | Cookie `refresh_token` | 204, remove o cookie e revoga a sessão correspondente |

Exemplo de cadastro:

```json
{
  "username": "leonel_teste",
  "email": "leonel@example.com",
  "password": "Uma senha longa de exemplo!"
}
```

Username aceita de 3 a 30 letras ASCII, números e `_`. Username e e-mail são normalizados com remoção de espaços nas extremidades e conversão para minúsculas. A senha tem de 12 a 128 caracteres e seus espaços são preservados. Campos adicionais, como `role`, `plan` e flags de verificação, são recusados.

Senhas são armazenadas com Argon2id. O refresh token tem 48 bytes aleatórios e só seu SHA-256 fica no banco. Ele é enviado exclusivamente no cookie, sem aparecer no JSON. As respostas públicas não incluem senha, hash de senha, hash de refresh ou dados internos da sessão.

O access token dura 15 minutos por padrão. A renovação é transacional e de uso único: duas chamadas simultâneas com o mesmo refresh token produzem no máximo um sucesso. O frontend deve agrupar chamadas de renovação para executar uma por vez, substituir o JWT anterior pelo novo e enviar `credentials: 'include'` no login, refresh e logout. Use `Authorization` para as rotas protegidas. Logout com cookie ausente retorna 204 sem revogar outras sessões.

No Swagger, execute cadastro e login, copie o `accessToken` para **Authorize** e teste `/auth/me`. O navegador gerencia o cookie HttpOnly automaticamente. POSTs da própria API são permitidos; origens desconhecidas e requisições de navegador identificadas como `cross-site` recebem 403.

E-mail e idade permanecem não verificados. Novas contas têm 2FA desativado até existir configuração/verificação de segundo fator. Contas antigas que já tenham 2FA ativo continuam bloqueadas no login por senha e na renovação; essa etapa não contorna o segundo fator.

O Redis limita tentativas por IP: cadastro 5/15 minutos, login 10/15 minutos e renovação 60/minuto. Excesso retorna 429 com `Retry-After`; indisponibilidade do limitador retorna 503. Credenciais incorretas retornam 401 com a mesma mensagem para e-mail inexistente e senha errada. Duplicidade de cadastro retorna 409, dados inválidos retornam 400 e erros internos não expõem dados de conexão.

## Banco e validação

```powershell
# Após alterar src/database/schema.ts:
npm run db:generate
npm run db:migrate

# Verifica serviços e existência das tabelas, sem inserir dados:
npm run check:services

# Verificações independentes de Docker:
npm run typecheck
npm test
npm run build

# Executar o JavaScript compilado:
npm start
```

As migrações em `drizzle/` devem ser versionadas. A migração inicial cria `users`, `refresh_tokens`, enums, unicidade de e-mail/username, chave estrangeira com exclusão em cascata e índice de refresh tokens por usuário. A migração `0001` desativa o 2FA por padrão para novas contas e torna o hash de refresh único; preserva as flags das contas existentes. A migração `0002` usa timestamps com fuso para manter as expirações corretas entre servidores e interpreta os timestamps legados em UTC. As tabelas locais estavam vazias quando essa conversão foi aplicada. Execute migrações antes de iniciar uma instalação nova. `db:studio` abre a interface do Drizzle para inspeção local.

`npm test` verifica inicialização, documentação, validação, CORS, cookies, cadastro, login, JWT, revogação e limites de tentativas. Usa um repositório em memória nos testes HTTP e o Argon2 real para validar o armazenamento de senhas.

Os testes de integração usam PostgreSQL e Redis reais. Cada execução cria um schema aleatório isolado, aplica as migrações e remove somente esse schema ao terminar. Configure explicitamente as conexões de teste, por exemplo para os serviços locais:

```powershell
$env:AUTH_TEST_DATABASE_URL = 'postgresql://admin:admin_password@127.0.0.1:5433/social_db'
$env:AUTH_TEST_REDIS_URL = 'redis://127.0.0.1:6379'
npm run test:integration
```

Esses testes verificam transações, concorrência, rollback, restrições e o fluxo HTTP completo com as conexões reais. Sem as variáveis correspondentes, os testes de integração são marcados como ignorados. `check:services` também está disponível para conferir conexões e tabelas sem inserir dados.

## Próxima etapa

Implementar verificação de e-mail e 2FA com OTP e TTL no Redis, além do envio pelo Resend. Configure a chave do Resend e um endereço de domínio verificado antes de testar e-mails reais.

Referências de configuração: [Fastify com Zod e Swagger](https://github.com/turkerdev/fastify-type-provider-zod), [JWT para Fastify](https://github.com/fastify/fastify-jwt) e [migrações do Drizzle](https://orm.drizzle.team/docs/drizzle-kit-migrate).
