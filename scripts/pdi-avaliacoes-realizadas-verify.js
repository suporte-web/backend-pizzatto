/* eslint-disable no-console */
// Exercita serviços e constraints reais, sem HTTP/Nest/cron, e reverte toda a transação.
require('dotenv').config({ quiet: true });
require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const compiled = path.resolve(__dirname, '../.temp/pdi-build/src/pdi');
const {
  PrismaService,
} = require('../.temp/pdi-build/src/prisma/prisma.service');
const { PdiTransacaoService } = require(`${compiled}/pdi-transacao.service`);
const { PdiAvaliacoesService } = require(`${compiled}/pdi-avaliacoes.service`);
const { PdiQuestionariosService } = require(
  `${compiled}/pdi-questionarios.service`,
);
const { PdiRegistrosService } = require(`${compiled}/pdi-registros.service`);

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(
    process.argv.includes('--development') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      url.pathname === '/sistema_interno',
    'Somente desenvolvimento local confirmado',
  );
  const prisma = new PrismaService();
  const rollback = new Error('ROLLBACK_AVALIACOES_REALIZADAS');
  const prefix = randomUUID();
  const gestor = {
    sam: `teste.${prefix}`,
    adObjectGuid: randomUUID(),
    roles: [],
  };
  const td = {
    sam: `td.${prefix}`,
    adObjectGuid: randomUUID(),
    roles: ['PDI_TD'],
  };
  const outro = {
    sam: `outro.${prefix}`,
    adObjectGuid: randomUUID(),
    roles: [],
  };
  let checks = 0;
  const check = (value, message) => {
    assert.ok(value, message);
    checks++;
  };
  const negar = async (fn, status) => {
    await assert.rejects(fn, (e) => e.getStatus?.() === status);
    checks++;
  };
  try {
    await prisma.$transaction(
      async (tx) => {
        const db = new Proxy(tx, {
          get(target, prop) {
            if (prop === '$transaction')
              return (fn) =>
                typeof fn === 'function' ? fn(tx) : Promise.all(fn);
            const v = target[prop];
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
        const registros = new PdiRegistrosService(db);
        const transacao = new PdiTransacaoService(db);
        const avaliacoes = new PdiAvaliacoesService(transacao);
        const questionarios = new PdiQuestionariosService(db);
        const colab = await tx.usuarioChat.create({
          data: {
            usuario: `colab.${prefix}`,
            nome: 'Somente teste com rollback',
            adObjectGuid: randomUUID(),
            gestorUsuario: gestor.sam,
          },
        });
        const colab2 = await tx.usuarioChat.create({
          data: {
            usuario: `colab2.${prefix}`,
            nome: 'Somente teste com rollback',
            adObjectGuid: randomUUID(),
            gestorUsuario: gestor.sam,
          },
        });
        const draft = await questionarios.salvar(
          undefined,
          {
            tipo: 'FEEDBACK',
            titulo: 'Teste com rollback',
            perguntas: require('../src/pdi/questionarios-base/feedback.json')
              .questionario.perguntas,
          },
          td,
        );
        await negar(
          () =>
            registros.registrar(
              {
                colaboradorId: colab.id,
                questionarioId: draft.id,
                respostas: [],
              },
              gestor,
            ),
          409,
        );
        await questionarios.publicar(draft.id, td);
        const modelo = await tx.pdiQuestionario.findUniqueOrThrow({
          where: { id: draft.id },
          include: { perguntas: true },
        });
        const respostas = modelo.perguntas
          .filter((p) => p.obrigatoria)
          .map((p) => ({
            perguntaId: p.id,
            valor: p.tipo === 'ESCALA' ? 5 : 'Texto de teste',
          }));
        const body = {
          colaboradorId: colab.id,
          questionarioId: draft.id,
          respostas,
        };
        const totalAntes = await tx.pdiRegistroAvaliacao.count();
        const previa = await registros.registrar(body, gestor, true);
        check(previa.resultado.media === 5, 'Prévia calcula a média');
        check(
          (await tx.pdiRegistroAvaliacao.count()) === totalAntes,
          'Prévia não persiste',
        );
        const registro = await registros.registrar(body, gestor);
        check(
          registro.resultado.media === 5 &&
            registro.resultado.respondidas === 9,
          'Média ignora questões opcionais vazias',
        );
        check(
          (await registros.listar({ colaboradorId: colab.id }, gestor))
            .pagination.total === 1,
          'Histórico por colaborador',
        );
        await negar(() => registros.detalhar(registro.id, outro), 403);
        await negar(
          () =>
            registros.detalhar(registro.id, {
              sam: colab.usuario,
              adObjectGuid: colab.adObjectGuid,
              roles: [],
            }),
          403,
        );
        const plano = await tx.pdiPlano.create({
          data: {
            colaboradorId: colab.id,
            colaboradorNomeAbertura: colab.nome,
            modalidade: 'TECNICO_CARGO_ATUAL',
            objetivo: 'Teste',
            justificativa: 'Teste',
            criadoPorUsuario: gestor.sam,
            etapas: {
              create: [
                {
                  numero: 3,
                  titulo: 'Avaliações iniciais',
                  responsavel: 'GESTOR',
                  status: 'EM_ANDAMENTO',
                },
                {
                  numero: 4,
                  titulo: 'Plano de ação',
                  responsavel: 'GESTOR_TD',
                },
              ],
            },
          },
        });
        const avaliacao = await tx.pdiAvaliacao.create({
          data: {
            pdiId: plano.id,
            tipo: 'FEEDBACK',
            momento: 'INICIAL',
            questionarioId: draft.id,
            responsavelUsuario: gestor.sam,
          },
        });
        const estrangeiro = await registros.registrar(
          { ...body, colaboradorId: colab2.id },
          gestor,
        );
        await negar(
          () =>
            avaliacoes.vincularRealizada(
              plano.id,
              avaliacao.id,
              { registroId: estrangeiro.id },
              gestor,
            ),
          400,
        );
        await avaliacoes.vincularRealizada(
          plano.id,
          avaliacao.id,
          { registroId: registro.id },
          gestor,
        );
        const vinculada = await tx.pdiAvaliacao.findUniqueOrThrow({
          where: { id: avaliacao.id },
          include: { respostas: true },
        });
        check(
          vinculada.registroOrigemId === registro.id &&
            vinculada.status === 'CONCLUIDA',
          'Vínculo conclui a avaliação inicial',
        );
        check(
          vinculada.questionarioId === registro.questionarioId &&
            vinculada.concluidaEm.getTime() === registro.concluidaEm.getTime(),
          'Versão e data originais preservadas',
        );
        check(
          vinculada.respostas.length === respostas.length &&
            vinculada.resultado.media === 5,
          'Respostas e resultado preservados',
        );
        for (const tipo of ['DISC', 'CULTURAL']) {
          const d = await questionarios.salvar(
            undefined,
            {
              tipo,
              titulo: 'Perguntas e respostas de teste',
              perguntas: [
                {
                  tipo: 'BOOLEANO',
                  obrigatoria: true,
                  enunciado: 'Pergunta de teste',
                },
              ],
            },
            td,
          );
          await questionarios.publicar(d.id, td);
          const pergunta = await tx.pdiPergunta.findFirstOrThrow({
            where: { questionarioId: d.id },
          });
          const origem = await registros.registrar(
            {
              colaboradorId: colab.id,
              questionarioId: d.id,
              respostas: [{ perguntaId: pergunta.id, valor: false }],
            },
            gestor,
          );
          const destino = await tx.pdiAvaliacao.create({
            data: {
              pdiId: plano.id,
              tipo,
              momento: 'INICIAL',
              questionarioId: d.id,
              responsavelUsuario: gestor.sam,
            },
          });
          await avaliacoes.vincularRealizada(
            plano.id,
            destino.id,
            { registroId: origem.id },
            gestor,
          );
          const salva = await tx.pdiAvaliacao.findUniqueOrThrow({
            where: { id: destino.id },
            include: { respostas: true },
          });
          check(
            salva.resultado === null && salva.respostas[0].valor === false,
            `${tipo} preserva false e não inventa resultado`,
          );
        }
        check(
          (
            await tx.pdiEtapa.findUniqueOrThrow({
              where: { pdiId_numero: { pdiId: plano.id, numero: 4 } },
            })
          ).status === 'EM_ANDAMENTO',
          'As três seleções liberam o plano de ação',
        );
        await negar(
          () =>
            avaliacoes.vincularRealizada(
              plano.id,
              avaliacao.id,
              { registroId: registro.id },
              gestor,
            ),
          409,
        );
        await tx.usuarioChat.update({
          where: { id: colab.id },
          data: { gestorUsuario: outro.sam },
        });
        await negar(
          () => registros.listar({ colaboradorId: colab.id }, gestor),
          403,
        );
        check(
          (await registros.listar({ colaboradorId: colab.id }, outro))
            .pagination.total === 3,
          'Novo gestor acessa o histórico',
        );
        check(
          (await registros.detalhar(registro.id, td)).id === registro.id,
          'T&D mantém consulta global',
        );
        await tx.$executeRawUnsafe('SAVEPOINT registro_imutavel');
        await assert.rejects(() =>
          tx.pdiRegistroAvaliacao.update({
            where: { id: registro.id },
            data: { observacoes: 'Alteração proibida' },
          }),
        );
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT registro_imutavel');
        checks++;
        throw rollback;
      },
      { timeout: 60000 },
    );
  } catch (e) {
    if (e !== rollback) throw e;
  } finally {
    await prisma.$disconnect();
  }
  console.log(
    `${checks} verificações de avaliações realizadas aprovadas; transação integralmente revertida.`,
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
