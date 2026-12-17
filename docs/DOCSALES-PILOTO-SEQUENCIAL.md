# DocSales — homologação de duas assinaturas

Data: 16/12/2026. Etapa 1 do plano de integração. O fluxo operacional de Férias, banco, migrations e webhook não foram alterados.

## Entrega

- Base `src/docsales/`: cliente HTTP reutilizável, tipos, módulo NestJS e conferência de identidade/ordem/estado dos dois signatários.
- O módulo ainda não está importado no aplicativo. Não há Cron, rota pública ou envio automático novo.
- `scripts/docsales-piloto-sequencial.cjs`: preparação, envio explícito e consulta do único piloto. Participantes, PDF, respostas, links e estados ficam em `.private/docsales-sequencial/`, ignorado pelo Git.
- PDF fictício com três páginas de conteúdo e uma página final exclusiva para as assinaturas. Quatro páginas reabertas, texto verificado e páginas 1/4 renderizadas e inspecionadas. Sem sobreposição ou cortes no original.
- Download restrito às origens verificadas do provedor; nenhum Bearer é encaminhado ao armazenamento. PDF definitivo somente após confirmação de ambos os signatários, status final e disponibilidade do arquivo.
- Trava persistente antes da criação. Timeouts, respostas inválidas e falhas ambíguas não provocam novo envio automático. Repetição de rejeição HTTP 422 exige comando explícito, mantém código/participantes/PDF e registra outra tentativa.

## Resultado real

Foi criado exatamente um documento fictício: **3642779**, código `FERIAS-SEQUENCIAL-POC-CF90DB80`.

O retorno de criação foi confirmado por uma consulta autenticada:

- Documento: `sent`.
- `signing_order`: `true`.
- Signatário DP: ordem 1, `waiting`, sem data de assinatura.
- Signatário colaborador: ordem 2, `waiting`, sem data de assinatura.

As duas primeiras tentativas foram recusadas com HTTP 422. A segunda capturou a validação: `expiration_date` precisa de uma data AAAA-MM-DD maior ou igual à data atual. A terceira tentativa, corrigida, criou o único documento. Não houve repetição após confirmação de criação.

A expiração do piloto foi definida como 30/12/2026 (14 dias). É apenas uma validade técnica do teste. A regra operacional acordada para Férias continua sendo sete dias corridos antes do início, permitindo envio excepcional fora do prazo com registro de atraso e justificativa. O desenho futuro deve separar o prazo de controle da validade técnica exigida pela DocSales, para não bloquear a exceção aprovada pelo DP.

O teste usa `signature_upload`, com coleta pessoal pela DocSales, sem upload manual de documento assinado na Intranet. Posições configuradas somente na quarta página (índice 3), em espaços separados para DP e colaborador. A aparência após assinatura ainda precisa ser inspecionada no PDF definitivo.

## Roteiro executado com os participantes

1. Antes da assinatura do DP, verificar com o segundo participante se o convite não foi liberado ou se a assinatura está bloqueada. Não assinar fora da ordem. A confirmação de `signing_order` na API não comprova sozinha o bloqueio real.
2. O primeiro participante assina pessoalmente pelo convite DocSales.
3. Consultar e confirmar somente o DP como assinado, mantendo o mesmo ID.
4. O segundo participante assina pessoalmente.
5. Consultar, recuperar o PDF definitivo e inspecionar as quatro páginas, as duas assinaturas e eventuais páginas de evidência adicionadas pela DocSales.

O agente não assina em nome dos participantes e não acessa os links individuais automaticamente.

## Conclusão do piloto — 16/12/2026

O usuário confirmou que o primeiro participante recebeu o convite, assinou e, em seguida, a assinatura foi liberada para o segundo participante. Isso confirma a liberação sequencial observada pelos participantes; não foi realizado teste adversarial de tentativa de assinatura antecipada.

Consulta autenticada em 16/12/2026 às 15h17 (Brasília), no mesmo documento **3642779**:

- Documento: `approved`.
- DP (ordem 1): `approved`, assinado às **15:10:25**.
- Colaborador (ordem 2): `approved`, assinado às **15:15:00**.
- PDF definitivo recuperado com sucesso, com hash diferente do original.

O PDF final foi reaberto e renderizado: **cinco páginas**, sendo as quatro páginas do piloto e uma página adicional de relatório de assinaturas da DocSales. A página 4 contém as duas assinaturas nos espaços reservados, sem sobreposição ou corte; a página 5 contém o relatório de ambas as assinaturas. A inspeção foi visual e de estado da API, sem validação criptográfica independente.

Arquivo privado: `.private/docsales-sequencial/piloto-sequencial-assinado.pdf`. Respostas, prévias e evidências permanecem somente em `.private/`. Nenhum novo envio foi feito para concluir a homologação.

Resultado: assinatura sequencial no mesmo documento e recuperação do PDF com os dois signatários **comprovadas no piloto**. O módulo operacional de Férias ainda não foi conectado à integração.

## Operação local

```powershell
# Depois de cada assinatura pessoal, apenas consulta e eventual download:
node scripts/docsales-piloto-sequencial.cjs consultar
```

`preparar` exige participantes previamente definidos no arquivo privado. `enviar --confirmar-convites` cria e envia convites reais, exige autorização dos destinatários e é bloqueado se já houve tentativa ambígua ou criação confirmada. Não executar para repetir o piloto existente.

## Continuidade

A integração com o módulo de Férias foi implementada posteriormente. Configuração, operação, publicação e testes estão em [DOCSALES-FERIAS.md](DOCSALES-FERIAS.md). As descrições anteriores deste documento registram o escopo isolado do piloto.

## Próxima etapa do piloto original

Após homologação pessoal da sequência e recuperação do PDF com duas assinaturas: modelagem canônica no backend AD, armazenamento privado, integração de Férias, seleção do signatário pelo DESENVOLVIMENTO, prazo/exceções, bloqueio/cancelamento, UI e sincronização. A seleção em tela, identificação pelo AD, controle de atrasos e retirada do upload manual ainda não foram implementados nesta etapa.

O recebimento de webhook e a assinatura incorporada não foram homologados. Nenhuma configuração corporativa de webhook foi alterada.

Contrato público conferido: https://web.docsales.com/api-docs/v1/docsales-swagger.yml?locale=pt
