# Administração dos períodos aquisitivos

Painel: `/departamento-pessoal/periodos-aquisitivos`, no menu Departamento Pessoal.
Os endpoints de leitura e edição exigem token válido e o perfil
`DEPARTAMENTO_PESSOAL` ou `DESENVOLVIMENTO`. A consulta da equipe do gestor permanece
separada e mantém seu escopo anterior.

- `POST /ferias/periodos/administracao/listar`: paginação de 1 a 100 registros,
  pesquisa por nome/usuário/e-mail, filtro de filial/empresa e status. Por padrão,
  `ABERTOS` exclui `CONCLUIDO`, `PERDIDO_AFASTAMENTO` e `SUBSTITUIDO`; inclui períodos em aquisição, afastados e colaboradores
  inativos que ainda possuem cadastro de período. `TODOS` inclui o histórico concluído.
- `PATCH /ferias/periodos/administracao/:id`: datas aquisitivas/concessiva, dias de
  direito/utilizados/vendidos, status administrativo, `updatedAt` da consulta e `motivoAlteracao` obrigatório.
  Colaborador e vigência não são transferidos por essa edição.

O status pode ser alterado explicitamente, incluindo `AFASTADO`. Quando não informado,
é recalculado a partir dos dados, preservando `AFASTADO`. A consolidação automática
dos demais status continua considerando datas e solicitações. Períodos perdidos ou
substituídos ficam preservados como histórico, sem reabertura por edição.
Solicitações que não estejam canceladas ou reprovadas protegem os saldos e o status;
suas parcelas também precisam caber nas datas corrigidas. A edição não altera nem
cancela solicitações existentes. Períodos sobrepostos do mesmo colaborador são recusados.

Cada alteração usa transação serializável, trava da linha e conferência de versão.
Conflitos exigem recarregar os dados. O log de auditoria registra período, colaborador,
responsável, justificativa e valores anteriores/novos na mesma transação.

O gerador automático respeita o fim aquisitivo salvo pelo DP ao liberar um período
em aquisição e não substitui as datas já cadastradas pela data calculada da admissão.
O painel consulta os períodos existentes; não cria períodos nem executa sincronização
ou geração ao abrir.

## Antecedência para solicitação

Solicitar férias exige no mínimo **45 dias corridos** de antecedência para o
início de cada parcela. Exatamente 45 dias atende à regra de antecedência;
permanecem as demais validações de início, feriados e período aquisitivo.
A mesma regra se aplica à edição da solicitação e à alteração de data de parcela.
Solicitações já cadastradas não têm suas datas alteradas automaticamente.

## Solicitação pelo gestor para a própria equipe

O botão `Solicitar férias da equipe` está na tela de férias e em
`Departamento Pessoal > Aprovações de férias`. A busca usa
`POST /ferias/solicitacao/equipe/periodos` e a criação usa
`POST /ferias/solicitacao/equipe/create`. A API não exige perfil DP: o vínculo
`gestorUsuario` do colaborador deve corresponder ao usuário autenticado.
A pesquisa retorna períodos disponíveis ou em aquisição da equipe direta ativa e sem
afastamento, com saldo integral de 30 dias; exige 2 caracteres e limita a busca
a 30 resultados. A criação recusa colaboradores de outra equipe e revalida o
vínculo dentro da transação, após travar o colaborador.

O gestor escolhe uma modalidade permitida pelo cargo do colaborador. A venda
de 10 dias continua restrita aos motoristas nesse fluxo; a exceção para outros
cargos permanece exclusiva do cadastro manual do DP. Mantêm-se as validações
de 45 dias corridos, feriados, datas e período disponível. O histórico registra
o gestor como autor e identifica o colaborador. A solicitação inicia pendente;
o próprio gestor solicitante pode aprovar depois, conforme regra definida.
Não há aprovação automática e nenhuma nova migration é necessária para esse fluxo.

O gestor pode programar um período ainda `EM_AQUISICAO`. O início de cada parcela
deve ser posterior ao último dia aquisitivo e respeitar pelo menos 45 dias corridos
desde a solicitação. O calendário considera a maior dessas duas datas mínimas.
A reserva fica `PROGRAMADO`, inclusive enquanto aguarda aprovação, e não é
liberada pelo Cron. Ao cancelar antes de concluir a aquisição, o período volta
para `EM_AQUISICAO`; após concluído, volta para disponível ou vencido, conforme
as datas. Status de afastamento e perda permanecem protegidos. A criação comum
do colaborador e o cadastro manual do DP continuam exigindo `DISPONIVEL`.

## Cadastro manual de 20 dias + 10 vendidos pelo DP

O botão `Cadastro manual DP · 20 + 10 vendidos` é exclusivo do perfil
`DEPARTAMENTO_PESSOAL`. A busca `POST /ferias/solicitacao/manual-dp/periodos`
exige pelo menos 2 caracteres e retorna até 30 períodos disponíveis de
colaboradores ativos e sem afastamento. A criação ocorre em
`POST /ferias/solicitacao/manual-dp/create`, somente com a modalidade
`DIAS_20_10_VENDIDOS`. Nesse fluxo, o DP pode cadastrar colaboradores de outros
cargos. O cadastro comum continua restringindo a venda aos motoristas.

As validações de 45 dias corridos, feriados da filial, datas, saldo integral de 30 dias
(sem dias utilizados ou vendidos),
período disponível, duplicidade e afastamento também se aplicam ao cadastro manual.
O colaborador vem do período selecionado; o gestor e o superior do gestor são
resolvidos pelo `gestorUsuario` do cadastro interno sincronizado com AD. Ambos
devem estar ativos e ser distintos entre si e do colaborador. Esses responsáveis
ficam registrados na solicitação, sem aceitar aprovadores enviados pelo navegador.

O gestor aprova primeiro, mantendo parcela e solicitação em
`APROVADO_PARCIALMENTE`. Somente depois o superior do gestor pode aprovar,
mudando ambas para `APROVADO` e liberando a disponibilização de documentos.
O perfil DP, por si só, não permite aprovar. As duas decisões são auditadas com
identidade, data, etapa e IP; o gerente recebe a pendência em `Para aprovar`
somente após a primeira decisão. A fila do gestor deixa de mostrar a pendência
após sua aprovação. O DP acompanha os cadastros na aba `Todas`.
Os responsáveis acessam `Departamento Pessoal > Aprovações de férias`
(`/ferias/aprovacoes`). O menu atualmente restringe a tela aos perfis
`DEPARTAMENTO_PESSOAL` e `DESENVOLVIMENTO`; essa configuração de acesso foi preservada. Essa rota
mantém o bloqueio para o perfil de terceiros e o backend restringe os registros
ao aprovador e à etapa correspondente; não concede acesso administrativo.

Alterar a solicitação inteira pelo fluxo de RH mantém a modalidade manual e
recria as parcelas sem aprovações anteriores. A edição individual de data só é
permitida antes da primeira aprovação. Os cadastros antigos mantêm seu fluxo.

Aplicar antes de publicar o backend: migration
`20261208010000_ferias_manual_dp_dupla_aprovacao`, mantida exclusivamente em
`backend-active-directory-pizzatto/prisma/migrations`. Os schemas do consumidor
foram sincronizados e o Prisma Client deve ser regenerado no deploy. Esta
alteração de código não aplica migrations automaticamente.

## Troca de modalidade após parcelas retiradas

Exclusivo de `DEPARTAMENTO_PESSOAL`, pelo botão `Alterar modalidade · DP`.
Exige justificativa e pelo menos uma parcela `FERIAS_RETIRADAS`; bloqueia
solicitações encerradas/canceladas/reprovadas, afastamentos e parcelas atualmente
`EM_FERIAS`. Os IDs, datas, aprovações e documentos das parcelas retiradas são
preservados. Somente modalidades cujo prefixo de dias coincide com as retiradas
e cujo restante cabe no saldo são oferecidas. Exemplo: 20 retirados permitem
trocar `20 + 10` por `20 + 5 + 5` ou `20 + 10 vendidos`.

`POST /ferias/solicitacao/replanejamento/previa` retorna as opções e uma versão
dos registros. `POST /ferias/solicitacao/replanejamento/alterar` exige essa versão,
nova modalidade, justificativa e datas somente das parcelas novas. Mantém a
antecedência de 45 dias, a conclusão do aquisitivo, os feriados e o limite
concessivo. A transação serializável trava o colaborador e a solicitação e
recusa prévias desatualizadas. Parcelas futuras antigas são marcadas `CANCELADO`,
sem apagar documentos; novas parcelas recebem novos IDs e ordens e ficam
`AGUARDANDO_APROVACAO`. Todo o antes/depois é auditado.

Somente o gestor da solicitação aprova os novos itens replanejados, inclusive
quando a origem exigia duas aprovações; as decisões anteriores das parcelas
retiradas não são alteradas. Para conversão em venda, não são criadas parcelas
de férias de zero dias: o pedido recebe `abonoPendente` e aparece em `Para aprovar`
com `Aprovar abono`. `POST /ferias/solicitacao/replanejamento/aprovar-abono`
efetiva a venda uma única vez e conclui o pedido/período se todos os dias de
férias já tiverem sido retirados. Sem a aprovação do gestor, o Cron não conclui
o pedido nem contabiliza a venda. Vendas já aprovadas não podem ser desfeitas.

A consolidação desconsidera parcelas canceladas e atualiza os dias utilizados
com base nas parcelas retiradas, sem reduzir saldos previamente registrados ou
contabilizar o mesmo uso repetidamente. O fluxo antigo de edição integral
recusa parcelas retiradas e protege a exclusão contra retiradas concorrentes.
A migration `20261208020000_ferias_replanejamento_modalidade` fica no backend AD;
o schema consumidor deve ser sincronizado e os Clients regenerados no deploy.

## Relatório da equipe

A listagem e o Excel aceitam `pesquisa` (nome), `empresa` (filial),
`departamento`, `status` e `anoVigencia`, combinados por AND. Campos vazios
não restringem a busca. Status e vigência inválidos são recusados. O gestor
continua sendo identificado exclusivamente pela sessão autenticada.
`GET /ferias/equipe/filtros` fornece filiais, departamentos e vigências de todos
os períodos da equipe ativa, sem depender da página ou filtros aplicados.
Na tela, os filtros são aplicados pelo botão ou Enter na pesquisa; limpar
restaura a busca e a primeira página. O Excel registra os filtros aplicados.

Na tela de períodos aquisitivos da equipe, `Exportar Excel` consulta
`POST /ferias/equipe/relatorio`. O relatório usa a mesma pesquisa aplicada e o mesmo
vínculo de gestor autenticado da listagem, incluindo todos os registros da busca,
sem limitar à página atual. Não permite escolher outro gestor nem amplia o escopo
para perfis administrativos. Retorna apenas colaboradores ativos da equipe.

A exportação tem limite de 10.000 períodos: acima disso, exige refinar a pesquisa,
sem gerar arquivo parcial. As leituras usam transação `RepeatableRead`. O Excel
contém identificação do gestor, data de emissão em São Paulo, pesquisa aplicada,
colaborador, usuário, filial, cargo, admissão, vigência, datas e dias de férias.
Saldos perdidos/substituídos são indisponíveis, preservando os valores históricos.
O saldo cadastrado é calculado em fórmula própria por linha; não representa uma
autorização para agendar férias. O arquivo possui filtros, cabeçalhos e identificação
congelados, datas e quantidades nativas do Excel. Nenhum dado do banco é alterado.

## Afastamentos e retorno

`POST /ferias/periodos/administracao/:id/afastamentos` registra um intervalo manual
com `dataInicio`, `dataRetorno` opcional, `updatedAt` do período e justificativa.
Para encerrar um intervalo aberto, informe `afastamentoId` e `dataRetorno`.
A data de retorno é o primeiro dia trabalhado e não integra a contagem.
Os intervalos são registrados cronologicamente, sem sobreposição ou datas futuras.

Regra operacional solicitada pelo DP: qualquer afastamento, mais de **180 dias
corridos** somados dentro do aquisitivo. Exatamente 180 dias não gera perda.
O cálculo recorta os intervalos nas datas de cada período; dias fora dele não contam.
Enquanto não há retorno, mantém `AFASTADO`, sem reiniciar a aquisição antecipadamente.
No retorno confirmado, caso ultrapasse 180 dias, preserva o período original como
`PERDIDO_AFASTAMENTO`, com a quantidade de dias e o vínculo ao novo período.
Futuros períodos vazios são preservados como `SUBSTITUIDO`, e a nova aquisição
começa na data do retorno. Períodos adquiridos antes do afastamento são preservados.
Saldos utilizados, períodos concluídos ou solicitações válidas atingidos pelo
reinício bloqueiam a operação inteira para conferência prévia do DP.

O histórico, a nova data-base do colaborador, a reprogramação e a auditoria são
persistidos em uma única transação serializável. Registrar férias e afastamentos
usa a mesma trava por colaborador. Não permite nova solicitação enquanto houver
intervalo aberto ou status `AFASTADO` em um período do colaborador.
O bloqueio também cobre aprovação, reprogramação da solicitação e alteração de
data de parcela. A regra é conferida novamente dentro das transações, usando a
mesma trava do registro de afastamentos. Cancelar férias continua permitido.

A migration `20261208000000_periodo_aquisitivo_afastado` fica exclusivamente no
backend AD. É necessário aplicá-la no destino antes de iniciar os backends atualizados.
Ela cria o histórico de afastamentos, os status e vínculos de reinício; troca a chave
única por colaborador/ano pela chave colaborador/início, pois um ano pode conter
um período perdido e outro reiniciado. Não exclui registros existentes.

A origem no KMM ainda não foi identificada. Não há consulta, importação nem
sincronização automática de afastamentos do KMM nesta entrega; o registro é manual.

Validação sem envio de e-mails ou alteração do banco:

```sh
node node_modules/jest/bin/jest.js --runInBand ferias
node node_modules/typescript/bin/tsc --noEmit --incremental false
```
