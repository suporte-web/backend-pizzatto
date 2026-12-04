/* eslint-disable no-console */
// Banco/serviços reais e Zeev fictício. A transação inteira é revertida.
require('dotenv').config({ quiet: true });
require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const root = require('node:path').resolve(__dirname, '../.temp/pdi-build/src');
const { PrismaService } = require(`${root}/prisma/prisma.service`);
const { PdiTransacaoService } = require(`${root}/pdi/pdi-transacao.service`);
const { PdiPromocaoService } = require(`${root}/pdi/pdi-promocao.service`);
const { PdiOperacoesService } = require(`${root}/pdi/pdi-operacoes.service`);
const { PdiConsultaService } = require(`${root}/pdi/pdi-consulta.service`);
const { criarZeevFicticio, dados } = require('./pdi-zeev-fixture');
async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(
    process.argv.includes('--development') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      url.pathname === '/sistema_interno',
    'Somente desenvolvimento local',
  );
  const prisma = new PrismaService(),
    rollback = new Error('ROLLBACK_PROMOCAO_ZEEV');
  const prefix = `pdi.zeev.${randomUUID()}`;
  const gestor = { sam: prefix, adObjectGuid: randomUUID(), roles: [] };
  const novo = { sam: prefix + '.novo', adObjectGuid: randomUUID(), roles: [] };
  const td = {
    sam: prefix + '.td',
    adObjectGuid: randomUUID(),
    roles: ['PDI_TD'],
  };
  let count = 0;
  const check = (value, label) => {
    assert.ok(value, label);
    count++;
  };
  const negar = async (fn, status) => {
    await assert.rejects(fn, (e) => e.getStatus?.() === status);
    count++;
  };
  try {
    await prisma.$transaction(
      async (tx) => {
        let savepoint = 0;
        const db = new Proxy(tx, {
          get(target, prop) {
            if (prop === '$transaction')
              return async (fn) => {
                const marker = `promocao_${++savepoint}`;
                await tx.$executeRawUnsafe(`SAVEPOINT ${marker}`);
                try {
                  const result =
                    typeof fn === 'function'
                      ? await fn(tx)
                      : await Promise.all(fn);
                  await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${marker}`);
                  return result;
                } catch (e) {
                  await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${marker}`);
                  await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${marker}`);
                  throw e;
                }
              };
            const value = target[prop];
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        for (const [actor, email] of [
          [gestor, 'gestor'],
          [novo, 'novo'],
        ])
          await tx.usuarioChat.create({
            data: {
              usuario: actor.sam,
              adObjectGuid: actor.adObjectGuid,
              nome: `Gestor fictício ${email}`,
              email: `${email}.${prefix}@example.invalid`,
            },
          });
        const fake = criarZeevFicticio(async (email) => {
          const r = await tx.usuarioChat.findFirst({ where: { email } });
          return r
            ? {
                id: r.usuario === gestor.sam ? 501 : 502,
                name: r.nome,
                username: r.usuario,
              }
            : null;
        });
        const transacao = new PdiTransacaoService(db),
          service = new PdiPromocaoService(db, transacao, fake),
          op = new PdiOperacoesService(db, transacao),
          consulta = new PdiConsultaService(db);
        const criar = async () => {
          const c = await tx.usuarioChat.create({
            data: {
              usuario: prefix + '.colab.' + randomUUID(),
              adObjectGuid: randomUUID(),
              nome: 'Colaborador fictício',
              gestorUsuario: gestor.sam,
            },
          });
          const p = await tx.pdiPlano.create({
            data: {
              colaboradorId: c.id,
              colaboradorNomeAbertura: c.nome,
              modalidade: 'EVOLUCAO_GESTAO',
              objetivo: 'Teste',
              justificativa: 'Teste',
              criadoPorUsuario: gestor.sam,
              etapas: {
                create: [
                  {
                    numero: 8,
                    titulo: 'Validação de T&D',
                    responsavel: 'TD',
                    status: 'CONCLUIDA',
                  },
                  {
                    numero: 9,
                    titulo: 'Decisão sobre promoção',
                    responsavel: 'GESTOR',
                    status: 'EM_ANDAMENTO',
                  },
                ],
              },
            },
          });
          return {
            p,
            c,
            actor: { sam: c.usuario, adObjectGuid: c.adObjectGuid, roles: [] },
          };
        };
        const primeira = await criar();
        for (const actor of [td, primeira.actor, novo])
          await negar(
            () =>
              service.salvar(
                primeira.p.id,
                { versao: 0, dados: dados() },
                actor,
              ),
            403,
          );
        await negar(() => service.obter(primeira.p.id, primeira.actor), 403);
        const form = await service.formulario(primeira.p.id, gestor);
        check(
          form.solicitante.nome === 'Gestor fictício gestor',
          'Solicitante vem do cadastro do gestor no Zeev',
        );
        const r = await service.salvar(
          primeira.p.id,
          { versao: 0, dados: dados(), gestorEmail: 'forjado@example.invalid' },
          gestor,
        );
        check(
          r.gestorZeevId === 501 && r.gestorEmail !== 'forjado@example.invalid',
          'Identidade não é aceita do navegador',
        );
        await negar(
          () => service.enviar(primeira.p.id, { versao: 0 }, gestor),
          409,
        );
        await tx.usuarioChat.update({
          where: { id: primeira.c.id },
          data: { nome: 'Nome atualizado no AD após o rascunho' },
        });
        check(
          (await service.formulario(primeira.p.id, gestor)).defaults
            .nomeDoColaborador === 'Nome atualizado no AD após o rascunho',
          'Revisão usa o nome atual do cadastro',
        );
        const enviado = await service.enviar(
          primeira.p.id,
          { versao: r.versao },
          gestor,
        );
        check(
          enviado.status === 'ENVIADO' && enviado.instanciaId === 900001,
          'Protocolo confirmado no banco',
        );
        check(
          fake.calls[0].ctx.solicitante.id === 501 &&
            fake.calls[0].ctx.token === 'SOMENTE_TOKEN_FICTICIO_GESTOR',
          'Token temporário do gestor usado no envio',
        );
        check(
          fake.calls[0].body.formFields.find(
            (f) => f.name === 'nomeDoColaborador',
          ).value === r.dados.nomeDoColaborador,
          'Envio preserva o conteúdo do rascunho confirmado, sem modificar o snapshot',
        );
        check(
          (
            await tx.pdiPlano.findUniqueOrThrow({
              where: { id: primeira.p.id },
            })
          ).status === 'CONCLUIDO',
          'PDI encerra somente após protocolo',
        );
        await negar(
          () =>
            service.enviar(primeira.p.id, { versao: enviado.versao }, gestor),
          409,
        );
        check(
          fake.calls.length === 1,
          'Duplo clique ou repetição não cria segundo pedido',
        );
        const detalhe = await consulta.detalhar(primeira.p.id, gestor);
        check(
          !detalhe.promocaoZeev.dados &&
            !JSON.stringify(detalhe).includes('3500,00'),
          'Consulta geral não expõe dados salariais',
        );
        await tx.usuarioChat.update({
          where: { id: primeira.c.id },
          data: { gestorUsuario: novo.sam },
        });
        await negar(() => service.obter(primeira.p.id, gestor), 403);
        check(
          (await service.obter(primeira.p.id, novo)).instanciaId === 900001,
          'Novo gestor acessa o protocolo histórico',
        );

        const segunda = await criar();
        const r2 = await service.salvar(
          segunda.p.id,
          { versao: 0, dados: dados() },
          gestor,
        );
        fake.mode = 'timeout';
        await negar(
          () => service.enviar(segunda.p.id, { versao: r2.versao }, gestor),
          503,
        );
        const incerto = await service.obter(segunda.p.id, gestor);
        check(
          incerto.status === 'INCERTO' &&
            (
              await tx.pdiPlano.findUniqueOrThrow({
                where: { id: segunda.p.id },
              })
            ).status === 'ABERTO',
          'Timeout preserva proposta e PDI aberto',
        );
        await negar(
          () =>
            service.enviar(segunda.p.id, { versao: incerto.versao }, gestor),
          409,
        );
        await negar(
          () =>
            service.salvar(
              segunda.p.id,
              { versao: incerto.versao, dados: dados() },
              gestor,
            ),
          409,
        );
        await negar(
          () =>
            op.cancelar(
              segunda.p.id,
              { motivo: 'Não deve cancelar pedido em confirmação' },
              td,
            ),
          409,
        );
        await negar(
          () =>
            op.concluirEtapa(
              segunda.p.id,
              9,
              {
                decisaoPromocao: 'NAO_SOLICITAR',
                justificativa: 'Não deve ignorar pedido',
              },
              gestor,
            ),
          409,
        );
        check(
          fake.calls.length === 2,
          'Envio incerto nunca é repetido automaticamente',
        );
        await negar(
          () =>
            service.consultar(segunda.p.id, { instanciaId: 900001 }, gestor),
          400,
        );
        const confirmado = await service.consultar(
          segunda.p.id,
          { instanciaId: 900002 },
          td,
        );
        check(
          confirmado.status === 'ENVIADO' && confirmado.instanciaId === 900002,
          'Reconciliação confirma processo, solicitante e referência do PDI',
        );
        check(fake.calls.length === 2, 'Reconciliação não cria solicitação');

        const terceira = await criar();
        fake.mode = 'ok';
        const r3 = await service.salvar(
          terceira.p.id,
          { versao: 0, dados: dados() },
          gestor,
        );
        fake.mode = 'semPermissao';
        await negar(
          () => service.enviar(terceira.p.id, { versao: r3.versao }, gestor),
          503,
        );
        check(
          (await service.obter(terceira.p.id, gestor)).status === 'FALHA' &&
            fake.calls.length === 2,
          'Sem permissão, não usa a identidade da integração e não faz POST',
        );
        fake.mode = 'ok';
        const revisada = await service.salvar(
          terceira.p.id,
          {
            versao: (await service.obter(terceira.p.id, gestor)).versao,
            dados: dados(),
          },
          gestor,
        );
        check(
          (
            await service.enviar(
              terceira.p.id,
              { versao: revisada.versao },
              gestor,
            )
          ).status === 'ENVIADO',
          'Recusa conhecida permite revisão e envio posterior',
        );
        const tokens = await tx.pdiPromocaoZeev.findMany({
          where: { gestorUsuario: gestor.sam },
        });
        check(
          !JSON.stringify(tokens).includes('SOMENTE_TOKEN_FICTICIO'),
          'Nenhum token personificado é persistido',
        );
        throw rollback;
      },
      { timeout: 90000 },
    );
  } catch (e) {
    if (e !== rollback) throw e;
  } finally {
    await prisma.$disconnect();
  }
  console.log(
    `Promoção Zeev: ${count} verificações de identidade, protocolo, bloqueio de duplicidade, falha, timeout e reconciliação aprovadas; banco revertido; nenhuma chamada externa.`,
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
