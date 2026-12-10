# Operação do PDI

O backend AD mantém as migrations; este módulo usa o Prisma Client compartilhado.
Não há DDL na inicialização do módulo nem nova configuração obrigatória no `.env`.

## Acesso e navegação

- `/pdi`: meus processos, equipe atual e, para T&D, visão global. Inclui encerrados.
- A aba **Aprovações de abertura** mostra somente solicitações pendentes cujo gestor
  responde ao usuário autenticado na hierarquia atual do AD.
- `/pdi/questionarios`: cadastro e publicação de versões, exclusivo de `PDI_TD`.
- `/pdi/:id`: andamento e operações disponíveis na etapa atual.

O grupo `Sistema_Interno_Pizzatto_PDI_TD` concede `PDI_TD` no login pelo AD.
Depois de incluir um membro, sair e entrar novamente para renovar o token.
ADMIN/TI/DESENVOLVIMENTO não concedem visão global sem esse grupo.
O colaborador consulta apenas andamento/objetivo/prazo, sem registros internos,
avaliações, anexos ou pareceres. A titularidade de gestor vem do cadastro atual
de `UsuarioChat`, nunca de um campo enviado pela tela nem do snapshot da abertura.

## Preparação por T&D

Cadastrar os questionários reais de Feedback, DISC e Cultural; APL é exigida somente
para evolução para gestão. O editor suporta texto, número, booleano, escala inteira,
seleção única e múltipla, com obrigatoriedade e limites numéricos.
Publicar somente após revisar. A versão publicada é preservada; use “Criar nova versão”
para mudanças. Finais reutilizam a mesma versão da inicial para permitir comparação.
Não há cálculo de perfis DISC sem os critérios de T&D. A APL possui pontuação versionada
`APL_16_V1`: 16 questões obrigatórias de seleção única, numeradas de 1 a 16, quatro eixos
e alternativas A-D com os valores 1, 2, 3 e 4. O editor preserva número, eixo e valores
ao editar, reordenar ou copiar para uma nova versão. Rascunhos podem ser preparados em
partes; publicar exige todas as 16 questões válidas.

O servidor calcula pelos IDs das alternativas da versão publicada; não recebe pontos
ou interpretação prontos do cliente. Média por eixo = soma de 4 questões / 4; média geral
= soma das 16 / 16. Limites sem arredondamento prévio: 3,50 Forte; 2,75 Adequado;
2,00 Em desenvolvimento; abaixo de 2,00 Prioridade de desenvolvimento. Rótulos/faixas
ficam no modelo versionado; resultados ficam em `PdiAvaliacao.resultado` e são preservados
junto com as respostas concluídas. Versões legadas sem esse método não são reinterpretadas.

`GET /pdi/questionarios/apl/configuracao` fornece a matriz padrão ao editor de T&D.
`POST /pdi/:id/avaliacoes/:avaliacaoId/previa` calcula sem gravar respostas ou histórico,
com a mesma autorização do preenchimento pelo gestor. A tela mostra prévia, eixos e
detalhamento por questão. Uma prévia incompleta não recebe média/interpretação geral;
eixos individuais só são classificados após as quatro respostas.

## Etapas

1. Gestor atual abre a solicitação para membro ativo da equipe. Um PDI aberto por pessoa.
   A primeira etapa aguarda aprovação do superior atual do gestor. Somente esse superior
   pode aprovar/reprovar, com justificativa obrigatória. Aprovar libera a etapa 2;
   reprovar encerra como `REPROVADO`, preservando histórico e permitindo novo ciclo.
2. T&D valida finalidade/cargo e seleciona versões publicadas dos instrumentos, sem definir prazo.
3. Gestor registra avaliações iniciais, com rascunho e conclusão validada.
4. Gestor/T&D montam o formulário de ações com responsável e prazo. Somente o gestor atual
   preenche a Data Prevista de Finalização do PDI, referência de prazo para o processo e suas ações.
5. Gestor registra a apresentação e os compromissos conversados com o colaborador.
6. Gestor registra conversas/feedbacks e atualiza a situação das ações.
7. Gestor reaplica os instrumentos; PDI técnico do cargo atual termina nesta etapa.
8. Para evolução técnica/gestão, T&D emite parecer. Reprovação/replanejamento encerram
   o processo, mantendo o registro para consulta e um novo ciclo vinculado.
9. Após parecer aprovado, gestor registra decisão sobre promoção e conclui o processo.

Solicitar promoção utiliza o formulário próprio e registra o gestor como solicitante
no Zeev. O ciclo encerra depois de confirmado o protocolo. A alternativa de concluir
sem solicitar promoção continua disponível, desde que não exista envio em confirmação.
O gestor pode abrir um novo ciclo a partir de processo encerrado, com motivo. O anterior
não reabre e admite um sucessor. T&D pode cancelar com motivo.
Operações e mudanças de prazo/gestor geram histórico. Avaliações concluídas são preservadas.
Não há aceite eletrônico do colaborador. Não há disparo de e-mails neste módulo.

## Plano de ação e indicadores culturais

O formulário preserva ação, como/onde, resultado esperado, responsável e situação e acrescenta
ponto de melhoria, meta, prazo inicial, alavanca de desenvolvimento, pontos de atenção e recursos.
Competência e princípio/comportamento são seleções oficiais, fornecidas por
`GET /pdi/plano-acao/opcoes`: Aprendizado Contínuo, Comunicação Assertiva, Visão sistêmica e Foco
em resultado; Lealdade, Respeito, Simplicidade e Dedicação. Novas gravações usam o rótulo canônico.

`PATCH /pdi/:id/previsao-finalizacao` é exclusivo do gestor atual na etapa 4, inclusive quando
T&D possui acesso ao plano. Registra data, autoria e histórico. A previsão não pode ser anterior
à abertura nem aos prazos finais de ações não canceladas. Ações respeitam a previsão do gestor.
O antigo prazo de T&D permanece no banco apenas como legado: não é exigido, exibido ou usado
como limite. Não há preenchimento automático da previsão com esse valor antigo.
O endpoint antigo `PATCH /pdi/:id/prazo` foi removido; T&D não define nem altera a previsão.
A etapa 4 não avança sem previsão e sem ações com meta, ponto de melhoria, vínculos culturais,
responsável e prazos. Acompanhamento na etapa 6 altera apenas situação, preservando os vínculos.
Registros legados avançados e encerrados não são reclassificados nem reabertos.

T&D dispõe do botão **Relatório anual** na página principal. `GET /pdi/relatorios/anual?ano=2026`
usa o ano civil de Brasília. O resumo distingue abertos no ano e concluídos no ano; as distribuições
consideram somente PDIs com status CONCLUIDO e encerramento naquele ano, e ações não canceladas.
Cada categoria informa quantidade de ações e PDIs distintos. Um PDI pode figurar em mais de uma
categoria; a soma das categorias não é o total de PDIs da empresa. Categorias vazias aparecem com zero.
Valores antigos ausentes ou fora das opções oficiais entram em **Não informado / legado**, sem
alterar os dados originais. O Excel contém Resumo, Competências, Princípios e Ações (detalhe integral).
Leitura consistente, sem paginação e sem truncar: limites de 10.000 PDIs concluídos e 100.000 ações.

Migration proprietária no backend AD: `20261210000000_pdi_plano_acao_cultura`, com campos opcionais
para preservar o histórico. Não altera o prazo atual nem inventa categorias para ações existentes.

`POST /pdi/:id/aprovacao-abertura` registra a decisão do superior. Esse superior consulta
apenas dados da abertura; esse vínculo não concede acesso a avaliações/anexos ou ao
restante do processo após a decisão. O perfil T&D, isoladamente, não substitui o superior.
Sem superior ativo e inequívoco no cadastro sincronizado de `UsuarioChat`, a abertura
fica aguardando regularização ou indicação manual. Mudanças na hierarquia transferem a pendência ao novo
superior e removem o acesso anterior. Gestor e colaborador não podem autoaprovar.

Enquanto a aprovação estiver pendente, gestor atual e T&D podem usar **Indicar ou alterar
superior** para escolher uma conta ativa da Intranet. `GET /pdi/:id/superiores?pesquisa=...`
pesquisa nome/usuário (mínimo 2 caracteres, até 30 resultados); `PATCH /pdi/:id/superior`
recebe `superiorId` e `motivo`. Enviar `superiorId: null` remove a indicação e volta ao AD.
Essa indicação prevalece sobre o AD somente neste PDI; não muda o diretório. Não permite
selecionar o próprio colaborador ou gestor. Toda alteração é auditada, e uma decisão já
tomada não pode ter seu superior substituído. Trocar o gestor invalida e audita a indicação.
Migration canônica: `20261127020000_pdi_superior_manual`, no backend AD.

As migrations `20261127010000_pdi_papel_superior` e
`20261127010100_pdi_aprovacao_abertura` são mantidas pelo backend AD. A primeira adiciona
`SUPERIOR` ao enum; a segunda encaminha solicitações abertas ainda na etapa inicial de
T&D, sem avaliações criadas, para aprovação. Processos que já avançaram e encerrados
preservam seu andamento. Novas aberturas/replanejamentos sempre exigem aprovação.

## Anexos privados

PDF/PNG/JPEG/WebP até 10 MB, com conferência de assinatura do arquivo. Armazenados
em `.private/pdi` relativo ao diretório de execução, fora dos downloads públicos.
Somente gestor atual/T&D podem enviar em PDI aberto e baixar, inclusive de encerrados.
No deploy, persistir e incluir essa pasta nos backups junto com os metadados PostgreSQL.
Em múltiplas réplicas, usar armazenamento compartilhado; não deixar arquivos apenas na
camada efêmera do contêiner. Sem arquivo persistido, o endpoint retorna indisponível.

## Endpoints

Todos exigem autenticação; permissões são revalidadas nos serviços.

| Método       | Rota                                                 | Operação                             |
| ------------ | ---------------------------------------------------- | ------------------------------------ |
| GET          | `/pdi`, `/pdi/equipe`, `/pdi/:id`, `/pdi/:id/acesso` | Consultas autorizadas                |
| POST         | `/pdi`                                               | Abertura pelo gestor                 |
| POST         | `/pdi/:id/analisar`                                  | Análise de T&D                       |
| PATCH        | `/pdi/:id/previsao-finalizacao`                      | Previsão pelo gestor na etapa 4      |
| POST/PATCH   | `/pdi/:id/acoes[/:acaoId]`                           | Formulário/progresso das ações       |
| POST         | `/pdi/:id/acompanhamentos`                           | Conversa do gestor                   |
| POST         | `/pdi/:id/etapas/:numero/concluir`                   | Etapas 4, 5, 6, 8 e 9                |
| POST         | `/pdi/:id/avaliacoes/:avaliacaoId/respostas`         | Rascunho/conclusão pelo gestor       |
| POST         | `/pdi/:id/cancelar`                                  | Cancelamento por T&D                 |
| POST/GET     | `/pdi/:id/anexos[/:anexoId]`                         | Envio multipart/download autenticado |
| GET/POST/PUT | `/pdi/questionarios[/:id]`                           | Instrumentos por T&D                 |
| POST         | `/pdi/questionarios/:id/publicar`                    | Publicar versão revisada             |

## Avaliações realizadas e Feedback

`/pdi/avaliacoes-realizadas` é o histórico por colaborador, independente de um PDI.
Gestor atual e T&D podem aplicar versões publicadas e consultar as respostas.
A aplicação é concluída com data do servidor, responsável e resultado calculado
no backend. O registro é imutável, inclusive no banco. A prévia não grava dados.
Avaliações concluídas dentro do próprio PDI também entram nesse histórico.

Na etapa 3, o gestor pode selecionar uma aplicação já realizada do mesmo tipo e
colaborador. O PDI preserva versão, data, respostas e resultado originais; a escolha
é auditada. A avaliação final usa a mesma versão escolhida para a inicial. Depois
de concluir, não é permitido substituir a avaliação vinculada. A troca de gestor
retira o acesso do anterior e libera o histórico para o atual.

Feedback utiliza `MEDIA_FEEDBACK_V1`: soma das notas das perguntas de escala 1–5
dividida pela quantidade dessas perguntas respondidas. Perguntas abertas e notas
opcionais vazias não entram no denominador. Sem notas respondidas, a média é nula.
Não há faixas de classificação para Feedback; DISC e Cultural preservam perguntas
e respostas sem cálculo de perfil ou classificação. APL mantém sua matriz e faixas.
Os modelos de DISC/Cultural cadastrados por T&D continuam sendo usados, sem criar
instrumentos ou perguntas adicionais automaticamente.

Endpoints adicionais: `GET /pdi/avaliacoes-realizadas/{modelos,colaboradores}`,
`GET/POST /pdi/avaliacoes-realizadas`, `GET /pdi/avaliacoes-realizadas/:id`,
`POST /pdi/avaliacoes-realizadas/previa` e
`POST /pdi/:id/avaliacoes/:avaliacaoId/vincular-realizada`.

Para testar o histórico e o vínculo com serviços e constraints reais, após compilar:

```sh
node scripts/pdi-avaliacoes-realizadas-verify.js --development
```

A execução usa transação única com rollback e dados fictícios. As migrations das
aplicações e da cópia do histórico ficam exclusivamente no backend AD. A cópia de
avaliações anteriores preserva os resultados históricos, sem recalculá-los.

## Validação sem iniciar cron

```sh
node node_modules/jest/bin/jest.js --runInBand
node node_modules/typescript/bin/tsc -p tsconfig.build.json --outDir .temp/pdi-build --incremental false
node scripts/pdi-workflow-verify.js --development
node scripts/pdi-avaliacoes-realizadas-verify.js --development
node scripts/pdi-homologacao-http.js --development
```

O último comando é limitado ao `sistema_interno` local de desenvolvimento. Executa os
serviços reais em transação única com rollback obrigatório, sem iniciar a aplicação Nest,
consultar LDAP, enviar SMTP ou chamar Zeev. Inclui os três fluxos, permissões, versões
iniciais/finais, preservação de valores false/zero e transferência de gestor em encerrados.
Fixtures e instrumentos fictícios nunca permanecem no banco.

### Homologação por perfil e etapa

`pdi-homologacao-http.js` exercita os controllers, o `AuthGuard`, o decorator de
usuário, os serviços e o PostgreSQL reais, em um servidor limitado ao localhost.
A verificação de credenciais é substituída por JWTs fictícios com chave temporária;
não executa login nem consulta LDAP. Usa savepoints para validar requisições
recusadas sem interromper a transação de teste. Confere também, depois do rollback,
que nenhum usuário ou modelo fictício permaneceu no banco.

O cenário percorre as nove etapas de evolução para gestão, com avaliações iniciais
selecionadas do histórico, troca de gestor durante o acompanhamento, reaplicação das
mesmas versões, validação de T&D e decisão final. Inclui bloqueio de abertura
duplicada, restrições de cada perfil, superior manual, reprovação, cancelamento e
replanejamento separado. A promoção utiliza um Zeev fictício, com o solicitante
gestor e o protocolo confirmados. `pdi-workflow-verify.js` cobre também as modalidades técnicas.

Depois de compilar o frontend (`npm run build` no client), a matriz visual pode ser
reproduzida com:

```sh
node scripts/pdi-homologacao-ui.js
```

Esse teste utiliza Chrome headless e o frontend compilado, interceptando todas as
APIs com dados fictícios. Confere botões e campos de gestor, superior, T&D e
colaborador em desktop e celular, processos encerrados e a remoção dos dados e do
modal aberto após uma resposta de acesso revogado. Apenas nessa simulação, o
intervalo de conferência de acesso de 45 segundos é acelerado para 400 ms.
Capturas ficam em `.temp/`. Não grava dados reais.

## Promoção no Zeev

Fonte do banco/migration: `backend-active-directory-pizzatto`, schema `pdi`, tabela
`PdiPromocaoZeev`, uma proposta por PDI. O backend principal consome o snapshot Prisma.
A migration `20261203020000_pdi_promocao_zeev` preserva o histórico e impede substituir
os dados/solicitante de propostas enviadas ou sem confirmação e o protocolo confirmado.

Configuração exclusivamente no `.env` do backend principal:

```dotenv
TOKEN_ZEEV_PROMOTION=<credencial da integração; nunca colocar no frontend>
ZEEV_ID=419
```

O endereço é fixado em `https://pizzattolog.zeev.it`, com redirecionamentos HTTP
bloqueados para não encaminhar credenciais a outro host. Não há flag adicional para
ativar o envio nem cron de abertura de promoções. O envio ocorre pela confirmação
explícita do gestor na etapa 9. Recarregue o backend depois de modificar o `.env`.

O gestor é identificado pelo vínculo atual do colaborador e pelo `adObjectGuid`/SAM
autenticados. Seu e-mail vem de `UsuarioChat`, não do formulário. A API de pessoas do
Zeev é filtrada por esse e-mail; contas ambíguas, inativas ou bloqueadas são recusadas.
`GET /api/2/tokens/impersonate/{userid}` fornece a identidade temporária do gestor.
O processo precisa estar disponível em `GET /api/2/requests/flows` com esse token.
Se faltar cadastro ou permissão, a operação é bloqueada; não há fallback para abrir
o pedido em nome da conta de integração. Tokens não são retornados ao frontend,
persistidos no banco, incluídos no formulário ou registrados nos logs.

O formulário usa os campos/opções reais da etapa de início do Zeev, em cache por
cinco minutos. Somente os 21 campos mapeados são aceitos. Nome do colaborador e tipo
“Promoção” são determinados no servidor. Valores de caixas de seleção são validados
contra as opções do Zeev. Acessos/equipamentos exigem descrição quando “Sim”.
Salário aceita decimal positivo sem milhar, como `3500,00`; é enviado como texto
decimal brasileiro. Campos novos obrigatórios ou mudanças no evento/botão de início
bloqueiam a integração até revisão do mapeamento. Os dados existentes do PDI são
pré-preenchidos quando correspondem exatamente às opções, sem inferir classificações.

Salvar rascunho não inicia solicitação. Antes do POST externo, a proposta é reservada
como `ENVIANDO`, com tentativa e versão, dentro do lock do PDI. A chamada de rede
ocorre fora da transação. Apenas a confirmação de um ID válido registra `ENVIADO`
e conclui a etapa 9, com decisão `SOLICITAR` e auditoria do gestor que confirmou.
Pedir `SOLICITAR` pelo endpoint genérico de conclusão é recusado, evitando bypass.

Uma rejeição conhecida fica em `FALHA`, permitindo revisão. Timeout, erro HTTP 5xx
ou resposta de criação sem ID ficam em `INCERTO`; não existe repetição automática.
`ENVIANDO` também permanece bloqueado depois de queda do processo. Enquanto o envio
estiver pendente, não é permitido substituir a proposta, cancelar o PDI ou encerrá-lo
como “não solicitar”. Um protocolo existente pode ser conferido por gestor/T&D: o
backend valida processo, ID do solicitante e a referência `[PDI: ...]` da justificativa
antes de confirmar o vínculo. A consulta não faz outro POST de abertura. A aplicação
não presume que a ausência de resposta significa que nenhuma solicitação foi criada.

Gestor atual e T&D consultam a proposta e o andamento; apenas o gestor prepara/envia.
A consulta geral do PDI inclui somente o resumo/protocolo, sem dados salariais.
O colaborador continua recebendo apenas a linha de andamento. O status do Zeev é
consultado explicitamente, preservando o resultado textual do fluxo; protocolo criado
não significa promoção aprovada/efetivada.

Rotas: `GET /pdi/:id/promocao`, `GET /pdi/:id/promocao/formulario`,
`PUT /pdi/:id/promocao`, `POST /pdi/:id/promocao/enviar`,
`POST /pdi/:id/promocao/consultar` (com `instanciaId` para reconciliar um envio pendente).

Testes sem criar solicitações reais:

```sh
node scripts/pdi-zeev-verify.js --development
node scripts/pdi-homologacao-ui.js --promocao
```

O primeiro usa PostgreSQL real com rollback obrigatório e um provedor Zeev fictício;
o segundo intercepta todas as APIs do navegador. A permissão real de personificação
e de iniciar o processo no Zeev deve existir para cada gestor.

Na conferência de 03/12/2026, o ID 268 foi substituído pelo 419 por orientação do
responsável. O processo 419, “Solicitação de Promoção e/ou Reajuste salarial”, versão 2,
retornou ativo, porém com deploy=false, e não estava disponível para o gestor piloto.
A configuração local já aponta para 419; é necessário recarregar o backend.

O modelo 419 também alterou o formulário e os caminhos de abertura: “Aprovação da
Gerência” e “Aprovação da Coordenação”. O mapeamento atual foi preparado para o
modelo anterior e bloqueia esse novo formato. O responsável informou que o caminho
depende do gestor ou colaborador; falta definir o critério exato dessa seleção.
A adaptação também exige revisar os novos campos (área, gerente responsável e
cargos por categoria). Não basta trocar o ID para habilitar o envio. Nenhuma
solicitação real foi criada nessas verificações.
