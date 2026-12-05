# S4 — arquitetura e dados

Referência técnica em **2026-12-04**, alinhada aos [requisitos v1](https://github.com/LeonelPrestes/TwoOrMore-front/blob/main/docs/planejamento/requisitos-v1.md). Esta entrega define a fundação e a modelagem do produto; integrações e funcionalidades reais continuam nos meses previstos. O protótipo React permanece separado da identidade e dos dados da API.

## Começar pela área necessária

| Consulta | Fonte |
| --- | --- |
| Ambientes executáveis, CI/CD, monitoramento, backup e pendências | [Operação da S4](../../deploy/OPERATIONS.md) |
| Tabelas, campos, integridade, índices e cobertura do escopo | [Modelo e dicionário](data-model.md) |
| Relações entre entidades | [Diagramas ER](er-diagrams.md) |
| Sequência de implementação e atualização segura | [Plano de migrations](migrations.md) |
| Escolhas técnicas de fornecedores e condições de contratação | [Fornecedores](providers.md) |
| Esquema físico existente | [Drizzle](../../src/database/schema.ts), [migrations](../../drizzle) |

## Estado físico e modelo futuro

**Implementado:** `users`, `refresh_tokens`, autenticação por senha/JWT, rotação transacional e revogação de sessão. O esquema atual é a fonte para esses dois objetos. As demais tabelas descritas nestes documentos são **modelo lógico proposto para implementação posterior**; a documentação não cria tabelas, APIs, jobs nem permissões.

O modelo separa conta de autenticação, perfil público, pessoas representadas no perfil e capacidade profissional. Um casal é um perfil com duas pessoas; a senha pertence à conta. O tipo profissional é uma capacidade adicional do organizador, não uma sexta paleta de perfil. Credenciais independentes para cada pessoa do casal exigem uma decisão futura; o modelo v1 mantém uma conta responsável por perfil.

`users.plan` e `users.is_age_verified` são campos de compatibilidade do esquema atual. Quando os respectivos domínios forem implementados, a fonte será assinatura/vigência e verificação das pessoas do perfil; a API terá de atualizar esses campos de maneira consistente. A presença desses booleans não significa que o protótipo já aplique as regras de acesso.

**Atenção de compatibilidade:** hoje a autenticação considera indisponível qualquer usuário com `scheduled_deletion_at` não nulo, mesmo quando a data está no futuro. O campo não deve ser preenchido para enviar um simples aviso de possível exclusão. A implementação de retenção precisa separar aviso/agendamento de suspensão e adaptar explicitamente a autenticação. `updated_at` recebe valor inicial, mas não tem atualização automática por trigger.

## Contrato de execução

| Camada | Contrato |
| --- | --- |
| Entrada pública | Caddy termina TLS e encaminha ao frontend; somente HTTP/HTTPS de entrada ficam públicos. |
| Frontend | React/Vite compilado servido por nginx na porta interna `8080`; fallback de SPA; `/auth` e health da API seguem por proxy da mesma origem. |
| API | Fastify, porta interna `3333`; conexão privada a PostgreSQL e Redis; acesso por configuração explícita de origem/proxy. |
| Banco | PostgreSQL 16 + PostGIS, porta interna `5432`, volume próprio; migrations versionadas. |
| Redis | Redis 7, porta interna `6379`; rate limit atual, caches/presença futuros. O banco continua sendo fonte de sessão e dados duráveis. |
| Tarefas futuras | Workers/outbox para mensagens externas, mídia e rotinas; nenhuma rotina de cobrança/exclusão é ativada apenas pela infraestrutura. |

Os nomes finais dos serviços, imagens, arquivos Compose e comandos são definidos pelos artefatos de deploy versionados. Esta tabela é o contrato de comunicação, não evidência de que um servidor externo já está disponível.

## Separação dos ambientes

- **Desenvolvimento:** serviços locais e dados fictícios; PostgreSQL pode ser publicado apenas em `127.0.0.1:5433` para ferramentas locais. A API atual segue seu `.env` local.
- **Homologação:** projeto Compose, volumes, banco, segredo JWT, credenciais de fornecedor e origem próprios. Recebe a imagem do commit validado da `main`; deve usar sandboxes quando disponíveis.
- **Produção:** isolamento equivalente, domínio/TLS e credenciais reais próprios. Promover a imagem já validada por SHA/digest, com execução controlada e backup pré-migration.

Nenhum ambiente compartilha volume ou banco com outro. `.env`, chaves, tokens e dumps ficam fora do Git e das imagens. Banco/Redis não recebem portas públicas. Não copiar dados de produção para homologação; usar fixtures ou uma transformação de anonimização aprovada.

## Entrega e operação

Os dois repositórios produzem imagens separadas. CI valida código, testes e compilação; a publicação associa imagem ao commit. O ambiente é atualizado usando versões imutáveis compatíveis da API e frontend, com health checks após a implantação. Um deploy da API executa migrations uma vez antes da troca; múltiplas réplicas não iniciam migrations concorrentemente.

Logs estruturados usam ID de requisição, rota, status e duração. Não registrar senha, JWT, cookies, códigos, documentos, rosto, conteúdo privado de chat, coordenadas individuais ou payload completo de fornecedor. Identificadores públicos e caminhos também precisam de minimização conforme a finalidade do log.

Readiness verifica dependências; liveness detecta processo vivo. Monitoramento deve alertar sobre indisponibilidade, falhas de deploy, erro de migration, disco, banco, fila e backup vencido. Valores de alerta são parâmetros operacionais, não afirmações de SLA já obtido.

Backup inclui banco e objetos privados necessários para restauração. Guardar cópia cifrada fora do mesmo host, limitar acesso e testar restauração em banco isolado. Uma cópia no volume do servidor protege contra parte dos erros operacionais, mas não substitui recuperação após perda do host. RPO/RTO e retenção de backups precisam acompanhar capacidade e política aprovadas.

## Decisões ainda necessárias

As pendências D01–D03 dos [requisitos](../../../front/docs/planejamento/decisoes.md) definem janela de uso, vigência e marco dos três meses. O modelo suporta versões de política sem escolher respostas no lugar do cliente. Contratação de serviços, dados da conta/billing, domínio e responsáveis operacionais precisam ser registrados na implantação; a existência de templates não equivale a contrato, conta criada ou homologação no ar.
