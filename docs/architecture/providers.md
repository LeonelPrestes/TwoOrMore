# Fornecedores — decisão técnica de S4

Pesquisa em **2026-12-04**, usando dez fontes oficiais selecionadas. O resultado é uma escolha técnica para orientar a integração; cadastro, orçamento aceito, KYC e assinatura não foram realizados por esta pesquisa. A aceitação comercial do negócio e do território deve ser confirmada para a entidade responsável pelo TwoOrMore.

## Matriz de decisão

| Serviço | Escolha técnica | Fundamentação e limite | Estado de S4 |
| --- | --- | --- | --- |
| Idade/entrada adulta | **Yoti Age Verification Service (AVS)** | A própria Yoti recomenda AVS para o segmento adulto em vez da integração isolada de Facial Age Estimation. AVS combina métodos; selfie e documento usam sessões. Começar pelo fluxo hospedado para web reduz captura própria de evidência; confirmar métodos disponíveis no Brasil. [Recomendação oficial](https://developers.yoti.com/age-estimation/overview), [visão técnica AVS](https://developers.yoti.com/age-verification/intro-headless-avs). | **Padrão técnico definido; contratação/configuração e homologação pendentes.** Veriff pode ser candidato de contingência após avaliação equivalente; não está qualificado nesta pesquisa. |
| Lugares/check-in | **Geoapify Places** | API de categorias e filtro geográfico. Aplicar atribuição a OpenStreetMap; no plano gratuito também a Geoapify. Conferir cobertura dos locais da cidade de lançamento com uma amostra e selecionar quota compatível. [API](https://apidocs.geoapify.com/docs/places), [armazenamento/atribuição](https://www.geoapify.com/places-api/). | **Padrão técnico definido; chave, quota e amostra de homologação pendentes.** A chave de lugares fica no backend. |
| Pagamentos | **Seleção comercial condicionada; CCBill como primeiro candidato para esclarecer lacunas** | CCBill publica atuação adulta e cartão recorrente. Sua lista consultada não apresenta Pix nem BRL; aceitar compradores globais não comprova cadastrar uma empresa brasileira. [Segmento adulto](https://ccbill.com/docs/Product-Information/adult.pdf), [métodos/moedas](https://ccbill.com/doc/accepted-payment-methods). | **Fornecedor de pagamento ainda não fechado.** Não existe evidência suficiente para afirmar suporte conjunto a Brasil + segmento + Pix + cartão recorrente. |
| Contingência de pagamentos | **Segpay, apenas se a entidade for elegível e houver confirmação dos meios** | Seu checklist adulto exige empresa nos EUA/UE/Reino Unido e presença material no local de registro. Isso impede assumir onboarding direto de uma empresa exclusivamente brasileira. O checklist não comprova Pix. [Checklist oficial](https://segpay.com/wp-content/uploads/2024/12/Adult_Content_Website_Checklist.pdf). | **Candidato condicionado, não reserva contratada.** Não propor abrir entidade estrangeira como passo automático. |
| Mídia e cópia externa | **Cloudflare R2 privado, API compatível S3** | URLs pré-assinadas concedem acesso temporário a um objeto/operação. A aplicação autoriza a pessoa antes de assinar; uma URL compartilhada permanece utilizável até expirar. Não expor bucket privado via URL pública para obter cache. [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/). | **Padrão técnico definido; conta/bucket/credenciais e condições de uso pendentes.** CDN de conteúdo privado exige camada de autorização própria antes do cache. |
| E-mail transacional | **Resend, preservando a dependência existente** | Domínio próprio precisa ser adicionado/verificado. Subdomínio dedicado pode separar reputação; não incluir fotos privadas ou conteúdo adulto em mensagens transacionais. [Domínios verificados](https://resend.com/docs/dashboard/domains/introduction). | **Mantido como escolha técnica; envio real continua adiado pelo usuário.** Domínio, remetente, chave e validação de uso comercial precisam estar prontos antes de ativar e-mail/2FA. |
| Moderação de imagem/vídeo | **Sightengine como candidato técnico** | O catálogo permite selecionar modelos, incluindo conteúdo adulto, violência e menores. Classificação automática é um sinal para regras/revisão, não comprovação de identidade/idade nem garantia de detectar todo conteúdo ilegal. [Modelos e início de integração](https://sightengine.com/docs/getstarted). | **Avaliar em sandbox com critérios e revisão humana antes de contratar.** Definir a política do produto para conteúdo permitido/proibido, limiares e contestação. |

Preços e quotas não foram fixados: variam com plano, volume, país e análise comercial. “Padrão técnico definido” não significa conta ativa, desconto, contrato, conformidade jurídica garantida ou integração de produção implementada.

## Pagamentos: condição objetiva para fechar a escolha

O requisito é um gateway ou uma composição explicitamente aprovada que atenda **empresa e liquidação no Brasil, atividade do TwoOrMore aceita por escrito, Pix e cartão com recorrência**. As fontes acima não fecham esse conjunto. Não substituir a exigência de Pix por “métodos globais” e não interpretar a ausência de Pix na lista consultada como uma confirmação universal de inexistência; pedir resposta específica ao fornecedor.

Perguntas prontas para o responsável enviar ao canal comercial que escolher:

1. A entidade responsável, registrada no Brasil, pode ser cadastrada e receber liquidação no Brasil? Em quais moedas, bancos e prazos? Existe entidade local/acquirer específico envolvido?
2. Esta rede social adulta com conteúdo gerado pelos usuários, verificação de idade e moderação é aceita? Solicitar aprovação escrita do modelo de negócio e condições da bandeira.
3. Há **Pix de cobrança** para essa categoria e entidade? Há suporte a expiração, confirmação, devolução, idempotência e ambiente de teste? Pix pontual e Pix Automático devem ser diferenciados; não exigir recorrência Pix se o produto só contratar cartão recorrente, mas registrar a opção aprovada.
4. Há **cartão recorrente** para essa mesma entidade/atividade? Como autorização, renovação, retentativa, cancelamento, chargeback e autenticação são tratados? A interface hospedada pode evitar captura de dados de cartão no TwoOrMore?
5. Há cobrança em BRL? Quais taxas por transação, câmbio, mensalidade, análise/registro, reserva, chargeback e reembolso? Há prazo mínimo, retenção de saldo ou custo de saída?
6. Qual API/webhook confirma a liquidação e a vigência? Solicitar especificação de assinatura, reentrega, identificador único, sandbox e exportação/reconciliação.
7. Quais políticas de conteúdo, registros de verificação de idade, denúncia/remoção e atendimento ao comprador são exigidas? Quais documentos devem ser apresentados pelo titular da empresa?

Registrar as respostas e identificar uma reserva que também passe nos critérios. Se nenhum candidato comprovar todos os pontos, a pendência comercial permanece aberta e a integração real de M7 não deve começar com um provedor presumidamente compatível. A arquitetura mantém um adaptador de cobrança e um contrato de webhook independente do nome do gateway para permitir a escolha correta.

## Configuração prevista, somente nomes

As variáveis abaixo são **nomes de configuração propostos para os adaptadores futuros**, não credenciais criadas nem variáveis que a API atual já consome. O formato final de certificado, ID e autenticação deve seguir o produto contratado. Guardar segredos separados por ambiente no gerenciador de segredos/arquivo protegido do host e no mecanismo de implantação; não em `VITE_*`, Git, imagem ou log.

| Adaptador futuro | Configurações propostas |
| --- | --- |
| Yoti AVS | `AGE_VERIFICATION_PROVIDER`, `YOTI_AVS_CLIENT_ID`, `YOTI_AVS_API_KEY`, `YOTI_AVS_PRIVATE_KEY_FILE` quando exigida pelo contrato, `YOTI_AVS_WEBHOOK_SECRET` ou verificação equivalente documentada, `AGE_VERIFICATION_RETURN_URL` |
| Geoapify | `PLACES_PROVIDER`, `GEOAPIFY_API_KEY`, `PLACES_REQUEST_TIMEOUT_MS`, `PLACES_CACHE_TTL_SECONDS`, `PLACES_MAX_RADIUS_METERS` |
| Gateway a selecionar | `PAYMENT_PROVIDER`, `PAYMENT_MERCHANT_ID`, `PAYMENT_API_KEY`, `PAYMENT_WEBHOOK_SECRET`, `PAYMENT_RETURN_URL`, `PAYMENT_ENVIRONMENT`; substituir por campos reais do produto após confirmação |
| R2 privado | `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`, `MEDIA_BUCKET`, `MEDIA_ACCESS_KEY_ID`, `MEDIA_SECRET_ACCESS_KEY`, `MEDIA_SIGNED_URL_TTL_SECONDS`; separar também destino/credenciais da cópia de backup |
| Resend — nomes atuais | `RESEND_API_KEY`, `EMAIL_FROM`; só habilitar após domínio/remetente verificados e prioridade de produto atualizada |
| Sightengine | `MODERATION_PROVIDER`, `SIGHTENGINE_API_USER`, `SIGHTENGINE_API_SECRET`, `MODERATION_POLICY_VERSION`; decisões e limiares são políticas aprovadas, não segredos |

IDs de sessão de verificação, referências financeiras e URLs pré-assinadas também podem carregar informação sensível. Limitar exposição e redigir logs; chaves de API e segredos permanentes não aparecem em query pública do frontend. A assinatura temporária de uma URL autorizada também deve ser removida dos logs. URLs de retorno/webhook devem ter origem HTTPS e lista permitida; não aceitar callback arbitrário informado pelo cliente.

## Critérios de contratação e de homologação

| Serviço | Evidência mínima antes de liberar produção |
| --- | --- |
| Idade | Elegibilidade da empresa/segmento, cobertura documental e métodos no Brasil, resposta de maioridade necessária ao produto, liveness/antifraude previstos, fallback/acessibilidade, DPA/subprocessadores, região, retenção/exclusão e preços por tentativa/revisão. Testar duas pessoas do casal, aprovado/rejeitado/inconclusivo, expiração e erro do provedor. |
| Lugares | Cobertura da cidade de lançamento, termos de armazenamento/atribuição, restrições de chave, quota/custo por uso e latência medida. Manter dados pessoais precisos fora da consulta de lugares e da resposta pública. |
| Pagamentos | Respostas escritas aos critérios anteriores, KYC aprovado, contrato e reserva qualificados, sandbox, cobrança/renovação/cancelamento/falha/reembolso e reentrega de webhook verificados sem duplicação. |
| Mídia/backup | Uso permitido para o negócio, região e termos, custo de armazenamento/operações/transferência, quota/alerta, conta e chave com menor privilégio, bucket privado e teste de restauração. Validar acesso expirado/negado e autorização antes de cada entrega privada. |
| E-mail | Uso permitido, domínio e DNS verificados, remetente, limites, bounces e alertas; testes transacionais autorizados antes de ativar recuperação ou segundo fator. |
| Moderação | Política de uso para o segmento, tipos de modelo licenciados, limites de imagem/vídeo, retenção/exclusão do material, desempenho observado no contexto do produto, fila humana e contestação. Sem metas de detecção de 100%. |

RPO/RTO, SLA e orçamento mensal devem ser preenchidos conforme contrato e capacidade efetiva. “Serviço oferece SLA” e “SLA contratado para nossa conta” são estados distintos. Guardar o responsável, data, versão do documento e evidência da confirmação.

## Responsabilidade que permanece com o titular

1. Identificar a entidade que contrata, país de registro, titular/representante, dados fiscais/bancários e orçamento; fornecer documentos de KYC diretamente ao fornecedor.
2. Criar ou conceder acesso às contas escolhidas e aceitar termos/contratos/billing com essa identidade. A equipe técnica pode configurar recursos após receber permissão/credenciais adequadas, sem preencher identidade ou assinar por outra pessoa.
3. Obter resposta comercial de pagamentos e aceitar a proposta que satisfizer os critérios. Não houve envio de mensagem, abertura de negociação ou contratação automática nesta entrega.
4. Autorizar/fornecer acesso ao domínio/DNS e aprovar textos/políticas operacionais necessários ao lançamento. Credenciais devem ser entregues por mecanismo apropriado, não coladas em documentos de projeto.

A parte técnica subsequente é configurar os adaptadores, segredos, callbacks, atribuição, testes, alertas e documentação operacional. Esses trabalhos ficam preparados pela arquitetura; não devem ser confundidos com etapas de assinatura ou prova de identidade do titular.
