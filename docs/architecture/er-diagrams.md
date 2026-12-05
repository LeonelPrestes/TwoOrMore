# Relações do modelo — v1

Atualizado em **2026-12-04**. Diagramas Mermaid para leitura no repositório. `users` e `refresh_tokens` são as duas tabelas físicas atuais; **todas as demais entidades são propostas**. Campos foram reduzidos às chaves centrais; o [dicionário](data-model.md) define estados, atributos, integridade e índices. O nome `PROFILES` representa um perfil, inclusive casal, e `PROFILE_PEOPLE` suas pessoas.

## Identidade, mídia e conteúdo

```mermaid
erDiagram
    USERS ||--o{ REFRESH_TOKENS : sessions
    USERS ||--o| PROFILES : owns
    PROFILES ||--|{ PROFILE_PEOPLE : represents
    PROFILE_PEOPLE ||--o{ VERIFICATION_CASES : verifies
    VERIFICATION_CASES ||--o{ VERIFICATION_ATTEMPTS : attempts
    USERS ||--o{ CONSENT_RECORDS : records
    LEGAL_DOCUMENT_VERSIONS ||--o{ CONSENT_RECORDS : version
    USERS ||--o{ AUTH_CHALLENGES : challenges
    USERS ||--o{ MFA_FACTORS : factors
    MFA_FACTORS ||--o{ MFA_RECOVERY_CODES : recovery
    PROFILES ||--o{ MEDIA_ASSETS : uploads
    MEDIA_ASSETS ||--o{ MEDIA_RENDITIONS : derives
    PROFILES ||--o{ PROFILE_MEDIA : displays
    MEDIA_ASSETS ||--o{ PROFILE_MEDIA : contains
    PROFILES ||--o{ ALBUMS : owns
    ALBUMS ||--o{ ALBUM_MEDIA : contains
    MEDIA_ASSETS ||--o{ ALBUM_MEDIA : asset
    ALBUMS ||--o{ ALBUM_ACCESS_GRANTS : grants
    PROFILES ||--o{ ALBUM_ACCESS_GRANTS : requests
    MEDIA_ASSETS ||--o{ MEDIA_ACCESS_EVENTS : viewed
    PROFILES ||--o{ POSTS : writes
    POSTS ||--o{ POST_MEDIA : attaches
    MEDIA_ASSETS ||--o{ POST_MEDIA : attachment
    POSTS ||--o{ POST_COMMENTS : comments
    PROFILES ||--o{ POST_COMMENTS : authors
    POSTS ||--o{ POST_LIKES : likes
    PROFILES ||--o{ POST_LIKES : actor
    POSTS ||--o{ SAVED_POSTS : saved
    PROFILES ||--o{ SAVED_POSTS : saves
```

## Relações, descoberta, conversas e eventos

```mermaid
erDiagram
    PROFILES ||--o{ PROFILE_FOLLOWS : origin_or_target
    PROFILES ||--o{ PROFILE_BLOCKS : origin_or_target
    PROFILES ||--o{ REAL_FRIENDSHIPS : participant
    PROFILES ||--o{ PROFILE_CERTIFICATIONS : sponsor_or_target
    PROFILES ||--o{ PROFILE_VISIT_EVENTS : visitor_or_target
    PROFILES ||--o{ PROFILE_LIKES : actor_or_target
    PROFILES ||--o{ POKE_EVENTS : sender_or_target
    PROFILES ||--o{ MATCHES : participant
    CITIES ||--o{ PROFILES : city
    PROFILES ||--o| PROFILE_LOCATIONS : approximate
    CITIES ||--o{ PLACES : located
    PLACES ||--o{ CHECK_INS : receives
    PROFILES ||--o{ CHECK_INS : checks_in
    PROFILES ||--o{ SAVED_SEARCHES : saves
    RANKING_SNAPSHOTS ||--o{ RANKING_ENTRIES : window
    PROFILES ||--o{ RANKING_ENTRIES : ranked
    CONVERSATIONS ||--|{ CONVERSATION_MEMBERS : members
    PROFILES ||--o{ CONVERSATION_MEMBERS : participates
    CONVERSATIONS ||--o{ MESSAGES : messages
    PROFILES ||--o{ MESSAGES : sends
    MESSAGES ||--o{ MESSAGE_MEDIA : attaches
    MEDIA_ASSETS ||--o{ MESSAGE_MEDIA : asset
    MESSAGES ||--o{ MESSAGE_RECEIPTS : receipts
    PROFILES ||--o{ MESSAGE_RECEIPTS : reads
    PROFILES ||--o{ NOTIFICATIONS : receives
    PROFILES ||--o{ NOTIFICATION_PREFERENCES : configures
    PROFILES ||--o{ PUSH_SUBSCRIPTIONS : subscribes
    PROFILES ||--o| PROFESSIONAL_ACCOUNTS : professional
    PROFESSIONAL_ACCOUNTS ||--o{ EVENTS : organizes
    PLACES o|--o{ EVENTS : hosts
    EVENTS ||--o{ EVENT_ATTENDANCE : attendance
    PROFILES ||--o{ EVENT_ATTENDANCE : attends
```

Relações que usam “origin_or_target” representam duas FKs para `profiles`; não uma FK genérica sem integridade. A conversa direta exige dois membros e um par canônico único. As cardinalidades quantitativas do casal e dos membros são verificadas na transação de ativação/criação, conforme o dicionário.

## Assinatura, uso, retenção e administração

```mermaid
erDiagram
    USERS ||--o{ SUBSCRIPTIONS : contracts
    BILLING_PLAN_VERSIONS ||--o{ SUBSCRIPTIONS : version
    USERS ||--o{ PAYMENT_ATTEMPTS : pays
    SUBSCRIPTIONS o|--o{ PAYMENT_ATTEMPTS : attempts
    PAYMENT_ATTEMPTS ||--o| PAYMENT_RECEIPTS : receipt
    PAYMENT_ATTEMPTS ||--o{ REFUNDS : refunds
    COUPONS ||--o{ COUPON_REDEMPTIONS : redeemed
    USERS ||--o{ COUPON_REDEMPTIONS : uses
    PAYMENT_ATTEMPTS ||--o{ COUPON_REDEMPTIONS : applies
    USERS ||--o{ USAGE_BUCKETS : consumes
    USAGE_POLICY_VERSIONS ||--o{ USAGE_BUCKETS : policy
    USAGE_BUCKETS ||--o{ USAGE_EVENTS : records
    USERS ||--o{ DELETION_REQUESTS : lifecycle
    RETENTION_POLICY_VERSIONS ||--o{ DELETION_REQUESTS : policy
    PROFILES o|--o{ MODERATION_REPORTS : reports
    MODERATION_REPORTS ||--o{ MODERATION_DECISIONS : decisions
    USERS o|--o{ MODERATION_DECISIONS : operator
    USERS o|--o{ ADMIN_AUDIT_EVENTS : actor
    USERS {
        uuid id PK
        string email UK
        string username UK
    }
    REFRESH_TOKENS {
        uuid id PK
        uuid user_id FK
        string token_hash UK
    }
    PAYMENT_WEBHOOK_EVENTS {
        string provider PK
        string event_id PK
        string processing_state
    }
    OUTBOX_EVENTS {
        uuid id PK
        string idempotency_key UK
        string event_type
    }
    JOB_RUNS {
        uuid id PK
        string job_key UK
    }
```

Eventos de webhook/outbox têm correlação por identificadores validados e idempotência; o diagrama não força uma FK para um identificador externo que ainda não existe. Denúncias têm uma FK de alvo entre as opções explícitas, com CHECK de exatamente um alvo. Auditoria pode preservar referência pseudonimizada após retirar a relação com a conta, conforme política aprovada.
