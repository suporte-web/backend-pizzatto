# DocSales — diagnóstico de geração do documento

Data dos testes: 16/12/2026. Endpoint: `POST https://web.docsales.com/api/v1/esign/documents?user_email=...`.

## Conclusão após os testes de controle

O fluxo foi desbloqueado. Um PDF fictício simples foi criado por GRH com HTTP 201 (3643290), e cancelado após o controle. O PDF fornecido, após normalização das mesmas páginas, também foi criado por GRH com HTTP 201, documento **3643329**, requisição `0e9df2e2-9244-4d3f-ba7d-44039cdffdda`.

O arquivo de entrada tinha um anexo de metadados `Content Credentials`, associado como `/C2PA_Manifest`. Copiar as páginas para uma estrutura sem esse anexo produziu um documento aceito pela DocSales. Os textos e pixels das duas páginas foram comparados como idênticos. O original foi preservado; a cópia preparada normalizada ficou vinculada ao envio confirmado.

Também foi corrigido um erro local encontrado após a criação: IDs de signatários retornaram como UUID, enquanto o campo estava definido como inteiro. A migration `20261217010000_assinatura_signatario_uuid` converteu o campo para texto; os dois identificadores foram sincronizados e a operação de envio foi concluída. Estado verificado: **AGUARDANDO_ASSINATURA_DP**, usando GRH como criador, sem erro pendente. Não há necessidade de reenviar o documento.

O gerador foi ajustado para normalizar cópias com esse manifesto, mantendo o original arquivado. Outros anexos ou campos editáveis não são descartados silenciosamente. Os testes integrados passaram a usar UUIDs de signatários e a limitar suas consultas às próprias fixtures, permitindo execução com registros operacionais presentes sem processá-los.

As seções seguintes registram o diagnóstico inicial, anterior à identificação dessa incompatibilidade.

## Evidências para o suporte

O mesmo token consegue consultar usuários e documentos com HTTP 200. As contas criadoras GRH e Leandro constam na lista de usuários. Um piloto anterior com Leandro, documento 3642779, foi criado e assinado com sucesso por dois participantes.

O PDF fornecido para o diagnóstico tem 27.501 bytes, duas páginas A4, sem criptografia e sem formulário AcroForm. A biblioteca PDF o carrega e o navegador renderiza ambas as páginas. O hash SHA-256 é `6e840169e810cae1d1d823dfb52ae6b65099744b4f7f66f597b602fc527bfd05`, idêntico à versão preparada pela Intranet.

Uma cópia foi regravada sem object streams, resultando em 28.715 bytes. Ambas as páginas tiveram texto e pixels comparados, sem diferença. Isso é uma verificação local; não comprova a compatibilidade com o processador de PDFs da DocSales.

| Teste | Criador | Horário Brasília | HTTP | X-Request-ID |
|---|---|---|---|---|
| PDF original fornecido | grh@pizzattolog.com.br | 16:40 | 500 | `85e4825b-2c21-42fa-a653-6c8a6ebfbe89` |
| PDF equivalente sem object streams | grh@pizzattolog.com.br | 16:42 | 500 | `043b3f25-85ff-49f5-aad8-4c8815f87bd0` |
| Mesmo PDF equivalente | leandro.patricio@pizzattolog.com.br | 16:44 | 500 | `e3b59723-8fd5-4bc3-a7cb-2831ca9cf650` |

Corpo de erro recebido nos três casos:

```json
{"message":"An unexpected behavior happened. Please, ensure that you are making requests according to our API documentation. [link da documentação]"}
```

Referência enviada: `FERIAS-66758ee0-a547-42f4-9713-87e563e37e2a`. Foram mantidos os dois signatários na ordem DP → colaborador, método `signature_upload`, idioma `pt-BR`, legislação `bra`, assinatura na segunda página (índice 1) e validade técnica `2027-03-16`.

Os testes não confirmaram ID externo. A consulta posterior de todas as páginas da listagem da data não localizou documento com esse código. O registro permanece INCERTO, sem repetição automática. O criador GRH e os bytes preparados originais foram restabelecidos no registro; as variantes e respostas do diagnóstico permanecem em `.private/docsales-diagnostico/`, fora do Git. A configuração padrão de assinaturas não foi alterada.

## Solicitação inicial ao suporte (superada pelos testes de controle)

Favor verificar nos logs as três requisições acima e informar a exceção responsável pelo HTTP 500. O retorno público não identifica campo inválido. Precisamos confirmar se há uma restrição do PDF, da referência `code`, do prazo, do posicionamento ou de outro parâmetro da criação. Os testes com dois criadores falharam, portanto não há evidência suficiente para atribuir o problema exclusivamente à conta GRH.

O token não deve ser encaminhado. O PDF pode ser enviado pelo responsável ao canal de suporte autorizado. Nenhuma mensagem ao fornecedor foi enviada pelo agente.
