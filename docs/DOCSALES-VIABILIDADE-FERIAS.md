# DocSales — estudo de integração com Férias

Análise em 14/12/2026. Escopo: leitura do plano fornecido, documentação pública atual e código local. Nenhuma chamada autenticada, envio de documento, contratação, migration ou mudança no fluxo de Férias foi realizada.

## Parecer

A automação do envio, acompanhamento e recuperação do documento é tecnicamente viável. O requisito de assinar exclusivamente dentro da Intranet permanece condicionado à confirmação oficial de incorporação pela DocSales e a uma prova de conceito. Uma URL de assinatura não comprova suporte a iframe, nem equivale a uma sessão temporária autenticada pelo AD.

## Contrato público conferido

Base: `https://web.docsales.com/api/v1`; autenticação Bearer no backend.

| Operação            | Contrato observado                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Criar documento     | `POST /esign/documents?user_email=...`, JSON com `esign_document.pdf` em Base64 e `signers` no mesmo envio |
| Consultar documento | `GET /esign/documents/{id}`                                                                                |
| Link do signatário  | `signers[].url_to_sign` na representação do documento                                                      |
| PDF final           | `approval.pdf_url`, com redirecionamento HTTP; pode estar indisponível enquanto arquivado                  |
| Reenviar convite    | `POST /esign/documents/{id}/resend?user_email=...`                                                         |
| Cancelar            | `PUT /esign/documents/{id}/cancel?user_email=...`                                                          |
| Restaurar arquivo   | `POST /esign/documents/{id}/restore`                                                                       |
| Configurar webhook  | `/webhook`, condicionado ao plano; confirmar antes se já existe consumidor corporativo                     |

O canal é definido em `signers[].delivery_method`. O contrato exige pelo menos e-mail ou WhatsApp; não documenta envio silencioso exclusivo pela Intranet. A identidade `user_email` do criador é distinta da identidade dos signatários.

A coleção Postman oficial contém uma inconsistência: a requisição denominada “eSign | Create document” aponta para a rota de reenvio. Usar o Swagger atual como referência e validar o comportamento real em homologação.

Não foram encontrados no contrato público: endpoint de sessão incorporada, SDK, autorização de iframe, duração do link individual, assinatura criptográfica/autenticação do webhook, identificador único de evento ou chave de idempotência da criação. Ausência na documentação não demonstra ausência do recurso no produto.

O modelo de webhook contém assinatura parcial. Os estados do documento e do signatário são diferentes: `approved` representa assinatura no contexto eSign, não aprovação de férias pelo gestor. O certificado separado é descrito no modelo DocGen; sua recuperação para eSign deve ser confirmada. Há diferenças entre os nomes dos eventos configurados e os nomes recebidos no payload.

## Encaixe no sistema existente

- `DocumentoFerias` já relaciona arquivos a uma parcela e possui tipo do documento, data de disponibilização e data de assinatura. Não precisa ser substituído.
- `solicitacaoFerias.service.ts` recebe o aviso do DP quando a parcela está aprovada e atualmente recebe do colaborador outro PDF, tratado como assinado. Esse recebimento manual não faz uma validação da assinatura DocSales.
- O ponto de disparo proposto é a disponibilização do PDF pelo DP, após todas as aprovações exigidas. A aprovação do gestor sozinha ainda não garante que exista um documento definitivo ou que a aprovação adicional tenha terminado.
- O retorno confirmado da DocSales deverá gerar o `AVISO_FERIAS_ASSINADO`, registrar a data efetiva do provedor e atualizar a parcela de forma transacional. Com vários signatários obrigatórios, a assinatura parcial não conclui a parcela.
- Uma alteração ou cancelamento das férias precisa reconciliar a assinatura externa pendente. Documentos e evidências já concluídos devem permanecer no histórico; uma nova versão exige novo documento e novo vínculo.
- A aplicação publica `/downloads/` com `useStaticAssets` em `src/main.ts`. Os documentos desta integração precisam de armazenamento privado e download com autorização; adicionar uma rota protegida sem retirar a exposição estática não resolve esse acesso.

## Ajustes recomendados no plano

1. Manter o módulo de integração no `backend-pizzatto`. Seguir a organização existente: models e migrations canônicos no `backend-active-directory-pizzatto`, com eventual schema dedicado `assinaturas`, preparado antes de qualquer aplicação no banco.
2. Vincular a assinatura ao ID e à versão do documento original de Férias. Manter o usuário interno estável e o identificador AD quando disponível, além do snapshot de nome/e-mail usado no envio.
3. Criar documento, signatários e histórico, acrescentando fila persistente de operações e recebimento de eventos com deduplicação. Não armazenar URLs de assinatura no histórico comum ou em logs.
4. Substituir a proposta de “criar sessão” por “obter acesso individual” até existir contrato oficial de sessão. Validar titularidade no backend antes de retornar qualquer link.
5. Tratar o webhook como aviso para consultar o documento na API autenticada. Não concluir assinatura usando apenas o payload recebido ou uma ação do frontend. Validar os dados contra o vínculo local.
6. Em timeout de criação, reconciliar antes de repetir: não há garantia pública de idempotência por `code`. Evitar documentos e cobranças duplicadas.
7. Separar estados de assinatura dos estados operacionais de Férias e do estado de download. Um documento confirmado no provedor, mas ainda sem PDF local, precisa permitir nova tentativa de recuperação.
8. Preservar original, PDF final, hashes e evidências disponíveis, com controle de acesso. O webhook exige endereço HTTPS público: localhost e redes privadas não são aceitos no cadastro documentado.

## Sequência recomendada

1. Confirmar com a DocSales: iframe/SDK e domínio permitido, comportamento e validade de `url_to_sign`, obrigatoriedade do convite externo, permissões da conta, autenticação/reentrega de webhook e evidências eSign.
2. Fazer uma prova de conceito com PDF fictício e signatário de teste autorizado: criar, assinar dentro da Intranet, receber evento, consultar status e recuperar arquivo final. Não alterar o consumidor de webhook existente sem verificar seu uso.
3. Após comprovar a incorporação, fechar modelagem e desenvolver um piloto de Férias: um aviso, um colaborador, acompanhamento e retorno automático.
4. Homologar duplicidades, falhas, cancelamento, troca de versão, arquivo arquivado e controle de acesso; depois ampliar a Central de Assinaturas para outros módulos.

O prazo de 13–21 dias do plano é preliminar. Só pode ser estimado com confiança após confirmar incorporação, contrato e retorno real da API. O desenvolvimento de toda a Central antes dessa validação aumentaria o retrabalho.

## Validação de acesso executada em 14/12/2026

Foi executado `node scripts/docsales-validar-acesso.cjs`, sem token e sem mutações no provedor. O diagnóstico é gravado em `.temp/docsales-validacao-acesso.json`, sem URLs individuais, dados de signatários ou credenciais.

Resultados observados:

- O contrato público confirma criação de documento e consulta, link individual do signatário e URL do PDF assinado. Não há rota de sessão/embedded nos paths consultados.
- A documentação pública respondeu com `X-Frame-Options: SAMEORIGIN`.
- O acesso de controle a um identificador de aprovação fictício foi redirecionado ao login, também com `X-Frame-Options: SAMEORIGIN`.
- Esses resultados bloqueiam a incorporação das páginas públicas examinadas em outra origem. Não estabelecem a política da página de assinatura de um documento válido.
- Não foram encontradas variáveis DocSales configuradas nos arquivos `.env*` da raiz dos três projetos. Apenas nomes e presença foram verificados; nenhum segredo foi exibido.
- A assinatura incorporada permanece **não homologada**: falta um link de signatário de documento fictício e a confirmação do fornecedor. Não foi assinado, enviado ou cancelado nenhum documento.

Para testar um link já existente, salvar somente a URL individual em `.private/docsales-signer-url.txt`, arquivo local ignorado pelo Git, e executar:

```powershell
node scripts/docsales-validar-acesso.cjs --signer-url-file .private/docsales-signer-url.txt
```

O acesso pode registrar leitura do documento no provedor; utilizar documento fictício destinado à homologação. O diagnóstico verifica HTTP e política de frame, mas não substitui o teste no navegador na origem da Intranet, nem a confirmação oficial. Ausência de bloqueio HTTP não significa suporte garantido.

Para criar um documento fictício por API, ainda são necessários token no ambiente local e definição dos e-mails do usuário criador e do signatário de teste. O contrato determina que a criação entrega um convite por um canal habilitado; o comando de diagnóstico não faz essa criação.

Perguntas que devem ser esclarecidas pela DocSales antes de fechar o piloto: a página `signers[].url_to_sign` pode ser incorporada no domínio da Intranet? Há configuração de `frame-ancestors`/X-Frame-Options para isso? O link individual tem expiração e validação adicional? Há um método oficial de sessão incorporada ou de envio sem convite externo? A confirmação pode ser solicitada pela equipe; nenhuma mensagem ao fornecedor foi enviada nesta validação.

## Referências públicas

### Complemento — token configurado

Após o usuário configurar `DOCSALES_API_TOKEN` no `.env` do `backend-pizzatto`, foram feitas consultas autenticadas somente de leitura. A credencial não foi exibida nem salva no diagnóstico.

- `GET /users`: HTTP 200, confirmando autenticação e acesso à consulta.
- `GET /esign/documents?created_at=2026-12-14`: HTTP 200. Não foi encontrado candidato de teste pelo título nos documentos retornados para essa data. Nenhum link individual de documento operacional foi aberto.
- `GET /webhook`: HTTP 404; nenhuma configuração foi criada ou substituída.

Evidência sanitizada: `.temp/docsales-validacao-token.json`. Ainda é necessário identificar um documento fictício ou os e-mails do criador e do destinatário autorizado para homologação. A criação pela API pode disparar um convite real, portanto não foi inferido um destinatário a partir da lista de usuários. Autenticação validada não comprova permissão de criação nem suporte a iframe.

### Prova de conceito com documento fictício — 14/12/2026

Com os e-mails fornecidos pelo usuário, foi validado o criador ativo e enviado exatamente um documento fictício por API. O PDF informa explicitamente que é um teste de integração e não constitui aviso de férias, contrato ou autorização. Nenhuma assinatura foi executada pelo agente.

- Criação: HTTP **201**, ID **3638281**, status `sent`.
- Consulta posterior: HTTP **200**, signatário `waiting`, `approved_at` nulo.
- O provedor retornou um link individual. O GET desse link terminou na página `/approval/`, com HTTP **200**, `X-Frame-Options: SAMEORIGIN` e sem `frame-ancestors` na CSP observada.
- **Conclusão técnica:** essa resposta não permite incorporação por iframe em outra origem. Não foi executado teste visual no navegador nem obtida confirmação oficial do fornecedor. O cabeçalho do link válido já impede considerar a assinatura incorporada homologada na configuração atual. Não contornar a proteção por proxy.
- A resposta da API já possui `approval.pdf_url` enquanto o signatário ainda está pendente. Portanto, presença de URL de PDF não prova assinatura concluída. A integração deverá conferir o status final e todos os signatários obrigatórios antes de registrar conclusão ou baixar um arquivo como versão final assinada.
- Falta a assinatura pessoal do destinatário para validar a transição de status e a recuperação do PDF final. O recebimento de webhook não foi homologado nem configurado.

O PDF, a resposta original e o link individual foram salvos somente em `.private/`, que está ignorado pelo Git. A evidência sanitizada fica em `.temp/docsales-poc-verificacao.json` e `.temp/docsales-validacao-acesso.json`. O estado privado registra a tentativa de criação para prevenir repetição acidental.

Texto técnico para a equipe encaminhar ao suporte, caso necessário:

> Criamos pela API V1 o documento fictício 3638281. O link `signers[].url_to_sign` abre a página de assinatura, mas a resposta retorna `X-Frame-Options: SAMEORIGIN`, sem CSP `frame-ancestors` permitindo nossa Intranet. Existe mecanismo oficial de Embedded Signing, SDK ou configuração de domínio para incorporar essa página? Precisamos confirmar também a expiração e proteção do link individual. Não pretendemos remover os cabeçalhos via proxy. Podemos fornecer o domínio exato da homologação para configuração.

### Links

### Confirmação após assinatura pessoal do destinatário

Após o destinatário informar que assinou, a consulta autenticada do documento **3638281** retornou HTTP 200, status do documento `approved` e status do signatário `approved`. O timestamp retornado foi **14/12/2026 às 17:57:06, horário de Brasília**. A assinatura foi realizada pelo destinatário, não pelo agente.

O PDF final foi recuperado com HTTP 200, `Content-Type: application/pdf`, cabeçalho `%PDF-` e tamanho de 3.093.061 bytes. O hash SHA-256 difere do original, e o arquivo foi salvo em `.private/docsales-poc-assinado.pdf`. O download requer seguir o redirecionamento ao armazenamento S3 do provedor; o token administrativo não foi encaminhado ao armazenamento. Não foi realizada validação criptográfica independente do certificado do PDF.

Com isso, foram comprovados: autenticação, criação, envio do convite, consulta do link individual, assinatura pessoal, atualização do status por consulta e recuperação do PDF final. Ainda não foram homologados: iframe no domínio da Intranet, confirmação oficial de Embedded Signing, recebimento de webhook e processamento automático no módulo de Férias. A recuperação do PDF por consulta não demonstra entrega de webhook.

Evidência sanitizada: `.temp/docsales-poc-verificacao-assinatura.json`.

- [Documentação oficial](https://web.docsales.com/api-docs/index.html)
- [Swagger utilizado pela documentação](https://web.docsales.com/api-docs/v1/docsales-swagger.yml?locale=pt)
- [Página oficial da API](https://www.docsales.com.br/esign-as-a-service/)
- [Coleção Postman oficial](https://storage.googleapis.com/site-docsales/Docsales%20-%20API.postman_collection.json)

Código consultado: `src/ferias/solicitacaoFerias.service.ts`, `src/ferias/ferias.controller.ts`, `src/ferias/statusFerias.service.ts`, `src/main.ts`; model canônico `backend-active-directory-pizzatto/prisma/schema/public/88-documentoFerias.model.prisma`.
