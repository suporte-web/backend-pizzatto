/* eslint-disable no-console */
// Integração dos serviços sem iniciar Nest, cron, AD, SMTP ou Zeev.
// Toda a execução usa uma única transação, obrigatoriamente revertida.
require('dotenv').config({ quiet: true });
require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const compiled = path.resolve(__dirname, '../.temp/pdi-build/src');
const { PrismaService } = require(`${compiled}/prisma/prisma.service`);
const { PdiTransacaoService } = require(
  `${compiled}/pdi/pdi-transacao.service`,
);
const { PdiOperacoesService } = require(
  `${compiled}/pdi/pdi-operacoes.service`,
);
const { PdiQuestionariosService } = require(
  `${compiled}/pdi/pdi-questionarios.service`,
);
const { PdiAvaliacoesService } = require(
  `${compiled}/pdi/pdi-avaliacoes.service`,
);
const { PdiConsultaService } = require(`${compiled}/pdi/pdi-consulta.service`);

async function verify() {
  if (!process.argv.includes('--development'))
    throw new Error(
      'Use --development no banco de desenvolvimento confirmado.',
    );
  const url = new URL(process.env.DATABASE_URL);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/sistema_interno'
  )
    throw new Error('Teste limitado ao sistema_interno local.');
  const prisma = new PrismaService();
  const rollback = new Error('ROLLBACK_PDI_WORKFLOW');
  let checks = 0;
  const check = (value, message) => {
    assert.ok(value, message);
    checks++;
  };
  const denied = async (operation, status) => {
    await assert.rejects(
      async () => operation(),
      (error) => error.getStatus?.() === status,
    );
    checks++;
  };
  const gestor = {
    sam: `pdi.test.${randomUUID()}`,
    adObjectGuid: randomUUID(),
    roles: [],
  };
  const novoGestor = {
    sam: `pdi.test.${randomUUID()}`,
    adObjectGuid: randomUUID(),
    roles: [],
  };
  const td = {
    // T&D não é superior e não deve aprovar a própria etapa inicial.
    sam: `pdi.td.${randomUUID()}`,
    adObjectGuid: randomUUID(),
    roles: ['PDI_TD'],
  };
  const colaborador = {
    sam: `pdi.colab.${randomUUID()}`,
    adObjectGuid: randomUUID(),
    roles: [],
  };
  const superior = {
    sam: `pdi.superior.${randomUUID()}`,
    adObjectGuid: randomUUID(),
    roles: [],
  };
  const outroSuperior = {
    sam: `pdi.superior.${randomUUID()}`,
    adObjectGuid: randomUUID(),
    roles: [],
  };
  const future = new Date(Date.now() + 86400000 * 90)
    .toISOString()
    .slice(0, 10);
  const past = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  try {
    await prisma.$transaction(
      async (tx) => {
        // Os serviços mantêm suas consultas e locks reais; apenas a abertura de
        // transações aninhadas é redirecionada à transação externa de rollback.
        const db = new Proxy(tx, {
          get(target, prop) {
            if (prop === '$transaction')
              return (operation) =>
                typeof operation === 'function'
                  ? operation(tx)
                  : Promise.all(operation);
            const value = target[prop];
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        const transaction = new PdiTransacaoService(db);
        const op = new PdiOperacoesService(db, transaction);
        const questionarios = new PdiQuestionariosService(db);
        const avaliacoes = new PdiAvaliacoesService(transaction);
        const consulta = new PdiConsultaService(db);
        await tx.usuarioChat.create({
          data: {
            usuario: superior.sam,
            adObjectGuid: superior.adObjectGuid,
            nome: 'Superior de teste',
          },
        });
        await tx.usuarioChat.create({
          data: {
            usuario: outroSuperior.sam,
            adObjectGuid: outroSuperior.adObjectGuid,
            nome: 'Outro superior de teste',
          },
        });
        const managerRecord = await tx.usuarioChat.create({
          data: {
            usuario: gestor.sam,
            adObjectGuid: gestor.adObjectGuid,
            nome: 'Gestor de teste',
            gestorUsuario: superior.sam,
          },
        });
        await tx.usuarioChat.create({
          data: {
            usuario: novoGestor.sam,
            adObjectGuid: novoGestor.adObjectGuid,
            nome: 'Novo gestor de teste',
            gestorUsuario: superior.sam,
          },
        });
        const employee = await tx.usuarioChat.create({
          data: {
            adObjectGuid: colaborador.adObjectGuid,
            usuario: colaborador.sam,
            nome: 'PDI teste temporário',
            cargo: 'Analista',
            gestorUsuario: gestor.sam,
            gestorNome: 'Gestor teste',
          },
        });
        check(
          (await op.equipe({}, gestor)).data.some((e) => e.id === employee.id),
          'Equipe atual',
        );
        const templates = {};
        for (const tipo of ['FEEDBACK', 'DISC', 'CULTURAL', 'APL']) {
          const draft = await questionarios.salvar(
            undefined,
            {
              tipo,
              titulo: 'Somente teste com rollback',
              pontuacaoApl: tipo === 'APL',
              perguntas:
                tipo === 'APL'
                  ? require('../src/pdi/questionarios-base/apl.json')
                      .questionario.perguntas
                  : [
                      {
                        enunciado: 'Texto de teste',
                        tipo: 'TEXTO',
                        obrigatoria: true,
                      },
                      {
                        enunciado: 'Booleano de teste',
                        tipo: 'BOOLEANO',
                        obrigatoria: true,
                      },
                      {
                        enunciado: 'Escala de teste',
                        tipo: 'ESCALA',
                        configuracao: { min: 0, max: 5 },
                      },
                      {
                        enunciado: 'Seleção de teste',
                        tipo: 'SELECAO_UNICA',
                        alternativas: ['A', 'B'],
                      },
                    ],
            },
            td,
          );
          await questionarios.publicar(draft.id, td);
          templates[tipo] = draft.id;
        }
        await denied(() => questionarios.listar(gestor), 403);
        const opening = {
          colaboradorId: employee.id,
          modalidade: 'TECNICO_CARGO_ATUAL',
          objetivo: 'Objetivo de teste',
          justificativa: 'Justificativa de teste',
        };
        await denied(() => op.abrir(opening, colaborador), 403);
        const first = await op.abrir(opening, gestor);
        await denied(
          () =>
            op.prazo(first.id, { prazoFinal: future, motivo: 'Teste' }, gestor),
          403,
        );
        await denied(
          () => op.cancelar(first.id, { motivo: 'Teste' }, colaborador),
          403,
        );
        const own = await consulta.detalhar(first.id, colaborador);
        check(
          !own.avaliacoes &&
            !own.historicos &&
            !own.justificativa &&
            !own.permissoes.gestor,
          'Colaborador recebe apenas andamento',
        );
        await denied(
          () => consulta.listar({ visualizacao: 'TODOS' }, gestor),
          403,
        );
        const prepare = async (id, modalidade, manager) => {
          await denied(
            () =>
              op.analisar(
                id,
                {
                  modalidade,
                  prazoFinal: future,
                  questionarios: Object.values(templates),
                },
                td,
              ),
            409,
          );
          await denied(
            () =>
              op.aprovarAbertura(
                id,
                { decisao: 'APROVADO', justificativa: 'Teste' },
                manager,
              ),
            403,
          );
          await denied(
            () =>
              op.aprovarAbertura(
                id,
                { decisao: 'APROVADO', justificativa: 'Teste' },
                td,
              ),
            403,
          );
          const queue = await consulta.listar(
            { visualizacao: 'APROVACOES' },
            superior,
          );
          check(
            queue.data.some((p) => p.id === id),
            'Superior visualiza suas aprovações',
          );
          const review = await consulta.detalhar(id, superior);
          check(
            review.permissoes.aprovador &&
              !review.avaliacoes &&
              !review.historicos,
            'Superior recebe somente dados da abertura',
          );
          await op.aprovarAbertura(
            id,
            { decisao: 'APROVADO', justificativa: 'Abertura autorizada' },
            superior,
          );
          await denied(
            () =>
              op.aprovarAbertura(
                id,
                { decisao: 'APROVADO', justificativa: 'Repetida' },
                superior,
              ),
            409,
          );
          await denied(() => consulta.detalhar(id, superior), 404);
          const questionarioIds = Object.entries(templates)
            .filter(
              ([tipo]) => tipo !== 'APL' || modalidade === 'EVOLUCAO_GESTAO',
            )
            .map(([, id]) => id);
          await op.analisar(
            id,
            {
              modalidade,
              cargoPretendido:
                modalidade === 'TECNICO_CARGO_ATUAL'
                  ? null
                  : 'Cargo pretendido',
              prazoFinal: future,
              questionarios: questionarioIds,
            },
            td,
          );
          const initial = await tx.pdiAvaliacao.findMany({
            where: { pdiId: id, momento: 'INICIAL' },
          });
          await denied(
            () =>
              avaliacoes.responder(
                id,
                initial[0].id,
                { concluir: true, respostas: [] },
                td,
              ),
            403,
          );
          await denied(
            () =>
              avaliacoes.responder(
                id,
                initial[0].id,
                { concluir: true, respostas: [] },
                manager,
              ),
            400,
          );
          await answer(id, 'INICIAL', manager);
          await denied(() => op.concluirEtapa(id, 4, {}, manager), 400);
          const action = await op.acao(
            id,
            undefined,
            {
              titulo: 'Ação temporária',
              responsavelNome: 'Gestor teste',
              prazo: future,
            },
            manager,
          );
          await op.concluirEtapa(id, 4, {}, td);
          await op.concluirEtapa(
            id,
            5,
            {
              dataApresentacao: past,
              participantes: 'Gestor e colaborador',
              compromissos: 'Executar o plano',
            },
            manager,
          );
          await denied(
            () =>
              op.concluirEtapa(
                id,
                6,
                { consideracoesFinais: 'Teste' },
                manager,
              ),
            400,
          );
          await op.acompanhamento(
            id,
            {
              acaoId: action.id,
              dataConversa: past,
              feedback: 'Conversa temporária',
            },
            manager,
          );
          await op.acao(
            id,
            action.id,
            { status: 'CONCLUIDA', titulo: 'Não deve alterar' },
            manager,
          );
          check(
            (await tx.pdiAcao.findUnique({ where: { id: action.id } }))
              .titulo === 'Ação temporária',
            'Acompanhamento altera somente progresso',
          );
          await op.concluirEtapa(
            id,
            6,
            { consideracoesFinais: 'Acompanhamento concluído' },
            manager,
          );
          await answer(id, 'FINAL', manager);
        };
        const answer = async (id, momento, manager) => {
          const list = await tx.pdiAvaliacao.findMany({
            where: { pdiId: id, momento },
            include: {
              questionario: {
                include: { perguntas: { include: { alternativas: true } } },
              },
            },
          });
          for (const evaluation of list) {
            const respostas = evaluation.questionario.perguntas.map((p) => ({
              perguntaId: p.id,
              valor:
                evaluation.tipo === 'APL'
                  ? p.alternativas.find(
                      (a) =>
                        a.valor.codigo ===
                        [
                          'A',
                          'B',
                          'C',
                          'D',
                          'A',
                          'B',
                          'C',
                          'D',
                          'D',
                          'A',
                          'C',
                          'D',
                          'A',
                          'B',
                          'C',
                          'D',
                        ][p.configuracao.numero - 1],
                    ).id
                  : p.tipo === 'TEXTO'
                    ? 'Resposta teste'
                    : p.tipo === 'BOOLEANO'
                      ? false
                      : p.tipo === 'ESCALA'
                        ? 0
                        : p.alternativas[0].id,
            }));
            if (evaluation.tipo === 'APL') {
              const antes = await tx.pdiResposta.count({
                where: { avaliacaoId: evaluation.id },
              });
              const historicos = await tx.pdiHistorico.count({
                where: { pdiId: id },
              });
              const previa = await avaliacoes.responder(
                id,
                evaluation.id,
                { concluir: false, respostas },
                manager,
                true,
              );
              check(
                previa.resultado.pontos === 36 &&
                  previa.resultado.media === 2.25,
                'Prévia APL confere com matriz',
              );
              check(
                (await tx.pdiResposta.count({
                  where: { avaliacaoId: evaluation.id },
                })) === antes &&
                  (await tx.pdiHistorico.count({ where: { pdiId: id } })) ===
                    historicos,
                'Prévia não altera respostas nem histórico',
              );
              await denied(
                () =>
                  avaliacoes.responder(
                    id,
                    evaluation.id,
                    { concluir: false, respostas },
                    td,
                    true,
                  ),
                403,
              );
            }
            await avaliacoes.responder(
              id,
              evaluation.id,
              { concluir: false, respostas, resultado: { pontos: 999 } },
              manager,
            );
            await avaliacoes.responder(
              id,
              evaluation.id,
              { concluir: true, respostas },
              manager,
            );
            if (evaluation.tipo === 'APL') {
              const saved = await tx.pdiAvaliacao.findUnique({
                where: { id: evaluation.id },
              });
              check(
                saved.resultado.pontos === 36 &&
                  saved.resultado.interpretacao === 'Em desenvolvimento' &&
                  saved.resultado.questoes.length === 16,
                'Resultado APL persistido pelo servidor, sem aceitar pontos do cliente',
              );
              await denied(
                () =>
                  avaliacoes.responder(
                    id,
                    evaluation.id,
                    { concluir: true, respostas: [] },
                    manager,
                  ),
                409,
              );
            }
          }
          const plan = await tx.pdiPlano.findUnique({ where: { id } });
          check(
            list.length === (plan.modalidade === 'EVOLUCAO_GESTAO' ? 4 : 3),
            'Instrumentos respondidos',
          );
          if (momento === 'FINAL') {
            const initial = await tx.pdiAvaliacao.findMany({
              where: { pdiId: id, momento: 'INICIAL' },
            });
            check(
              list.every((a) =>
                initial.some(
                  (i) =>
                    a.avaliacaoInicialId === i.id &&
                    a.questionarioId === i.questionarioId,
                ),
              ),
              'Finais preservam a versão inicial',
            );
          }
        };
        await prepare(first.id, 'TECNICO_CARGO_ATUAL', gestor);
        check(
          (await tx.pdiPlano.findUnique({ where: { id: first.id } })).status ===
            'CONCLUIDO',
          'Ciclo técnico encerrado',
        );
        await denied(
          () => op.prazo(first.id, { prazoFinal: future, motivo: 'Teste' }, td),
          409,
        );
        const second = await op.abrir(
          {
            ...opening,
            anteriorId: first.id,
            motivoReplanejamento: 'Evoluir gestão',
            modalidade: 'EVOLUCAO_GESTAO',
            cargoPretendido: 'Liderança',
          },
          gestor,
        );
        await prepare(second.id, 'EVOLUCAO_GESTAO', gestor);
        await denied(
          () =>
            op.concluirEtapa(
              second.id,
              8,
              { decisao: 'REPLANEJAR', justificativa: 'Novo ciclo' },
              gestor,
            ),
          403,
        );
        await op.concluirEtapa(
          second.id,
          8,
          { decisao: 'REPLANEJAR', justificativa: 'Novo ciclo' },
          td,
        );
        check(
          (await tx.pdiPlano.findUnique({ where: { id: second.id } }))
            .status === 'REPROVADO',
          'Replanejamento encerra o processo anterior',
        );
        await tx.usuarioChat.update({
          where: { id: employee.id },
          data: { gestorUsuario: novoGestor.sam, gestorNome: 'Novo gestor' },
        });
        await denied(() => consulta.detalhar(first.id, gestor), 404);
        await denied(() => consulta.detalhar(second.id, gestor), 404);
        check(
          (await consulta.detalhar(first.id, novoGestor)).permissoes.gestor,
          'Novo gestor acessa também encerrados',
        );
        check(
          await tx.pdiHistorico.count({
            where: { pdiId: first.id, tipo: 'GESTOR_ALTERADO' },
          }),
          'Transferência auditada no encerrado',
        );
        const third = await op.abrir(
          {
            ...opening,
            anteriorId: second.id,
            motivoReplanejamento: 'Novo ciclo',
            modalidade: 'EVOLUCAO_TECNICA',
            cargoPretendido: 'Analista pleno',
          },
          novoGestor,
        );
        await denied(
          () => op.cancelar(third.id, { motivo: 'Teste' }, gestor),
          403,
        );
        await prepare(third.id, 'EVOLUCAO_TECNICA', novoGestor);
        await op.concluirEtapa(
          third.id,
          8,
          { decisao: 'APROVADO', justificativa: 'Competências desenvolvidas' },
          td,
        );
        await op.concluirEtapa(
          third.id,
          9,
          {
            decisaoPromocao: 'NAO_SOLICITAR',
            justificativa: 'Concluir sem solicitar promoção neste momento',
          },
          novoGestor,
        );
        const closed = await tx.pdiPlano.findUnique({
          where: { id: third.id },
        });
        check(
          closed.status === 'CONCLUIDO' &&
            closed.decisaoPromocao === 'NAO_SOLICITAR',
          'Decisão registrada e evolução encerrada',
        );
        const fourth = await op.abrir({ ...opening }, novoGestor);
        await op.cancelar(fourth.id, { motivo: 'Cancelamento de teste' }, td);
        check(
          (await tx.pdiPlano.findUnique({ where: { id: fourth.id } }))
            .status === 'CANCELADO',
          'Cancelamento exclusivo de T&D',
        );
        const fifth = await op.abrir(opening, novoGestor);
        await tx.usuarioChat.update({
          where: { id: managerRecord.id },
          data: { gestorUsuario: outroSuperior.sam },
        });
        await tx.usuarioChat.update({
          where: { id: employee.id },
          data: { gestorUsuario: gestor.sam },
        });
        await denied(
          () =>
            op.aprovarAbertura(
              fifth.id,
              { decisao: 'APROVADO', justificativa: 'Antigo superior' },
              superior,
            ),
          403,
        );
        await denied(() => consulta.detalhar(fifth.id, superior), 404);
        check(
          (await consulta.acesso(fifth.id, outroSuperior)).permissoes.aprovador,
          'Novo superior pode decidir',
        );
        await denied(
          () =>
            op.aprovarAbertura(
              fifth.id,
              { decisao: 'REPROVADO', justificativa: '' },
              outroSuperior,
            ),
          400,
        );
        await op.aprovarAbertura(
          fifth.id,
          { decisao: 'REPROVADO', justificativa: 'Abertura não autorizada' },
          outroSuperior,
        );
        check(
          (await tx.pdiPlano.findUnique({ where: { id: fifth.id } })).status ===
            'REPROVADO',
          'Reprovação encerra solicitação',
        );
        check(
          await tx.pdiHistorico.count({
            where: {
              pdiId: fifth.id,
              tipo: 'APROVACAO_SUPERIOR',
              responsavelUsuario: outroSuperior.sam,
            },
          }),
          'Decisão registra superior e justificativa',
        );
        const sixth = await op.abrir(opening, gestor);
        await tx.usuarioChat.update({
          where: { id: managerRecord.id },
          data: { gestorUsuario: null },
        });
        await denied(
          () =>
            op.aprovarAbertura(
              sixth.id,
              { decisao: 'APROVADO', justificativa: 'Sem superior' },
              outroSuperior,
            ),
          403,
        );
        check(
          (
            await tx.pdiEtapa.findUnique({
              where: { pdiId_numero: { pdiId: sixth.id, numero: 1 } },
            })
          ).status === 'EM_ANDAMENTO',
          'Sem superior mantém bloqueado',
        );
        const manualTarget = await tx.usuarioChat.findUnique({
          where: { adObjectGuid: superior.adObjectGuid },
        });
        const manualOther = await tx.usuarioChat.findUnique({
          where: { adObjectGuid: outroSuperior.adObjectGuid },
        });
        const candidates = await op.superioresDisponiveis(
          sixth.id,
          { pesquisa: 'superior' },
          gestor,
        );
        check(
          candidates.some((c) => c.id === manualTarget.id) &&
            candidates.every(
              (c) =>
                c.id !== employee.id &&
                c.id !== managerRecord.id &&
                !('adObjectGuid' in c),
            ),
          'Pesquisa oferece contas elegíveis sem dados internos',
        );
        await denied(
          () =>
            op.superioresDisponiveis(
              sixth.id,
              { pesquisa: 'superior' },
              colaborador,
            ),
          403,
        );
        await denied(
          () =>
            op.indicarSuperior(
              sixth.id,
              { superiorId: manualTarget.id, motivo: 'Não autorizado' },
              colaborador,
            ),
          403,
        );
        await denied(
          () =>
            op.indicarSuperior(
              sixth.id,
              { superiorId: employee.id, motivo: 'Não pode autoaprovar' },
              td,
            ),
          400,
        );
        await denied(
          () =>
            op.indicarSuperior(
              sixth.id,
              {
                superiorId: managerRecord.id,
                motivo: 'Gestor não pode autoaprovar',
              },
              td,
            ),
          400,
        );
        await denied(
          () =>
            op.indicarSuperior(
              sixth.id,
              { superiorId: manualTarget.id, motivo: '' },
              gestor,
            ),
          400,
        );
        await op.indicarSuperior(
          sixth.id,
          {
            superiorId: manualTarget.id,
            motivo: 'Superior ausente na hierarquia do AD',
          },
          gestor,
        );
        check(
          (
            await consulta.listar({ visualizacao: 'APROVACOES' }, superior)
          ).data.some((p) => p.id === sixth.id),
          'Indicação manual aparece na fila sem vínculo AD',
        );
        check(
          (await consulta.detalhar(sixth.id, superior)).permissoes.aprovador,
          'Superior manual recebe acesso à abertura',
        );
        await tx.usuarioChat.update({
          where: { id: manualTarget.id },
          data: { ativo: false },
        });
        await denied(
          () =>
            op.aprovarAbertura(
              sixth.id,
              { decisao: 'APROVADO', justificativa: 'Conta inativa' },
              superior,
            ),
          403,
        );
        await tx.usuarioChat.update({
          where: { id: manualTarget.id },
          data: { ativo: true },
        });
        await op.indicarSuperior(
          sixth.id,
          { superiorId: manualOther.id, motivo: 'Indicação ajustada por T&D' },
          td,
        );
        await denied(() => consulta.detalhar(sixth.id, superior), 404);
        await denied(
          () =>
            op.aprovarAbertura(
              sixth.id,
              { decisao: 'APROVADO', justificativa: 'Indicação anterior' },
              superior,
            ),
          403,
        );
        check(
          !(
            await consulta.listar({ visualizacao: 'APROVACOES' }, superior)
          ).data.some((p) => p.id === sixth.id),
          'Anterior perde também a fila',
        );
        await op.indicarSuperior(
          sixth.id,
          { superiorId: null, motivo: 'Retornar ao AD' },
          td,
        );
        await denied(
          () =>
            op.aprovarAbertura(
              sixth.id,
              { decisao: 'APROVADO', justificativa: 'Indicação removida' },
              outroSuperior,
            ),
          403,
        );
        await tx.usuarioChat.update({
          where: { id: managerRecord.id },
          data: { gestorUsuario: superior.sam },
        });
        await op.indicarSuperior(
          sixth.id,
          { superiorId: manualOther.id, motivo: 'Superior diferente do AD' },
          gestor,
        );
        await denied(
          () =>
            op.aprovarAbertura(
              sixth.id,
              {
                decisao: 'APROVADO',
                justificativa: 'AD não substitui indicação',
              },
              superior,
            ),
          403,
        );
        check(
          !(
            await consulta.listar({ visualizacao: 'APROVACOES' }, superior)
          ).data.some((p) => p.id === sixth.id),
          'Indicação tem precedência sobre a fila AD',
        );
        await tx.usuarioChat.update({
          where: { id: employee.id },
          data: { gestorUsuario: novoGestor.sam },
        });
        check(
          (await tx.pdiPlano.findUnique({ where: { id: sixth.id } }))
            .superiorManualId === null,
          'Troca de gestor invalida indicação',
        );
        check(
          await tx.pdiHistorico.count({
            where: { pdiId: sixth.id, tipo: 'SUPERIOR_MANUAL_INVALIDADO' },
          }),
          'Invalidação auditada',
        );
        await denied(() => consulta.detalhar(sixth.id, outroSuperior), 404);
        await op.indicarSuperior(
          sixth.id,
          {
            superiorId: manualOther.id,
            motivo: 'Nova indicação pelo gestor atual',
          },
          novoGestor,
        );
        await op.aprovarAbertura(
          sixth.id,
          {
            decisao: 'APROVADO',
            justificativa: 'Superior indicado autoriza abertura',
          },
          outroSuperior,
        );
        await denied(
          () =>
            op.indicarSuperior(
              sixth.id,
              { superiorId: null, motivo: 'Após decisão' },
              td,
            ),
          409,
        );
        check(
          await tx.pdiHistorico.count({
            where: {
              pdiId: sixth.id,
              tipo: 'SUPERIOR_INDICADO',
              responsavelUsuario: td.sam,
            },
          }),
          'Alterações manuais auditadas',
        );
        throw rollback;
      },
      { timeout: 90000 },
    );
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await prisma.$disconnect();
  }
  console.log(
    `PDI: ${checks} verificações de fluxo/permissões aprovadas; todos os dados revertidos.`,
  );
}
verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
