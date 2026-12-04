/* eslint-disable no-console */
// Controllers/guard/serviços reais, identidades fictícias e PostgreSQL local.
// Não inicia AppModule, cron, LDAP, SMTP ou Zeev. Toda escrita usa rollback.
require('dotenv').config({ quiet: true });
require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const path = require('node:path');
const { Test } = require('@nestjs/testing');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const {
  dados: dadosPromocao,
  criarZeevFicticio,
} = require('./pdi-zeev-fixture');
const root = path.resolve(__dirname, '../.temp/pdi-build/src');
require('tsconfig-paths').register({ baseUrl: root, paths: { '@/*': ['*'] } });
const { PrismaService } = require(`${root}/prisma/prisma.service`);
const { AuthGuard } = require(`${root}/auth/auth.guard`);
const { AuthService } = require(`${root}/auth/auth.service`);
const { PdiPromocaoService } = require(`${root}/pdi/pdi-promocao.service`);
const { PdiPromocaoController } = require(
  `${root}/pdi/pdi-promocao.controller`,
);
const classes = Object.fromEntries(
  [
    ['PdiController', 'pdi.controller'],
    ['PdiQuestionariosController', 'pdi-questionarios.controller'],
    ['PdiRegistrosController', 'pdi-registros.controller'],
    ['PdiTransacaoService', 'pdi-transacao.service'],
    ['PdiOperacoesService', 'pdi-operacoes.service'],
    ['PdiConsultaService', 'pdi-consulta.service'],
    ['PdiAvaliacoesService', 'pdi-avaliacoes.service'],
    ['PdiQuestionariosService', 'pdi-questionarios.service'],
    ['PdiRegistrosService', 'pdi-registros.service'],
    ['PdiAnexosService', 'pdi-anexos.service'],
  ].map(([name, file]) => [name, require(`${root}/pdi/${file}`)[name]]),
);

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(
    process.argv.includes('--development') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      url.pathname === '/sistema_interno',
    'Somente desenvolvimento local confirmado',
  );
  const prisma = new PrismaService();
  const rollback = new Error('ROLLBACK_HOMOLOGACAO_HTTP');
  const prefix = `pdi.http.${randomUUID()}`;
  const secret = randomBytes(32).toString('hex');
  const actors = Object.fromEntries(
    [
      'gestor',
      'novoGestor',
      'superior',
      'superiorManual',
      'td',
      'colaborador',
      'intruso',
    ].map((role) => [
      role,
      {
        sam: `${prefix}.${role.toLowerCase()}`,
        adObjectGuid: randomUUID(),
        roles: role === 'td' ? ['PDI_TD'] : [],
      },
    ]),
  );
  const tokens = Object.fromEntries(
    Object.entries(actors).map(([role, actor]) => [
      role,
      jwt.sign(actor, secret, {
        expiresIn: '10m',
        issuer: 'pdi-homologacao-local',
      }),
    ]),
  );
  const validations = [];
  const check = (value, label) => {
    assert.ok(value, label);
    validations.push(label);
  };
  let httpCount = 0;
  let app;
  try {
    await prisma.$transaction(
      async (tx) => {
        let savepoint = 0;
        const db = new Proxy(tx, {
          get(target, prop) {
            if (prop === '$transaction')
              return async (operation) => {
                const marker = `pdi_http_${++savepoint}`;
                await tx.$executeRawUnsafe(`SAVEPOINT ${marker}`);
                try {
                  const result =
                    typeof operation === 'function'
                      ? await operation(tx)
                      : await Promise.all(operation);
                  await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${marker}`);
                  return result;
                } catch (error) {
                  await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${marker}`);
                  await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${marker}`);
                  throw error;
                }
              };
            const value = target[prop];
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        const transacao = new classes.PdiTransacaoService(db);
        const zeev = criarZeevFicticio(async (email) => {
          const row = await tx.usuarioChat.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
          });
          return row
            ? {
                id: row.usuario === actors.novoGestor.sam ? 502 : 501,
                name: row.nome,
                username: row.usuario,
              }
            : null;
        });
        const promocao = new PdiPromocaoService(db, transacao, zeev);
        const instances = {
          PdiTransacaoService: transacao,
          PdiOperacoesService: new classes.PdiOperacoesService(db, transacao),
          PdiConsultaService: new classes.PdiConsultaService(db),
          PdiAvaliacoesService: new classes.PdiAvaliacoesService(transacao),
          PdiQuestionariosService: new classes.PdiQuestionariosService(db),
          PdiRegistrosService: new classes.PdiRegistrosService(db),
          PdiAnexosService: new classes.PdiAnexosService(db, transacao),
        };
        const module = await Test.createTestingModule({
          controllers: [
            classes.PdiQuestionariosController,
            classes.PdiRegistrosController,
            classes.PdiController,
            PdiPromocaoController,
          ],
          providers: [
            AuthGuard,
            { provide: PdiPromocaoService, useValue: promocao },
            {
              provide: AuthService,
              useValue: {
                // Somente a verificação de credenciais é isolada; o AuthGuard e @User são os reais.
                verifyAccessToken: async (token) => {
                  try {
                    return jwt.verify(token, secret, {
                      issuer: 'pdi-homologacao-local',
                      algorithms: ['HS256'],
                    });
                  } catch {
                    const { UnauthorizedException } = require('@nestjs/common');
                    throw new UnauthorizedException();
                  }
                },
              },
            },
            ...Object.entries(instances).map(([name, value]) => ({
              provide: classes[name],
              useValue: value,
            })),
          ],
        }).compile();
        app = module.createNestApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        const api = request(app.getHttpServer());
        const call = async (
          role,
          method,
          route,
          body,
          expected = method === 'post' ? 201 : 200,
        ) => {
          let req = api[method](route);
          if (role)
            req = req.set(
              'Authorization',
              `Bearer ${tokens[role] || 'invalido'}`,
            );
          const response = await (body === undefined ? req : req.send(body));
          assert.equal(
            response.status,
            expected,
            `${role || 'anônimo'} ${method.toUpperCase()} ${route}: ${JSON.stringify(response.body)}`,
          );
          httpCount++;
          return response.body;
        };
        const users = {};
        for (const [role, actor] of Object.entries(actors))
          users[role] = await tx.usuarioChat.create({
            data: {
              usuario: actor.sam,
              email: `${role}.${prefix}@example.invalid`,
              adObjectGuid: actor.adObjectGuid,
              nome: `Homologação fictícia ${role}`,
              gestorUsuario:
                role === 'gestor' || role === 'novoGestor'
                  ? actors.superior.sam
                  : role === 'colaborador'
                    ? actors.gestor.sam
                    : null,
            },
          });
        await call(null, 'get', '/pdi', undefined, 401);
        await call('token-inválido', 'get', '/pdi', undefined, 401);
        await call('gestor', 'get', '/pdi/nao-e-uuid', undefined, 400);
        await call('gestor', 'get', '/pdi?visualizacao=TODOS', undefined, 403);
        await call('colaborador', 'get', '/pdi/questionarios', undefined, 403);
        const modelos = {};
        for (const tipo of ['FEEDBACK', 'DISC', 'CULTURAL', 'APL']) {
          const perguntas = ['FEEDBACK', 'APL'].includes(tipo)
            ? require(
                `../src/pdi/questionarios-base/${tipo.toLowerCase()}.json`,
              ).questionario.perguntas
            : [
                {
                  enunciado: 'Pergunta fictícia de homologação',
                  tipo: tipo === 'DISC' ? 'BOOLEANO' : 'SELECAO_MULTIPLA',
                  obrigatoria: true,
                  alternativas: ['Opção A', 'Opção B'],
                },
              ];
          const draft = await call('td', 'post', '/pdi/questionarios', {
            tipo,
            titulo: `${prefix}.${tipo}`,
            pontuacaoApl: tipo === 'APL',
            perguntas,
          });
          await call(
            'td',
            'post',
            `/pdi/questionarios/${draft.id}/publicar`,
            {},
          );
          modelos[tipo] = (await call('td', 'get', '/pdi/questionarios')).find(
            (q) => q.id === draft.id,
          );
          await call(
            'td',
            'put',
            `/pdi/questionarios/${draft.id}`,
            { tipo, titulo: 'Não deve alterar', perguntas },
            409,
          );
        }
        const responder = (q, final = false) =>
          q.perguntas
            .filter((p) => p.obrigatoria)
            .map((p) => ({
              perguntaId: p.id,
              valor:
                p.tipo === 'ESCALA'
                  ? final
                    ? 5
                    : 3
                  : p.tipo === 'TEXTO'
                    ? 'Evidências fictícias observadas.'
                    : p.tipo === 'BOOLEANO'
                      ? false
                      : p.tipo === 'SELECAO_MULTIPLA'
                        ? [p.alternativas[0].id]
                        : p.alternativas.find((a) =>
                            final
                              ? a.valor.pontos === 4
                              : a.valor.codigo ===
                                'ABCDABCDDACDABCD'[p.configuracao.numero - 1],
                          )?.id,
            }));
        const registros = {};
        for (const [tipo, q] of Object.entries(modelos)) {
          const body = {
            colaboradorId: users.colaborador.id,
            questionarioId: q.id,
            respostas: responder(q),
            resultado: { media: 999 },
          };
          await call(
            'colaborador',
            'post',
            '/pdi/avaliacoes-realizadas',
            body,
            403,
          );
          registros[tipo] = await call(
            'gestor',
            'post',
            '/pdi/avaliacoes-realizadas',
            body,
          );
        }
        check(
          registros.FEEDBACK.resultado.media === 3 &&
            registros.APL.resultado.pontos === 36,
          'Cálculos de Feedback e APL feitos no servidor',
        );
        check(
          !registros.DISC.resultado && !registros.CULTURAL.resultado,
          'DISC/Cultural somente informativos',
        );
        const opening = {
          colaboradorId: users.colaborador.id,
          modalidade: 'EVOLUCAO_GESTAO',
          cargoPretendido: 'Liderança',
          objetivo: 'Objetivo de homologação',
          justificativa: 'Justificativa de homologação',
        };
        for (const role of ['colaborador', 'td', 'intruso'])
          await call(role, 'post', '/pdi', opening, 403);
        const plano = await call('gestor', 'post', '/pdi', opening);
        const base = `/pdi/${plano.id}`;
        await call('gestor', 'post', '/pdi', opening, 409);
        const stage = async (numero) =>
          check(
            (await call('gestor', 'get', base + '/acesso')).etapaAtual ===
              numero,
            `Etapa ${numero} em andamento`,
          );
        const own = await call('colaborador', 'get', base);
        check(
          !own.avaliacoes &&
            !own.acoes &&
            !own.historicos &&
            !own.justificativa &&
            own.etapas.length === 9,
          'Colaborador recebe somente linha de andamento',
        );
        await call('intruso', 'get', base, undefined, 404);
        const queue = await call(
          'superior',
          'get',
          '/pdi?visualizacao=APROVACOES',
        );
        check(
          queue.data.some((p) => p.id === plano.id),
          'Superior localiza sua aprovação',
        );
        const review = await call('superior', 'get', base);
        check(
          review.permissoes.aprovador &&
            review.justificativa &&
            !review.avaliacoes &&
            !review.historicos,
          'Superior recebe somente abertura para aprovação',
        );
        const future = new Date(Date.now() + 90 * 86400000)
          .toISOString()
          .slice(0, 10);
        const past = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        const analise = {
          modalidade: 'EVOLUCAO_GESTAO',
          cargoPretendido: 'Liderança',
          prazoFinal: future,
          questionarios: Object.values(modelos).map((q) => q.id),
        };
        await call('td', 'post', base + '/analisar', analise, 409);
        for (const role of ['gestor', 'td', 'colaborador'])
          await call(
            role,
            'post',
            base + '/aprovacao-abertura',
            { decisao: 'APROVADO', justificativa: 'Teste' },
            403,
          );
        await call(
          'superior',
          'post',
          base + '/aprovacao-abertura',
          { decisao: 'APROVADO', justificativa: '' },
          400,
        );
        await call('superior', 'post', base + '/aprovacao-abertura', {
          decisao: 'APROVADO',
          justificativa: 'Autorizado na homologação',
        });
        await stage(2);
        await call('superior', 'get', base, undefined, 404);
        await call('gestor', 'post', base + '/analisar', analise, 403);
        await call(
          'td',
          'post',
          base + '/analisar',
          { ...analise, questionarios: [] },
          400,
        );
        await call('td', 'post', base + '/analisar', analise);
        await stage(3);
        await call(
          'gestor',
          'patch',
          base + '/prazo',
          { prazoFinal: future, motivo: 'Teste' },
          403,
        );
        await call('td', 'patch', base + '/prazo', {
          prazoFinal: future,
          motivo: 'Prazo confirmado na homologação',
        });
        const iniciais = (await call('gestor', 'get', base)).avaliacoes;
        for (const a of iniciais) {
          const route = `${base}/avaliacoes/${a.id}/vincular-realizada`;
          for (const role of ['colaborador', 'td'])
            await call(
              role,
              'post',
              route,
              { registroId: registros[a.tipo].id },
              403,
            );
          await call('gestor', 'post', route, {
            registroId: registros[a.tipo].id,
          });
        }
        await stage(4);
        const selecionadas = (await call('gestor', 'get', base)).avaliacoes;
        check(
          selecionadas.every(
            (a) =>
              a.status === 'CONCLUIDA' &&
              a.registroOrigemId === registros[a.tipo].id &&
              a.concluidaEm === registros[a.tipo].concluidaEm,
          ),
          'Seleção preserva registros originais e conclui as iniciais',
        );
        await call('gestor', 'post', base + '/etapas/4/concluir', {}, 400);
        await call(
          'colaborador',
          'post',
          base + '/acoes',
          { titulo: 'Não permitido' },
          403,
        );
        const acao = await call('td', 'post', base + '/acoes', {
          titulo: 'Ação fictícia',
          responsavelNome: 'Responsável fictício',
          prazo: future,
        });
        await call('gestor', 'post', base + '/etapas/4/concluir', {});
        await stage(5);
        await call(
          'td',
          'post',
          base + '/etapas/5/concluir',
          {
            dataApresentacao: past,
            participantes: 'Gestor e colaborador',
            compromissos: 'Acompanhar ações',
          },
          403,
        );
        await call(
          'gestor',
          'post',
          base + '/etapas/5/concluir',
          {
            dataApresentacao: future,
            participantes: 'Gestor e colaborador',
            compromissos: 'Acompanhar ações',
          },
          400,
        );
        await call('gestor', 'post', base + '/etapas/5/concluir', {
          dataApresentacao: past,
          participantes: 'Gestor e colaborador',
          compromissos: 'Acompanhar ações',
        });
        await stage(6);
        await call(
          'gestor',
          'post',
          base + '/etapas/6/concluir',
          { consideracoesFinais: 'Ainda sem conversa' },
          400,
        );
        await call(
          'td',
          'post',
          base + '/acompanhamentos',
          { dataConversa: past, feedback: 'Teste' },
          403,
        );
        await call('gestor', 'post', base + '/acompanhamentos', {
          acaoId: acao.id,
          dataConversa: past,
          feedback: 'Conversa de acompanhamento',
          evolucaoObservada: 'Evolução observada',
        });
        await call('gestor', 'patch', `${base}/acoes/${acao.id}`, {
          status: 'CONCLUIDA',
          titulo: 'Não deve mudar',
        });
        check(
          (await call('gestor', 'get', base)).acoes[0].titulo ===
            'Ação fictícia',
          'Acompanhamento modifica somente o progresso',
        );
        await tx.usuarioChat.update({
          where: { id: users.colaborador.id },
          data: {
            gestorUsuario: actors.novoGestor.sam,
            gestorNome: users.novoGestor.nome,
          },
        });
        await call('gestor', 'get', base, undefined, 404);
        await call(
          'gestor',
          'post',
          base + '/etapas/6/concluir',
          { consideracoesFinais: 'Gestor antigo' },
          403,
        );
        await call(
          'gestor',
          'get',
          `/pdi/avaliacoes-realizadas?colaboradorId=${users.colaborador.id}`,
          undefined,
          403,
        );
        const transferido = await call('novoGestor', 'get', base);
        check(
          transferido.permissoes.gestor &&
            transferido.historicos.some((h) => h.tipo === 'GESTOR_ALTERADO'),
          'Novo gestor recebe processo completo e transferência auditada',
        );
        await call('novoGestor', 'post', base + '/etapas/6/concluir', {
          consideracoesFinais: 'Desenvolvimento acompanhado',
        });
        let final = await call('novoGestor', 'get', base);
        check(
          final.etapas.find((e) => e.status === 'EM_ANDAMENTO').numero === 7,
          'Avaliações finais liberadas',
        );
        const finais = final.avaliacoes.filter((a) => a.momento === 'FINAL');
        check(
          finais.length === 4 &&
            finais.every((a) =>
              selecionadas.some(
                (i) =>
                  i.id === a.avaliacaoInicialId &&
                  i.questionarioId === a.questionarioId,
              ),
            ),
          'Reaplicação preserva as versões selecionadas',
        );
        for (const a of finais) {
          const route = `${base}/avaliacoes/${a.id}/respostas`;
          const body = {
            concluir: true,
            respostas: responder(a.questionario, true),
          };
          await call('td', 'post', route, body, 403);
          await call('novoGestor', 'post', route, body);
        }
        final = await call('novoGestor', 'get', base);
        check(
          final.etapas.find((e) => e.status === 'EM_ANDAMENTO').numero === 8,
          'Validação final de T&D liberada',
        );
        check(
          final.avaliacoes.some(
            (a) =>
              a.momento === 'FINAL' &&
              a.tipo === 'APL' &&
              a.resultado.pontos === 64 &&
              a.resultado.interpretacao === 'Forte',
          ),
          'Resultado final APL calculado e preservado para comparação',
        );
        await call(
          'novoGestor',
          'post',
          base + '/etapas/8/concluir',
          { decisao: 'APROVADO', justificativa: 'Teste' },
          403,
        );
        await call('td', 'post', base + '/etapas/8/concluir', {
          decisao: 'APROVADO',
          justificativa: 'Desenvolvimento validado',
        });
        await call(
          'td',
          'post',
          base + '/etapas/9/concluir',
          { decisaoPromocao: 'SOLICITAR', justificativa: 'Teste' },
          403,
        );
        await call(
          'novoGestor',
          'post',
          base + '/etapas/9/concluir',
          { decisaoPromocao: 'SOLICITAR', justificativa: 'Usar proposta' },
          400,
        );
        await call('colaborador', 'get', base + '/promocao', undefined, 403);
        await call('td', 'get', base + '/promocao/formulario', undefined, 403);
        const formulario = await call(
          'novoGestor',
          'get',
          base + '/promocao/formulario',
        );
        check(
          formulario.solicitante.nome === users.novoGestor.nome,
          'Formulário usa a identidade do gestor no Zeev',
        );
        const proposta = await call('novoGestor', 'put', base + '/promocao', {
          versao: 0,
          dados: dadosPromocao(),
          gestorEmail: actors.intruso.sam,
        });
        await call(
          'td',
          'post',
          base + '/promocao/enviar',
          { versao: proposta.versao },
          403,
        );
        await call('novoGestor', 'post', base + '/promocao/enviar', {
          versao: proposta.versao,
        });
        check(
          zeev.calls.length === 1 && zeev.calls[0].ctx.solicitante.id === 502,
          'Promoção enviada uma única vez em nome do novo gestor, por servidor fictício',
        );
        const encerrado = await call('novoGestor', 'get', base);
        check(
          encerrado.status === 'CONCLUIDO' &&
            encerrado.decisaoPromocao === 'SOLICITAR' &&
            encerrado.etapas.every((e) => e.status === 'CONCLUIDA'),
          'Fluxo de nove etapas concluído',
        );
        check(
          encerrado.etapas.find((e) => e.numero === 9).registro
            .integracaoZeev === 'ENVIADO' && !encerrado.promocaoZeev.dados,
          'Protocolo registrado; dados salariais não entram na consulta geral do PDI',
        );
        check(
          (await call('colaborador', 'get', base)).status === 'CONCLUIDO',
          'Colaborador acompanha também o encerramento',
        );
        await call(
          'td',
          'patch',
          base + '/prazo',
          {
            prazoFinal: future,
            motivo: 'Não permitido depois do encerramento',
          },
          409,
        );
        await call('gestor', 'get', base, undefined, 404);
        const replanejamento = {
          ...opening,
          anteriorId: plano.id,
          motivoReplanejamento: 'Novo ciclo de melhoria',
        };
        await call(
          'novoGestor',
          'post',
          '/pdi',
          { ...replanejamento, motivoReplanejamento: '' },
          400,
        );
        const novo = await call('novoGestor', 'post', '/pdi', replanejamento);
        check(
          (await call('novoGestor', 'get', `/pdi/${novo.id}`)).anteriorId ===
            plano.id,
          'Replanejamento gera processo separado vinculado ao anterior',
        );
        await tx.usuarioChat.update({
          where: { id: users.novoGestor.id },
          data: { gestorUsuario: null },
        });
        await call(
          'superior',
          'post',
          `/pdi/${novo.id}/aprovacao-abertura`,
          { decisao: 'APROVADO', justificativa: 'Sem vínculo' },
          403,
        );
        await call('novoGestor', 'patch', `/pdi/${novo.id}/superior`, {
          superiorId: users.superiorManual.id,
          motivo: 'Vínculo ausente na homologação',
        });
        check(
          (await call('superiorManual', 'get', `/pdi/${novo.id}`)).permissoes
            .aprovador,
          'Indicação manual libera somente o superior escolhido',
        );
        await call(
          'superiorManual',
          'post',
          `/pdi/${novo.id}/aprovacao-abertura`,
          {
            decisao: 'REPROVADO',
            justificativa: 'Replanejamento não autorizado',
          },
        );
        check(
          (await call('novoGestor', 'get', `/pdi/${novo.id}`)).status ===
            'REPROVADO',
          'Reprovação da abertura encerra o novo ciclo',
        );
        const cancelavel = await call('novoGestor', 'post', '/pdi', opening);
        await call(
          'novoGestor',
          'post',
          `/pdi/${cancelavel.id}/cancelar`,
          { motivo: 'Teste' },
          403,
        );
        await call(
          'td',
          'post',
          `/pdi/${cancelavel.id}/cancelar`,
          { motivo: '' },
          400,
        );
        await call('td', 'post', `/pdi/${cancelavel.id}/cancelar`, {
          motivo: 'Cancelamento da homologação',
        });
        check(
          (await call('td', 'get', `/pdi/${cancelavel.id}`)).status ===
            'CANCELADO',
          'Cancelamento restrito a T&D com motivo',
        );
        await app.close();
        app = null;
        throw rollback;
      },
      { timeout: 90000 },
    );
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    if (app) await app.close();
    try {
      const [usuarios, modelosRestantes] = await Promise.all([
        prisma.usuarioChat.count({
          where: { usuario: { startsWith: prefix } },
        }),
        prisma.pdiQuestionario.count({
          where: { titulo: { startsWith: prefix } },
        }),
      ]);
      check(
        usuarios === 0 && modelosRestantes === 0,
        'Rollback confirmado: nenhum usuário ou modelo fictício permaneceu no banco',
      );
    } finally {
      await prisma.$disconnect();
    }
  }
  console.log(
    `PDI HTTP: ${httpCount} requisições e ${validations.length} verificações aprovadas; dados fictícios integralmente revertidos.`,
  );
  for (const label of validations) console.log(`✓ ${label}`);
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
