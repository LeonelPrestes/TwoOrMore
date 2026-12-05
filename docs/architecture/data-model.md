# Modelo lógico e dicionário de dados — v1

Atualizado em **2026-12-04**. Cobertura: RF01–RF30 e RN01–RN07 dos [requisitos](../../../front/docs/planejamento/requisitos-v1.md). **Físico atual:** apenas `users` e `refresh_tokens`. Todos os demais nomes abaixo são propostas para migrations futuras; um critério descrito não representa funcionalidade já disponível.

## Convenções

- Identidades novas usam UUID; relações puras podem usar chave composta. Datas de eventos usam `timestamptz`, comparação no servidor e UTC no armazenamento; o fuso da pessoa é aplicado na apresentação. Política que depende de calendário guarda também seu fuso/versionamento.
- FKs são obrigatórias salvo referência realmente opcional ou anonimização explicitamente prevista. `created_at` não muda; `updated_at` é atualizado pela escrita. Intervalos exigem `end > start`; valores monetários usam inteiro na menor unidade da moeda, nunca ponto flutuante.
- Estados pertencem a enums/checks e têm transições autorizadas no serviço. A declaração de uma tabela não concede acesso: toda query deve aplicar titularidade, bloqueios, papel, verificação e direito vigente conforme o recurso.
- Campos JSONB guardam dados de formato conhecido/validado; não recebem SQL, filtros arbitrários ou respostas completas de fornecedores por conveniência. Índices GIN só são adicionados para consultas realmente necessárias.
- Índices citados para tabelas propostas são parte do projeto. Os únicos índices já existentes são os descritos na seção física. Retenção e anonimização seguem políticas versionadas ainda a aprovar, sem inferir que três meses sempre significam 90 dias.

## 1. Identidade e verificação

| Entidade / estado | Campos centrais | Integridade e consultas |
| --- | --- | --- |
| `users` — **física** | UUID `id`; `username varchar(30)`; `email varchar(255)`; `password_hash`; enums `role`, `plan`; flags idade/e-mail/2FA; `scheduled_deletion_at`; datas | PK; UNIQUE username/e-mail. O serviço normaliza identidade; a restrição atual compara o valor armazenado e não é um índice `lower(...)`. Defaults USER/FREE e flags falsas. Senha é hash Argon2id. |
| `refresh_tokens` — **física** | UUID `id` usado no `sid`; FK `user_id`; `token_hash`; `user_agent` opcional; `expires_at`, `created_at` | FK users com CASCADE; UNIQUE hash; índice btree user_id. Rotação remove o registro anterior e insere um novo sob locks de usuário/sessão; o JWT antigo perde a sessão ativa. Não há token bruto no banco. |
| `profiles` — proposta | `id`, `user_id`, `public_code`, `type`, `display_name`, `bio`, `status_emoji/text`, `city_id`, `visibility_state` | UNIQUE user_id e public_code; type em casal/mulher/homem/trans/LGBT+; índices cidade/tipo/estado e cursor de criação. Alterar tipo exige revalidar composição e verificação. |
| `profile_people` — proposta | `id`, `profile_id`, `position`, nome de exibição e atributos por pessoa: cabelo, pelos, olhos, altura, sexualidade | UNIQUE(profile_id,position); posição 1 ou 2; altura/valores validados. Ao ativar perfil, transação/constraint diferida garante duas pessoas no casal e uma nos demais. Atributos sensíveis só aparecem conforme consentimento e visibilidade. |
| `legal_document_versions` — proposta | `id`, `kind`, `version`, `content_digest`, referência do texto, `published_at` | UNIQUE(kind,version); versão publicada imutável. Modelo visual de documento não entra como versão aprovada automaticamente. |
| `consent_records` — proposta | `id`, `user_id`, `document_version_id`, finalidade, decisão, `recorded_at`, origem minimizada | FK para versão exata; índice (user_id,finalidade,recorded_at DESC). Registro de evento preserva aceite/retirada; consentimentos opcionais não são agrupados em um boolean genérico. |
| `verification_cases` — proposta | `id`, `person_id`, provider, referência externa opaca, status pending/approved/rejected/expired, motivo permitido, datas | UNIQUE(provider,external_ref); índice fila(status,created_at). Perfil só é aprovado após todas as pessoas exigidas. Resposta do provedor é validada antes de mudar status. |
| `verification_attempts` — proposta | `id`, `case_id`, método facial/documental/manual, status, idempotency_key, evidência privada/referência, expires_at | UNIQUE(case_id,idempotency_key); fila por status/data. Guardar o mínimo necessário, preferindo referência/resultado do provedor; documentos e biometria não ficam em logs ou campos públicos. Prazo de descarte é política explícita. |
| `auth_challenges` — proposta | `id`, `user_id`, finalidade verify_email/reset_password/mfa_email, `secret_hash`, `expires_at`, `consumed_at`, tentativas | UNIQUE secret_hash; índices usuário/finalidade e expiração. Consumo atômico de uso único; não armazenar código/link em claro. Desafio de login não equivale a sessão autenticada. |
| `mfa_factors` / `mfa_recovery_codes` — proposta | fator por usuário/tipo, estado, referência de segredo cifrado; hashes dos códigos de recuperação | Um fator ativo do tipo escolhido por usuário; código de recuperação consumido uma vez. Habilitar 2FA somente após desafio confirmado. O fluxo atual recusa login 2FA até a integração existir. |

Autenticação por telefone exige identidade verificada e regra de recuperação própria antes de adicionar `user_identifiers`. Seu formato e sua contratação permanecem decisão de produto; o modelo atual preserva e-mail como identidade real.

## 2. Mídia e conteúdo

| Entidade proposta | Campos centrais | Integridade e consultas |
| --- | --- | --- |
| `media_assets` | `id`, `owner_profile_id`, tipo, chave privada do objeto, mime, tamanho, digest, processing/moderation status, dimensões/duração, datas | Chave do objeto UNIQUE; metadados coerentes com tipo e limites aprovados. Índice (owner_profile_id,created_at,id). Armazenamento original privado; nunca guardar mídia base64 na tabela. |
| `media_renditions` | `id`, `asset_id`, kind thumbnail/optimized/logo, versão, object_key, processing_state | UNIQUE(asset_id,kind,version); objeto privado. Logo fixo e selo do visualizador são controles distintos. |
| `profile_media` | `profile_id`, `asset_id`, ordem, tipo de apresentação, visibilidade | PK(profile_id,asset_id); posição consistente por perfil; somente mídia do titular/processada pode ser apresentada. |
| `albums` / `album_media` | álbum de profile, nome, visibilidade; relações com assets e ordem | FK de dono; UNIQUE(album_id,asset_id); índice dono/data. Álbum privado permanece privado mesmo que alguém conheça a chave do objeto. |
| `album_access_grants` | `album_id`, `grantee_profile_id`, estado requested/granted/denied/revoked, requested/decided/revoked_at | UNIQUE(album_id,grantee_profile_id); índices fila do dono e permissões do destinatário; dono não solicita ao próprio álbum. Bloqueio/revogação invalida novas entregas. Histórico da decisão fica na auditoria. |
| `media_access_events` | `id`, `asset_id`, viewer_profile_id, código público mostrado, `viewed_at`, versão do selo | Índices asset/data e viewer/data; retenção curta conforme finalidade aprovada. Nenhum arquivo ou coordenada individual no evento. |
| `posts` / `post_media` | post com author_profile_id, texto, visibility, moderation_state, created/edited/deleted_at; mídia com posição | Índices (author_profile_id,created_at DESC,id DESC) e elegibilidade/data; UNIQUE(post_id,asset_id). Exclusão lógica só é etapa de fluxo, não política de retenção eterna. |
| `post_likes` / `saved_posts` | actor_profile_id, post_id, created_at | PK(actor_profile_id,post_id); índice reverso para contagem/listagem. Salvos pertencem apenas à pessoa que salvou; autorização do post continua exigida ao abrir. |
| `post_comments` | id, post_id, author_profile_id, body, moderation_state, datas | Índice (post_id,created_at,id); autoria exigida para editar; ações administrativas auditadas. |
| `profile_visit_events` / `profile_likes` | visitante/autor e perfil alvo, timestamp; likes com chave do par | Visita é evento com índice (target_profile_id,created_at DESC); like UNIQUE(actor,target), CHECK actor != target. Exibição respeita plano/privacidade; retenção de visitas é configurada. |

O watermark do visualizador é gerado após autorizar o acesso e inclui o código de quem está vendo e o instante do servidor. Uma URL temporária precisa expirar; cache de uma entrega marcada para uma pessoa não pode servir a outra. Armazenar um log de acesso não protege por si só o arquivo. Não prometer impossibilidade absoluta de captura/cópia.

## 3. Relações, descoberta e ranking

| Entidade proposta | Campos centrais | Integridade e consultas |
| --- | --- | --- |
| `profile_follows` / `profile_blocks` | origin_profile_id, target_profile_id, created_at | PK do par direcionado; CHECK origem != alvo; índice inverso. Bloqueios prevalecem sobre seguir, descoberta, interações e mensagens. |
| `real_friendships` | low_profile_id, high_profile_id, requester_profile_id, pending/accepted/rejected/revoked, datas | UNIQUE par canônico, CHECK low < high e requester pertencente ao par; uma amizade requer aceites de ambos. Índices por participante/estado. |
| `profile_certifications` | sponsor_profile_id, certified_profile_id, status, created/decided_at | UNIQUE par atual; CHECK distintos; certificação não altera idade por si só. Critérios de quem pode certificar e revogação precisam de regra aprovada. |
| `poke_events` / `matches` | evento origem/alvo, client_request_id, created_at; match com par canônico e matched_at | UNIQUE(origem,client_request_id) para retry; match UNIQUE(low,high). Reciprocidade criada em transação, respeitando bloqueios e estado dos perfis. Frequência/expiração não são presumidas. |
| `cities` / `places` | cidade/código de região; lugar provider/provider_ref, nome, categoria, ponto público, cidade | UNIQUE(provider,provider_ref); GiST no ponto do lugar; atribuição/licença acompanha a origem. Coordenada pública de um estabelecimento não é coordenada exata de uma pessoa. |
| `profile_locations` | profile_id PK, `approximate_point geography(Point,4326)`, célula/resolução, invisible, updated_at, expires_at | GiST no ponto aproximado, índice validade; guardar aproximação, não histórico preciso. Selecionar candidatos com distância em metros e arredondar/agrupá-los antes da resposta. Precisão/resolução e prazo de validade exigem decisão. |
| `check_ins` | id, profile_id, place_id, started_at, ended_at, visibility | Índice parcial UNIQUE(profile_id) WHERE ended_at IS NULL; consultas por place/ativo. Confirmar que entrada/saída se referem ao próprio perfil e nunca publicar coordenadas individuais. |
| `saved_searches` | id, profile_id, nome, versão do filtro, filtros JSONB, datas | UNIQUE(profile_id,nome); allowlist de atributos/tipos/limites; filtros não autorizam acesso a atributos privados. |
| `ranking_snapshots` / `ranking_entries` | janela UTC start/end e instante de cálculo; profile_id, tipo/cidade, score e rank | UNIQUE(snapshot_id,profile_id); índice snapshot/tipo/cidade/rank. A janela é móvel de 24 h; snapshots identificam sua janela. Critérios antiabuso/empate são versionados antes de ativar ranking real. |

PostGIS é requerido quando a migration geográfica entrar. Requisições recebem limites de raio/paginação, e coordenadas exatas capturadas para derivar a célula não entram em logs, eventos ou resposta pública. Nenhum fornecedor de mapas deve receber identidade pessoal desnecessária ao cálculo.

## 4. Chat, notificações e comunidade

| Entidade proposta | Campos centrais | Integridade e consultas |
| --- | --- | --- |
| `conversations` / `conversation_members` | id, kind direct, par canônico; FK de membro, joined/left_at e cursor de leitura | Direct UNIQUE par canônico; PK(conversation_id,profile_id). Escrita/consulta exigem membro autorizado; chat em grupo é fora v1. Índices de inbox por perfil/atividade. |
| `messages` / `message_media` | id, conversation_id, sender_profile_id, client_message_id, body, estado, sent/edited/deleted_at; assets anexados | UNIQUE(sender_profile_id,client_message_id); índice (conversation_id,sent_at,id). Serviço valida associação do remetente à conversa e autorização dos anexos dentro da operação. |
| `message_receipts` | message_id, member_profile_id, delivered_at, read_at | PK(message_id,member_profile_id); datas coerentes; membro precisa pertencer à conversa. Presença/digitando têm TTL no Redis e não viram histórico permanente. |
| `notifications` / `notification_preferences` | destinatário, tipo, referência segura, created/read_at; preferências por perfil/canal/tipo | Índice destinatário/data e não lidas; UNIQUE(profile_id,channel,type) nas preferências. Eventos e mensagens externos usam outbox transacional e idempotência. |
| `push_subscriptions` | id, profile_id, endpoint e referências cifradas das chaves, status, datas | Endpoint com digest UNIQUE; credenciais/endpoint fora de logs e respostas de outros perfis; remoção ao revogar permissão ou invalidar assinatura. |
| `professional_accounts` | profile_id PK, tipo de organizador, display_name, status de aprovação, reviewer_user_id, datas | Só conta aprovada publica eventos reais; capability profissional é independente do tipo de perfil. Índices fila/status. |
| `events` | id, organizer_profile_id, place_id opcional, título, descrição, starts/ends_at, status draft/pending/published/cancelled, cover_asset_id | FKs; fim posterior ao início; índices estado/data/cidade e organizador/data. Publicação exige organizador autorizado e moderação quando aplicável. |
| `event_attendance` | event_id, profile_id, going/cancelled, datas | PK(event_id,profile_id); índice perfil/eventos. “Seguidos que vão” faz join com follow e aplica bloqueios/visibilidade, sem divulgar lista privada por simples contagem. |

Histórico bloqueado por assinatura continua armazenado segundo a política do produto, mas o servidor restringe leitura/entrega; esconder a composição no frontend não é autorização. Exclusão de conta, participação em chat e conteúdo de terceiros precisam de política de anonimização/retenção explicitada antes de apagar mensagens em cascata.

## 5. Assinatura, uso e ciclo de vida

| Entidade proposta | Campos centrais | Integridade e consultas |
| --- | --- | --- |
| `billing_plan_versions` | id, code/version, duration, amount_minor, currency, features, active_from/to | UNIQUE(code,version); moeda e quantias validadas; preços e vigências não recebem valores comerciais aprovados a partir do mock. Contratação registra a versão exata. |
| `subscriptions` | id, user_id, plan_version_id, provider/external_ref, status, period_start/end, renewal/cancel_at, datas | UNIQUE(provider,external_ref); índice user/estado/vigência; serializar alteração de entitlement por usuário. Direito vigente depende do período do servidor, não apenas de `users.plan`. |
| `payment_attempts` | id, user_id, subscription_id opcional, provider_ref, idempotency_key, amount_minor, currency, status, datas | UNIQUE(provider,provider_ref) e UNIQUE(user_id,idempotency_key). Não armazenar PAN/CVV; dados de cobrança ficam no provedor conforme contrato. |
| `payment_webhook_events` | provider/event_id, digest, assinatura verificada, received/processed_at, estado de processamento | PK(provider,event_id). Verificação antes de aplicar; retry não duplica pagamento/entitlement. Payload bruto, quando necessário, usa acesso/retenção próprios e não vai ao log. |
| `payment_receipts` / `refunds` | recibo ligado ao pagamento, número e snapshot dos totais; reembolso com amount, motivo e provider_ref | Recibo UNIQUE(payment_id)/número; refs de refund UNIQUE. Sob lock, soma reembolsada não excede capturado; moeda consistente. Recibo demonstrativo não é documento financeiro real. |
| `coupons` / `coupon_redemptions` | código/digest, regra versionada, validade/limites; coupon_id/user_id/payment_id | Código UNIQUE; idempotência por pagamento; limites concorrentes são transacionais. Percentuais/condições continuam decisão comercial. |
| `usage_policy_versions` | id/version, allowance_ms, window_duration, anchor_mode, timezone, foreground_rule, approved_at | RN01 fornece 300.000 ms/24 h; marco, pausa e renovação dependem D01. Política só é ativada após definição, sem seed de regra ainda aberta. |
| `usage_buckets` / `usage_events` | user_id/policy_id/window_start/end, allowance_ms da versão aplicada, consumed_ms; evento idempotente e intervalo observado no servidor | UNIQUE(user_id,policy_id,window_start); CHECK local 0 <= consumed_ms <= allowance_ms e integridade do valor com a versão de política; UNIQUE(bucket_id,event_key). Consumo compartilhado por abas/dispositivos e atualizado com lock/compare-and-set transacional. Duração declarada pelo cliente não é a fonte de verdade. |
| `retention_policy_versions` / `deletion_requests` | política com marco/fuso/duração/avisos; pedido user_id, policy_id, motivo, status, scheduled/cancelled/executed_at | Uma solicitação ativa por usuário; job idempotente e rechecagem de elegibilidade antes de apagar. D03 define marco e meses de calendário; não fixar 90 dias nem preencher automaticamente o campo de suspensão atual. |

Aviso, bloqueio de acesso, prazo para exclusão e execução da exclusão são eventos separados. Bloquear histórico não apaga o conteúdo; reativação e cancelamento de agendamento seguem a política aprovada. Retenção de documentos financeiros, denúncias, auditoria, backups e dados de terceiros exige decisão própria, sem presumir uma única cascade para toda a conta.

## 6. Moderação, auditoria e entrega assíncrona

| Entidade proposta | Campos centrais | Integridade e consultas |
| --- | --- | --- |
| `moderation_reports` | id, reporter_profile_id, categoria, status, datas; alvo por FKs opcionais de profile/post/comment/message/media/event | CHECK exatamente uma FK de alvo preenchida, em vez de um ID polimórfico sem integridade; índice fila(status,created_at). Denúncia de mensagem requer acesso legítimo ao contexto. |
| `moderation_decisions` | id, report_id, actor_user_id, ação, justificativa, created_at, reversal_ref opcional | Índice report/data; papel autorizado e auditoria na mesma transação da decisão. Revisão/reversão gera novo evento e preserva histórico de decisão. |
| `admin_audit_events` | id, actor_user_id opcional, ação, alvo/tipo permitido, correlação, resumo de alteração redigido, created_at | Índices ator/data e alvo/data; append-only pelo caminho de escrita. Excluir segredos, documento, biometria, localização pessoal precisa e texto privado desnecessário. Acesso administrativo restrito. |
| `outbox_events` | id, event_type, aggregate_id, idempotency_key, payload mínimo, created/available/processed_at, attempts | UNIQUE idempotency_key; índice parcial de pendentes por available_at. Evento nasce na transação do dado; worker faz claim com lock e retry limitado. Credenciais nunca entram no payload. |
| `job_runs` | id, tipo, chave da janela/versão, started/finished_at, status, contagens e erro permitido | UNIQUE(tipo,chave) para evitar repetição; erro redigido. Registrar execução não substitui idempotência da operação de negócio. |

## Regras comuns de exclusão e leitura

| Relação | Tratamento projetado |
| --- | --- |
| Sessões da conta | CASCADE já implementado ao remover users. Tokens expirados recebem rotina de limpeza futura e índice de expiração antes de grande volume. |
| Detalhes estritamente privados do perfil e relações puras | Exclusão/anonimização em lote de acordo com política; CASCADE só onde a perda do filho é esperada e não destrói histórico compartilhado. |
| Mídia em object storage | Tombstone no banco e evento de remoção no outbox; retry idempotente. Remover versões/derivados e invalidar entregas temporárias conforme política. |
| Mensagens, denúncias, decisões e pagamentos | RESTRICT/SET NULL ou pseudonimização conforme finalidade; definir retenção antes de implementar. Não usar CASCADE geral do perfil. |
| Redis, busca e CDN | Invalidar cache/índices e revogar capacidade de acesso; cache não é prova de autorização nem fonte durável. |
| Backup | Segue janela de retenção e procedimento de restauração; reexecutar tombstones/exclusões exigidos depois de restaurar, conforme política operacional. |

Todas as listas têm paginação/cursor e limite. Ordenação utiliza timestamp + ID para desempate. FKs e índices de acesso são definidos antes da liberação de cada módulo; índices de métricas e caches são ajustados com plano de query e volume representativos, sem adicionar um índice para todo campo.

## Cobertura de requisitos

| Requisitos | Domínio principal |
| --- | --- |
| RF01–RF06, RN04–RN05 | Identidade, fatores, verificação por pessoa, versões de documento e consentimentos |
| RF07–RF12, RN06 | Perfil/pessoas, mídia privada, álbum/permissões, relações e visitas |
| RF13–RF15 | Posts, comentários/likes/salvos, denúncias e bloqueios |
| RF16–RF20 | PostGIS aproximado, lugares/check-ins, buscas, poke/match |
| RF21–RF22 | Conversas/mensagens, receipts, notificações/preferences/push e outbox |
| RF23–RF25, RN01–RN03 | Planos versionados, assinatura, pagamentos/webhooks, uso e retenção |
| RF26–RF27, RN07 | Organizador profissional, eventos/presença e ranking móvel |
| RF28–RF30 | Auditoria, moderação, exportação/exclusão e operação; instalação PWA é uma capacidade do frontend, sem tabela obrigatória |
