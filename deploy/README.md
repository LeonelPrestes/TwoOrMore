# Entrega da API

O `Dockerfile` tem targets `runtime` e `migrate`, ambos com Node 22 e usuário `node`. A imagem de API contém apenas dependências de produção e JavaScript compilado; o migrador separado contém Drizzle Kit e os arquivos de migração. Nenhum `.env` local é copiado. O healthcheck da API consulta `/health/ready`.

## Pipeline

- `ci.yml`: PR/push em `main` executam instalação reproduzível, TypeScript, testes unitários, integração real com PostGIS 16/Redis 7 e build das duas imagens.
- Depois da CI no push em `main`, publica `ghcr.io/<owner>/twoormore-api:<sha40>` e `ghcr.io/<owner>/twoormore-api-migrate:<sha40>`. Reexecuções preservam uma tag de commit existente.
- `vars.STAGING_DEPLOY_ENABLED=true` habilita o deploy automático em staging depois da publicação.
- `deploy.yml`: atualização manual de staging/produção por `workflow_dispatch`, com SHA completo publicado e pertencente ao histórico de `main`. Produção não tem gatilho automático; configure revisores no GitHub Environment `production`.

Os Environments `staging` e `production` usam os mesmos nomes de secrets, com valores separados: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` e `DEPLOY_KNOWN_HOSTS`. O último deve conter a chave pública do host conferida por um canal confiável; a conexão não usa `StrictHostKeyChecking=no` nem aceita automaticamente uma chave obtida na hora do deploy. O host usa SSH na porta 22 e precisa ser Linux x86-64 com Docker Compose v2 e `flock`.

## Contrato com a infraestrutura

O stack deve existir em `/opt/twoormore/staging` ou `/opt/twoormore/production`, com proprietário/permissões apropriados ao usuário de deploy:

- `compose.yaml`: serviços `api`, `migrate` (profile `ops`) e `web`; as dependências PostgreSQL/Redis precisam estar saudáveis antes do primeiro deploy.
- `.env`: configurações do ambiente e credenciais, fora do Git e com permissão restrita. A API escuta em `0.0.0.0` dentro do contêiner; origens de produção precisam ser HTTPS.
- `images.env`: referências das imagens. `api.image` usa `${API_IMAGE}`, `migrate.image` usa `${MIGRATION_IMAGE}` e `web.image` usa `${WEB_IMAGE}`. Um deploy altera somente as chaves do componente solicitado.

Execute o script canônico de dentro do diretório do ambiente:

```sh
./deploy-component.sh api ghcr.io/leonelprestes/twoormore-api:<sha40> ghcr.io/leonelprestes/twoormore-api-migrate:<sha40>
./deploy-component.sh web ghcr.io/leonelprestes/twoormore-web@sha256:<digest64>
```

O usuário GHCR chega na variável `GHCR_USER`; o token de leitura chega exclusivamente pelo stdin. O owner esperado é `leonelprestes`, podendo ser configurado em `EXPECTED_IMAGE_OWNER` para uma migração explícita de organização. Referências aceitam tag de commit com 40 caracteres ou digest SHA-256. A label OCI `org.opencontainers.image.revision` precisa conter o SHA completo; API e migrador precisam da mesma revisão. Uma tag também precisa corresponder a essa label.

A autenticação temporária do Docker é removida no fim. O script usa `.deploy.lock` por ambiente, preserva a imagem do outro componente, aplica migrações antes da API e aguarda o healthcheck. Em falha, restaura a referência anterior do componente; migrações de banco são somente progressivas, portanto o rollback de imagem não desfaz dados ou esquema. O token usado por um deploy web só precisa ler o pacote web; o script não tenta baixar imagens da API nesse caso.

O workflow backend envia o script versionado por SCP, instala-o com troca atômica para `deploy-component.sh` e o executa por SSH. O primeiro bootstrap do stack também deve instalar esse arquivo para que o pipeline frontend possa utilizá-lo. Não é necessário instalar Node no host. Dados persistentes e backups pertencem ao stack de infraestrutura; o script não remove volumes ou serviços PostgreSQL/Redis. A saída do migrador em CD é resumida para não expor valores de conexão nos logs.

Referências: [build multi-stage do Docker](https://docs.docker.com/build/building/multi-stage/) e [publicação no Container Registry pelo GitHub Actions](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images).
