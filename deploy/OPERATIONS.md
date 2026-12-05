# S4 — instalação, operação e pendências

Atualizado em **2026-12-04**. A arquitetura/modelagem está em [docs/architecture](../docs/architecture/README.md). Este arquivo documenta os artefatos executáveis, os testes realizados e o que depende de acesso externo.

## Entrega técnica

| Item | Implementação |
| --- | --- |
| Modelagem | Dicionário dos 30 requisitos, três diagramas ER e plano de migrations; tabelas físicas atuais distinguidas do modelo dos meses seguintes. |
| Ambientes | Desenvolvimento existente preservado; dois projetos Compose isolados, `twoormore-staging` e `twoormore-production`, com bancos, volumes, redes e segredos independentes. A segunda instalação local é um **ensaio de produção**. |
| Imagens | API runtime sem ferramentas dev; migrador separado; frontend nginx não-root; bases fixadas e release identificado por SHA/digest. Builds Linux amd64. |
| Banco | API com DML; migrador dono dos objetos da aplicação; bootstrap administrativo separado. PostgreSQL/PostGIS e Redis sem portas públicas. |
| Rede/TLS | Caddy termina HTTPS; nginx serve SPA e proxy da mesma origem; confiança nos IPs exatos de Caddy/nginx; nenhuma confiança numérica/genérica de proxy. |
| CI/CD | GitHub Actions nos dois repositórios: testes/builds/containers, publicação GHCR, staging automático condicionado ao host configurado e produção manual. Environments reais `staging`/`production` e política de branch `main` configurados. |
| Monitoramento | Prometheus, Blackbox e Alertmanager; sondas de API/dependências e frontend, regras de indisponibilidade/latência/coleta; painéis publicados somente em loopback. |
| Backup | `pg_dump` custom criptografado AES-256-GCM; verificação de integridade/formato, restauração em banco temporário e reaplicação de ownership/DML; timer diário preparado para o servidor. |
| Fornecedores | [Matriz técnica, fontes e condições comerciais](../docs/architecture/providers.md). Nenhum contrato ou aprovação comercial foi presumido. |

## Verificações realizadas

- API: 46 testes unitários e TypeScript; integração real de autenticação também faz parte do CI.
- Frontend: 201 testes e build no CI; container testado com filesystem read-only, usuário não-root, SPA, cache, headers, cookies/proxy e recuperação de DNS após substituir a API.
- Staging **e** ensaio de produção: migrations, API/Redis/PostGIS, HTTPS com CA verificada, telas/rotas, recusa de origem não autorizada, cadastro/login/perfil, cookie Secure/HttpOnly, rotação/revogação de JWT e logout.
- Backups dos dois ambientes: criação, integridade e restauração em banco temporário; o banco principal foi preservado. Backup adulterado foi rejeitado.
- Monitoramento dos dois ambientes: duas sondas em sucesso; regras de alerta testadas com `promtool`.
- Auditoria npm do backend após correção transitiva: zero vulnerabilidades reportadas, inclusive dependências do migrador. O override restrito de esbuild foi validado com build e migration real; não foi aplicado downgrade de Drizzle.

Essas verificações locais não comprovam publicação em servidor externo nem SLA de produção. Logs/causas de deploy devem ser consultados nas execuções atuais dos workflows: [backend](https://github.com/LeonelPrestes/TwoOrMore/actions), [frontend](https://github.com/LeonelPrestes/TwoOrMore-front/actions).

## Operação local

Na pasta `back`, o preparo inicial é:

```sh
node scripts/prepare-environment.mjs staging --local
node scripts/prepare-environment.mjs production --local
```

O comando gera segredos distintos e recusa sobrescrever um ambiente preparado. Os arquivos ficam em `deploy/environments/<ambiente>/`, ignorados pelo Git. Nunca publique esses diretórios nem a saída completa de `docker compose config`.

As imagens locais de validação usam `twoormore-api:s4-local`, `twoormore-api-migrate:s4-local` e `twoormore-web:s4-local`. Construa API/migrador com os targets de `Dockerfile` e frontend a partir do repositório frontend antes da primeira subida. Para uma instalação remota, use exclusivamente as referências publicadas pelos pipelines.

```sh
docker compose --env-file deploy/environments/staging/.env --env-file deploy/environments/staging/images.env -f deploy/compose.yaml up -d --wait db redis
docker compose --env-file deploy/environments/staging/.env --env-file deploy/environments/staging/images.env -f deploy/compose.yaml --profile ops run --rm -T migrate
docker compose --env-file deploy/environments/staging/.env --env-file deploy/environments/staging/images.env -f deploy/compose.yaml --profile edge --profile monitoring up -d --wait
node scripts/check-stack.mjs staging
node scripts/check-infrastructure.mjs staging
```

Troque `staging` por `production` para o ensaio local correspondente. `check-stack` usa contas fictícias removidas ao final. A verificação HTTPS exporta somente a **CA pública** do Caddy para `local-ca.crt` e valida o certificado com ela; não desativa a validação TLS.

| Local | Staging | Ensaio de produção |
| --- | --- | --- |
| HTTPS | `https://staging.localhost:18443` | `https://production.localhost:28443` |
| Web loopback | `http://127.0.0.1:18080` | `http://127.0.0.1:28080` |
| Prometheus | `http://127.0.0.1:19090` | `http://127.0.0.1:29090` |
| Alertmanager | `http://127.0.0.1:19093` | `http://127.0.0.1:29093` |

Certificados locais usam CA interna; navegadores precisam confiar nessa CA para navegação HTTPS sem aviso. Nenhuma CA foi instalada no sistema operacional. Na nuvem, Caddy solicita certificado público após DNS/portas configurados. O acesso HTTP local ao web é apoio de diagnóstico; a sessão completa deve ser testada por HTTPS.

Os endereços privados dos proxies ficam na primeira metade da sub-rede; a alocação dinâmica usa a segunda metade. Se houver conflito de rede no host, ajuste `APPLICATION_SUBNET`, `APPLICATION_DYNAMIC_RANGE`, `GATEWAY_IP` e `WEB_IP` juntos. `TRUSTED_PROXIES` na API recebe somente os dois IPs dos proxies daquele ambiente. Manter API privada e web em loopback é parte desse contrato.

## Preparação do servidor externo

1. Disponibilizar acesso administrativo a Ubuntu 24.04/22.04 **amd64**, disco persistente e domínio do ambiente. Usar hosts separados para staging/produção; cada host usa 80/443. O fornecedor da nuvem deve liberar 80/443 e restringir SSH a operadores autorizados.
2. Gerar `node scripts/deployment-bundle.mjs`. O pacote fica em `deploy/bundles/server`, sem `.env`, chaves ou backups.
3. Transferir o pacote para o servidor e executar `sudo bash bootstrap-host.sh staging staging.seudominio.com` (ou produção). O bootstrap instala Docker/Compose e Node 22 oficial com checksum, cria o usuário operacional e prepara os arquivos em `/opt/twoormore/<ambiente>`. Configurações existentes são preservadas.
4. Autorizar uma chave SSH de deploy no usuário `twoormore`; obter e verificar a host key pelo console do provedor. Não usar `StrictHostKeyChecking=no` nem aceitar chave de host sem verificação.
5. Fixar as três imagens publicadas em `images.env`. Iniciar DB/Redis, aplicar migrations, iniciar API/web e depois os profiles `edge`/`monitoring`. O primeiro bootstrap precisa conseguir obter as imagens dos dois repositórios; os deploys seguintes puxam somente o componente alterado.
6. Testar HTTPS/autenticação/monitoramento/backup no domínio externo. Ativar o timer com `sudo systemctl enable --now twoormore-backup@staging.timer` após a aplicação estar disponível.

O bootstrap foi revisado sintaticamente e o pacote foi gerado; sua execução em VM está pendente de acesso à nuvem. A instalação local existente não foi convertida em servidor público.

## Ativar CD no GitHub

Os environments já existem nos dois repositórios e aceitam a branch `main`. Em cada environment, configurar `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` e `DEPLOY_KNOWN_HOSTS` com os dados do host correspondente. Segredos de produção e homologação são distintos.

Depois da primeira instalação e da verificação das conexões, definir a repository variable `STAGING_DEPLOY_ENABLED=true`. Até isso acontecer, CI/publicação funcionam e o job remoto de staging fica desativado. Produção exige `workflow_dispatch` com versão já publicada; não acompanha automaticamente todo push.

`deploy-component.sh` usa lock por ambiente, valida repositório/tag/digest/revisão OCI, preserva o outro componente e volta ao pin anterior se o componente não ficar saudável. O token temporário do workflow chega pelo stdin e a configuração Docker temporária é removida. Rollback de imagem não desfaz SQL; migrations precisam seguir o plano de compatibilidade.

## Backup e recuperação

```sh
node scripts/backup.mjs staging create
node scripts/backup.mjs staging verify NOME_DO_ARQUIVO.tombak
node scripts/backup.mjs staging restore-check NOME_DO_ARQUIVO.tombak
```

O arquivo fica cifrado em `environments/<ambiente>/backups`. A chave `backup.key` fica separada no diretório privado do ambiente e nunca é impressa, incluída no bundle ou enviada ao Git. Guarde uma cópia dessa chave em armazenamento seguro separado dos arquivos cifrados; sem ela o backup não pode ser recuperado.

`restore-check` cria um banco `restore_check_<hex>`, restaura com o administrador para suportar as extensões PostGIS, transfere somente os objetos da aplicação ao migrador e verifica DML/isolamento do runtime. O banco temporário é removido no final. Não há comando para sobrescrever automaticamente o banco principal.

No servidor, o timer preparado roda diariamente às 03:15 UTC, com atraso aleatório de até 15 minutos. Backup e chave não devem depender apenas do disco do mesmo host; a cópia externa precisa de acesso ao armazenamento escolhido. Nenhuma rotina de exclusão das regras do plano gratuito é ativada pela S4.

## Responsabilidades externas ainda pendentes

- **Hospedagem/identidade de conta:** disponibilizar conta autenticada/servidor e autorização de cobrança do provedor. Não havia credenciais AWS, host/chave SSH ou conexão Railway confirmados nesta sessão.
- **Domínio:** informar/autorizar o domínio e acesso ao DNS para os dois ambientes.
- **Contratação:** identidade jurídica/KYC, aceite comercial e credenciais dos fornecedores. Pagamentos precisam de confirmação escrita que cubra o segmento adulto, empresa brasileira, Pix e recorrência por cartão; os candidatos pesquisados não comprovam todos esses itens juntos.
- **Destino operacional:** fornecer um canal autorizado de alertas e acesso a armazenamento externo de backup. Os alertas já são avaliados e aparecem localmente; nenhum destinatário externo foi inventado.

Com esses acessos, a configuração técnica restante pode ser executada pelo assistente. Scripts, imagens, ambientes e testes não substituem cadastro pessoal, dados de cobrança, KYC ou assinatura por seu responsável.
