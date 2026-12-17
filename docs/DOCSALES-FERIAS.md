# Assinaturas eletrônicas de Férias

Implementação em 16/12/2026, após o piloto sequencial 3642779. Primeiro consumidor do `DocSalesModule`. O token permanece somente no backend: `DOCSALES_API_TOKEN`.

## Uso

1. DESENVOLVIMENTO acessa **Departamento Pessoal → Férias → Configurar assinaturas**.
2. Seleciona o criador ativo da conta DocSales e o usuário ativo da Intranet/AD que assinará pelo DP. A configuração não altera documentos já enviados.
3. DP envia o PDF de uma parcela aprovada. DESENVOLVIMENTO também pode escolher outro signatário nesse envio. Nome/e-mail do colaborador são obtidos pelo vínculo da parcela, nunca aceitos como campos livres do frontend.
4. A fila envia um único documento com dois signatários, DP primeiro e colaborador depois. O provedor entrega os convites por e-mail.
5. Os participantes acessam **Pessoas e Cultura → Minhas assinaturas**, em `/assinaturas`, ou o convite DocSales. O responsável do DP também pode usar o botão Minhas assinaturas na página de Férias.
6. A assinatura abre em outra aba. O backend fornece somente o link do usuário autenticado e verifica a ordem. Perfis administrativos não podem personificar outro signatário.
7. Após as duas assinaturas, o PDF definitivo é armazenado antes da conclusão local. Só então a parcela passa para `DOCUMENTO_ASSINADO`. O upload manual foi removido; a rota antiga informa que foi desativada.

Os estados de aprovação, afastamentos, antecedência de solicitação, modalidades e aprovações adicionais das férias foram mantidos. Não são enviados automaticamente documentos anteriores à integração.

## Prazo e versões

- Referência operacional: sete dias corridos antes do início das férias, com calendário de Brasília. Na própria data limite, o documento ainda está dentro do prazo.
- Depois do limite, o envio continua permitido com justificativa obrigatória. São registrados usuário responsável, data, dias de atraso e justificativa. O momento efetivo de envio também é verificado: atraso de processamento é identificado mesmo se o upload ocorreu dentro do prazo.
- A conclusão depois da referência também é registrada separadamente.
- A API exige `expiration_date`. O documento usa uma validade técnica de 90 dias após o registro, estendida até 30 dias após o início das férias quando necessário. Isso não substitui a referência de sete dias nem bloqueia a exceção de envio após essa referência.
- O PDF original é preservado; a versão enviada ganha uma página A4 com espaços separados para DP e colaborador. As páginas originais não são reduzidas.
- PDFs com manifesto C2PA (`Content Credentials`) recebem normalização da cópia preparada: as páginas são preservadas e o anexo de metadados não é levado ao assinador. O original permanece intacto. Quando há outros anexos ou campos editáveis nessa combinação, o envio solicita uma exportação do documento principal, em vez de eliminar conteúdo silenciosamente.
- Substituição exige justificativa. A versão anterior fica no histórico, o acesso é bloqueado e o cancelamento externo é enfileirado. O novo envio aguarda a confirmação do cancelamento anterior.
- Cancelamento de férias e replanejamento bloqueiam as assinaturas das parcelas afetadas na mesma transação. Também há revalidação de datas/status/participantes ao liberar acesso e sincronizar. Documentos assinados são preservados como histórico, sem tentativa de apagar a evidência já concluída.

## Estrutura

- Fonte canônica: `backend-active-directory-pizzatto/prisma/schema/assinaturas/10-documento.prisma`.
- Migration: `20261217000000_assinaturas_docsales`, aplicada somente no desenvolvimento local `sistema_interno`.
- Correção adicional: `20261217010000_assinatura_signatario_uuid`, também aplicada no desenvolvimento. O documento tem ID numérico; o identificador externo do signatário é armazenado como texto para aceitar os UUIDs retornados pela API.
- Schema `assinaturas`: documento, signatários, eventos, operações e configuração. Há vínculos reais com `DocumentoFerias` e `UsuarioChat`, restrição de exclusão de registros vinculados, uma versão ativa por parcela e chaves únicas de operações/eventos.
- `src/docsales/`: cliente HTTP, fila/sincronização, autorização de links, armazenamento privado e endpoint de webhook.
- `src/ferias/feriasAssinaturas.*`: permissões/configuração do consumidor, upload, vínculo à parcela e conclusão no domínio de Férias.
- `src/pages/assinaturas/`: página individual do colaborador; não exige acesso à área administrativa. TERCEIRO continua restrito ao Organograma.

## Agendamento, falhas e webhook

O Cron `docsales-assinaturas` executa a cada minuto, sem disparo no bootstrap. Processa a fila e sincroniza estados/PDFs pendentes. Uma operação é reservada atomicamente antes do envio. O estado de cada signatário é confirmado pela API; uma consulta antiga não desfaz uma assinatura já confirmada.

Uma criação sem confirmação fica em `INCERTO` e **não é repetida automaticamente**. DESENVOLVIMENTO pode conciliar informando o ID existente; código e participantes precisam corresponder ao registro local. Conciliação não cria outro documento. Reenvios de convites exigem ação explícita, com bloqueio de duplicidade por janela de cinco minutos; uma falha ambígua de reenvio também não provoca repetição automática.

Falhas de consulta, cancelamento e recuperação do PDF são retomadas. O cancelamento é conferido por consulta antes de repetir a mutação. Operações interrompidas são recuperadas por estado persistido.

O endpoint `POST /integracoes/docsales/webhook/:segredo` apenas antecipa uma consulta autenticada; não aceita o payload como prova de assinatura. O segredo é gerado no banco e a rota está disponível somente na consulta de configuração para DESENVOLVIMENTO. Seu cadastro exige a URL HTTPS pública da instalação. **Nenhuma configuração de webhook existente na conta DocSales foi alterada**; a atualização automática já funciona pelo Cron. Recebimento externo de webhook ainda não foi homologado.

## Arquivos e publicação

- Originais, versões preparadas e finais ficam em `.private/assinaturas/<UUID>/`, fora da pasta estática. A aplicação precisa de escrita nessa pasta.
- Em publicação, montar armazenamento persistente para `.private/assinaturas` e incluir a pasta no backup. Réplicas do backend precisam compartilhar esse armazenamento. Não há Dockerfile/Compose neste repositório para configurar esse volume automaticamente.
- Os arquivos antigos permanecem em `downloads/ferias/documentos` e precisam continuar disponíveis no disco/backup, mas o acesso HTTP estático a essa subpasta agora é bloqueado, inclusive caminhos codificados ou com variações de caixa. O download é pela rota autenticada do ID do documento.
- Links de signatários não são persistidos em logs/eventos nem listados nas telas de gestão. O download externo não encaminha o Bearer ao armazenamento; segue apenas as origens verificadas da DocSales. Hashes permitem conferir a integridade dos PDFs locais.
- Antes de publicar outro ambiente: aplicar a migration pelo backend AD, sincronizar/gerar os clientes Prisma, instalar dependências (incluindo `pdf-lib`) e compilar/reiniciar o backend e o frontend.
- O primeiro envio real exige que DESENVOLVIMENTO escolha a configuração na tela. Não foi criado um signatário operacional padrão a partir dos participantes fictícios do piloto.

## Verificação

- Piloto real anterior: assinatura sequencial, duas assinaturas no mesmo documento e recuperação do PDF final, com página adicional de relatório da DocSales.
- 252 testes unitários de Férias e DocSales, incluindo regressões das aprovações, regras de prazo, bloqueios de acesso, composição do PDF e normalização de metadados.
- `node scripts/docsales-ferias-verificar.cjs --development`: fluxo integrado no PostgreSQL local, API simulada, criação única, assinatura parcial/final, download privado, atraso, substituição, cancelamento, timeout, conciliação e espera do cancelamento anterior. ROLLBACK obrigatório; HTTP real proibido no teste.
- Interface validada com APIs simuladas: configuração exclusiva de DESENVOLVIMENTO, seleção do DP, justificativa obrigatória, retirada do botão antes da liberação, cancelamento, página do colaborador e download autenticado. Prévia desktop/mobile em `.temp/`, ignorada pelo Git.
- Builds de backend/frontend e validação dos schemas. Nenhum novo convite real foi enviado ao desenvolver o consumidor de Férias.

Os próximos documentos operacionais dependem da configuração feita por DESENVOLVIMENTO e do upload explícito do DP. A incorporação por iframe continua fora do fluxo: o piloto retornou bloqueio de outra origem, e a experiência usa nova aba.
