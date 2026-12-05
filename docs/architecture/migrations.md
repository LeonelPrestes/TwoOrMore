# Evolução física e implantação do modelo

Atualizado em **2026-12-04**. Este roteiro organiza migrations futuras; nenhum passo abaixo acrescenta uma migration ao journal por existir na documentação.

## Baseline existente

| Migration física | Efeito |
| --- | --- |
| `0000_init_auth.sql` | Enums USER/MODERATOR/ADMIN e FREE/PREMIUM; users/refresh_tokens; identidades únicas; FK da sessão com cascade e índice por usuário. |
| `0001_auth_sessions.sql` | Default de 2FA falso e hash de refresh único. |
| `0002_auth_timestamps.sql` | Datas de autenticação convertidas para timestamptz, interpretando registros anteriores em UTC. |

O [schema Drizzle](../../src/database/schema.ts) deve refletir esse baseline. `refresh_tokens.id` é o identificador de sessão do JWT. Renomeá-lo ou introduzir uma tabela `sessions` exige migração do protocolo de autenticação e testes de revogação; não é uma simples troca de nome no diagrama.

## Ordem proposta de expansão

| Lote futuro | Conteúdo | Dependência antes de liberar |
| --- | --- | --- |
| A — identidade de produto | Perfis, pessoas do casal, cidades, documentos/consentimentos, verificação e desafios temporários | Regras de composição/entrada e fornecedor; manter login existente funcionando. |
| B — mídia e relações | Assets privados, derivados, álbuns/grants, follows, amizades, bloqueios e certificações | Armazenamento privado, autorização, regras de certificação e descarte de evidências. |
| C — conteúdo e moderação | Posts/mídia, comentários/likes/salvos/visitas, denúncias, decisões e auditoria | Política de visibilidade e denúncia; ações idempotentes; índices de feed e fila. |
| D — descoberta | PostGIS, ponto aproximado, lugares, check-in, buscas e ranking | Resolução/validade da aproximação, licença/atribuição do fornecedor e limites de consulta. |
| E — comunicação e eventos | Conversas/mensagens/receipts, notificações/push, outbox, profissional/eventos/presença | Membership, bloqueios, entrega/retry, autorização profissional e limites de retenção. |
| F — financeiro e ciclo | Planos versionados, assinatura/pagamento/webhooks, uso e exclusão | Contratação/KYC do gateway, D01–D03, preços e políticas de cancelamento/retenção aprovadas. |

Modelagem e arquivos físicos não devem criar todas as funcionalidades de uma vez. Cada lote recebe migration aditiva, implementação, testes de integridade/autorização e critérios de saída. Não ativar job de cobrança, exclusão ou consumo por apenas existir a estrutura de deploy.

## Procedimento para cada alteração

1. Conferir schema, journal e constraints no banco alvo; confirmar ambiente e imagem imutável. Gerar a migration pelo Drizzle e revisar SQL e snapshot antes de versionar.
2. Testar banco vazio e upgrade a partir do baseline, incluindo dados válidos de usuário/sessão. Validar índices/constraints, continuidade da autenticação e consultas do módulo alterado.
3. Preparar backup verificável e confirmar que a restauração funciona em banco isolado. Backup não testado não é evidência suficiente de recuperação.
4. Em homologação, executar a migration uma vez com papel de migração próprio. Em produção, aplicar o mesmo artefato revisto, sem regenerar SQL no servidor e sem `schema push` destrutivo.
5. Aplicar padrão expandir → preencher → validar → mudar leitura/escrita → contrair. Coluna nova começa compatível com o binário anterior; backfill é paginado e reiniciável. Adicionar NOT NULL/FK/UNIQUE só depois de limpar conflitos e validar dados.
6. Usar locks/timeout apropriados e janela operacional para mudanças custosas. Índices criados com `CONCURRENTLY` exigem execução fora de transação; separar explicitamente esse passo do runner transacional em vez de inserir SQL incompatível no mesmo lote.
7. Atualizar a aplicação e verificar readiness, liveness, login/refresh/logout e smoke do recurso. Guardar commit, versão aplicada, horário e resultado, sem valores de credenciais.
8. Reverter primeiro o binário quando o schema ainda for compatível. Mudança de dados exige correção aditiva ou restauração coordenada, com tratamento de eventos recebidos depois do backup; rollback de container não desfaz migration.

## Critérios de integridade antes dos módulos reais

- Inserção duplicada e concorrente de identidade, relação, match, webhook e pedido de uso não gera duplicação.
- Casal não passa à condição aprovada com uma pessoa ou uma verificação faltante; mudança de composição invalida a elegibilidade anterior.
- Leitura/alteração por outra pessoa é bloqueada no servidor, inclusive URL conhecida de mídia, membro fora da conversa e operador sem papel.
- Relações direcionadas e pares canônicos não permitem auto-relação ou pares duplicados invertidos.
- Consulta geográfica usa ponto aproximado e limites; resposta/log não entrega coordenadas pessoais precisas.
- Falha entre atualização de dados e notificação não perde o evento; reprocessar não duplica efeitos.
- Consumo concorrente nunca ultrapassa a franquia aprovada nem a reinicia ao abrir outra aba; relógio e cálculo são do servidor.
- Aviso de retenção não suspende antecipadamente o login pelo uso indevido de `scheduled_deletion_at`; exclusão cancela quando a política aplicável exigir e nunca roda sem rechecagem/idempotência.
- Restore em ambiente isolado reaplica exclusões/tombstones e não reativa tokens, objetos ou credenciais que deveriam estar revogados, conforme procedimento aprovado.

Esses critérios são plano de verificação dos futuros módulos. Apenas os testes de autenticação já existentes comprovam o comportamento físico atualmente implementado.
