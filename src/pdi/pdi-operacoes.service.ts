import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PdiTransacaoService } from './pdi-transacao.service';
import { opcoesPlanoAcao, referenciaCultural } from './pdi-plano-acao';
import {
  dataPdi,
  escolha,
  etapasPdi,
  identidadePdi,
  instrumentos,
  modalidades,
  texto,
  uuid,
} from './pdi-regras';

@Injectable()
export class PdiOperacoesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transacao: PdiTransacaoService,
  ) {}

  opcoesPlanoAcao(user: any) {
    identidadePdi(user);
    return opcoesPlanoAcao;
  }

  async previsaoFinalizacao(id: string, body: any, user: any) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(plano, actor, gestor, [4], 'GESTOR');
        const previsao = dataPdi(
          body?.dataPrevistaFinalizacao,
          'Data prevista de finalização do PDI',
        );
        if (
          previsao.toISOString().slice(0, 10) <
          plano.createdAt.toISOString().slice(0, 10)
        )
          throw new BadRequestException(
            'A previsão não pode ser anterior à abertura do PDI.',
          );
        if (
          await tx.pdiAcao.count({
            where: {
              pdiId: id,
              status: { not: 'CANCELADA' },
              prazo: { gt: previsao },
            },
          })
        )
          throw new BadRequestException(
            'Existem ações com prazo posterior à previsão de finalização. Ajuste as ações ou a previsão.',
          );
        await tx.pdiPlano.update({
          where: { id },
          data: {
            dataPrevistaFinalizacao: previsao,
            previsaoDefinidaPorUsuario: actor.sam,
            previsaoDefinidaEm: new Date(),
          },
        });
        await this.transacao.historico(
          tx,
          id,
          actor,
          'PREVISAO_FINALIZACAO_DEFINIDA',
          'Gestor definiu a data prevista de finalização do PDI.',
          { dataPrevistaFinalizacao: body.dataPrevistaFinalizacao },
          {
            dataPrevistaFinalizacao:
              plano.dataPrevistaFinalizacao?.toISOString().slice(0, 10) ?? null,
          },
        );
        return { message: 'Previsão de finalização salva.' };
      },
    );
  }

  async equipe(query: any, user: any) {
    const actor = identidadePdi(user);
    const pesquisa = texto(query?.pesquisa, 'Pesquisa', false, 150);
    const where = {
      ativo: true,
      gestorUsuario: { equals: actor.sam, mode: 'insensitive' as const },
      NOT: {
        adObjectGuid: { equals: actor.guid, mode: 'insensitive' as const },
      },
      ...(pesquisa
        ? { nome: { contains: pesquisa, mode: 'insensitive' as const } }
        : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.usuarioChat.findMany({
        where,
        take: 50,
        orderBy: [{ nome: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          nome: true,
          cargo: true,
          departamento: true,
          empresa: true,
        },
      }),
      this.prisma.usuarioChat.count({ where }),
    ]);
    return { data, total };
  }

  async abrir(body: any, user: any) {
    const actor = identidadePdi(user);
    const colaboradorId = uuid(body?.colaboradorId, 'Colaborador');
    const modalidade = escolha(body?.modalidade, modalidades, 'Modalidade');
    const objetivo = texto(body?.objetivo, 'Objetivo');
    const justificativa = texto(body?.justificativa, 'Justificativa');
    const cargoPretendido =
      texto(
        body?.cargoPretendido,
        'Cargo pretendido',
        modalidade !== 'TECNICO_CARGO_ATUAL',
        200,
      ) || null;
    const anteriorId = body?.anteriorId
      ? uuid(body.anteriorId, 'PDI anterior')
      : null;
    const motivoReplanejamento =
      texto(
        body?.motivoReplanejamento,
        'Motivo do replanejamento',
        !!anteriorId,
      ) || null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM public."UsuarioChat" WHERE id=${colaboradorId}::uuid FOR SHARE`;
        const colaborador = await tx.usuarioChat.findUnique({
          where: { id: colaboradorId },
        });
        if (
          !colaborador ||
          !colaborador.ativo ||
          colaborador.gestorUsuario?.trim().toLowerCase() !== actor.sam ||
          colaborador.adObjectGuid.toLowerCase() === actor.guid.toLowerCase()
        )
          throw new ForbiddenException(
            'Somente o gestor atual pode abrir um PDI para este colaborador.',
          );
        if (anteriorId) {
          await tx.$queryRaw`SELECT id FROM pdi."PdiPlano" WHERE id=${anteriorId}::uuid FOR UPDATE`;
          const anterior = await tx.pdiPlano.findUnique({
            where: { id: anteriorId },
            include: { replanejamento: { select: { id: true } } },
          });
          if (
            !anterior ||
            anterior.colaboradorId !== colaboradorId ||
            !anterior.encerradoEm ||
            anterior.replanejamento
          )
            throw new ConflictException(
              'O PDI anterior deve estar encerrado e sem replanejamento vinculado.',
            );
        }
        const now = new Date();
        const plano = await tx.pdiPlano.create({
          data: {
            colaboradorId,
            modalidade,
            objetivo,
            justificativa,
            cargoPretendido,
            anteriorId,
            motivoReplanejamento,
            colaboradorNomeAbertura: colaborador.nome,
            cargoAbertura: colaborador.cargo,
            departamentoAbertura: colaborador.departamento,
            empresaAbertura: colaborador.empresa,
            gestorUsuarioAbertura: colaborador.gestorUsuario,
            gestorNomeAbertura: colaborador.gestorNome,
            gestorEmailAbertura: colaborador.gestorEmail,
            regional: texto(body?.regional, 'Regional', false, 200) || null,
            cidade: texto(body?.cidade, 'Cidade', false, 200) || null,
            criadoPorUsuario: actor.sam,
          },
        });
        await tx.pdiEtapa.createMany({
          data: etapasPdi.map(([titulo, responsavel], index) => {
            const numero = index + 1;
            const status =
              numero === 1
                ? ('EM_ANDAMENTO' as const)
                : modalidade === 'TECNICO_CARGO_ATUAL' && numero >= 8
                  ? ('NAO_APLICAVEL' as const)
                  : ('PENDENTE' as const);
            return {
              pdiId: plano.id,
              numero,
              titulo,
              responsavel,
              status,
              iniciadaEm: numero === 1 ? now : null,
              concluidaEm: null,
              atualizadaPor: numero === 1 ? actor.sam : null,
            };
          }),
        });
        await this.transacao.historico(
          tx,
          plano.id,
          actor,
          anteriorId ? 'REPLANEJAMENTO' : 'ABERTURA',
          anteriorId
            ? 'Novo PDI aberto a partir de processo encerrado.'
            : 'PDI aberto pelo gestor atual.',
          {
            modalidade,
            ...(anteriorId ? { anteriorId, motivoReplanejamento } : {}),
          },
        );
        return { id: plano.id };
      });
    } catch (error) {
      if (error?.code === 'P2002')
        throw new ConflictException(
          'Já existe um PDI aberto para este colaborador ou um replanejamento para essa origem.',
        );
      throw error;
    }
  }

  async superioresDisponiveis(id: string, query: any, user: any) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(plano, actor, gestor, [1], 'AMBOS');
        const pesquisa = texto(query?.pesquisa, 'Pesquisa', false, 150);
        if (pesquisa.length < 2) return [];
        return tx.usuarioChat.findMany({
          where: {
            ativo: true,
            AND: [
              {
                NOT: {
                  adObjectGuid: {
                    equals: plano.colaborador.adObjectGuid,
                    mode: 'insensitive',
                  },
                },
              },
              ...(plano.colaborador.gestorUsuario
                ? [
                    {
                      NOT: {
                        usuario: {
                          equals: plano.colaborador.gestorUsuario,
                          mode: 'insensitive' as const,
                        },
                      },
                    },
                  ]
                : []),
              {
                OR: [
                  { nome: { contains: pesquisa, mode: 'insensitive' } },
                  { usuario: { contains: pesquisa, mode: 'insensitive' } },
                ],
              },
            ],
          },
          take: 30,
          orderBy: [{ nome: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            nome: true,
            usuario: true,
            cargo: true,
            empresa: true,
          },
        });
      },
    );
  }

  async indicarSuperior(id: string, body: any, user: any) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(plano, actor, gestor, [1], 'AMBOS');
        if (
          plano.etapas.find((e) => e.numero === 1)?.responsavel !== 'SUPERIOR'
        )
          throw new ConflictException(
            'Esta solicitação não está aguardando aprovação de abertura.',
          );
        const motivo = texto(body?.motivo, 'Motivo da indicação');
        if (body?.superiorId === undefined)
          throw new BadRequestException(
            'Informe o superior ou selecione a hierarquia do AD.',
          );
        const superiorId =
          body.superiorId === null ? null : uuid(body.superiorId, 'Superior');
        if (superiorId) {
          if (!plano.colaborador.ativo || !plano.colaborador.gestorUsuario)
            throw new ConflictException(
              'Defina primeiro o gestor atual do colaborador.',
            );
          const superior = await tx.usuarioChat.findUnique({
            where: { id: superiorId },
          });
          if (
            !superior?.ativo ||
            superior.adObjectGuid.toLowerCase() ===
              plano.colaborador.adObjectGuid.toLowerCase() ||
            superior.usuario.trim().toLowerCase() ===
              plano.colaborador.gestorUsuario.trim().toLowerCase()
          )
            throw new BadRequestException(
              'Selecione uma conta ativa diferente do colaborador e do gestor responsável.',
            );
        }
        const data = {
          superiorManualId: superiorId,
          superiorManualGestorUsuario: superiorId
            ? plano.colaborador.gestorUsuario
            : null,
        };
        await tx.pdiPlano.update({ where: { id }, data });
        await this.transacao.historico(
          tx,
          id,
          actor,
          'SUPERIOR_INDICADO',
          superiorId
            ? 'Superior indicado manualmente para a aprovação desta abertura.'
            : 'Indicação manual removida; aprovação volta à hierarquia do AD.',
          { ...data, motivo },
          {
            superiorManualId: plano.superiorManualId,
            superiorManualGestorUsuario: plano.superiorManualGestorUsuario,
          },
        );
        return { message: 'Superior da aprovação atualizado.' };
      },
    );
  }

  async aprovarAbertura(id: string, body: any, user: any) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, _gestor, aprovador) => {
        if (!aprovador)
          throw new ForbiddenException(
            'Somente o superior atual do gestor pode decidir sobre a abertura.',
          );
        const etapa = plano.etapas.find((e) => e.numero === 1);
        if (
          etapa?.status !== 'EM_ANDAMENTO' ||
          etapa.responsavel !== 'SUPERIOR'
        )
          throw new ConflictException(
            'A abertura não está aguardando aprovação do superior.',
          );
        const decisao = escolha(
          body?.decisao,
          ['APROVADO', 'REPROVADO'] as const,
          'Decisão',
        );
        const justificativa = texto(
          body?.justificativa,
          'Justificativa da decisão',
        );
        await this.transacao.avancar(tx, plano, 1, actor, {
          decisao,
          justificativa,
          gestorUsuario: plano.colaborador.gestorUsuario,
        });
        if (decisao === 'REPROVADO') {
          await tx.pdiEtapa.updateMany({
            where: { pdiId: id, status: { in: ['PENDENTE', 'EM_ANDAMENTO'] } },
            data: {
              status: 'NAO_APLICAVEL',
              iniciadaEm: null,
              atualizadaPor: actor.sam,
            },
          });
          await tx.pdiPlano.update({
            where: { id },
            data: {
              status: 'REPROVADO',
              encerradoEm: new Date(),
              motivoEncerramento: justificativa,
            },
          });
        }
        await this.transacao.historico(
          tx,
          id,
          actor,
          'APROVACAO_SUPERIOR',
          decisao === 'APROVADO'
            ? 'Abertura aprovada pelo superior do gestor e liberada para T&D.'
            : 'Abertura reprovada pelo superior do gestor. PDI encerrado.',
          {
            decisao,
            justificativa,
            gestorUsuario: plano.colaborador.gestorUsuario,
          },
        );
        return {
          message:
            decisao === 'APROVADO'
              ? 'Abertura aprovada e encaminhada para T&D.'
              : 'Abertura reprovada. PDI encerrado.',
        };
      },
      true,
    );
  }

  async analisar(id: string, body: any, user: any) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(plano, actor, gestor, [2], 'TD');
        const modalidade = escolha(body?.modalidade, modalidades, 'Modalidade');
        const cargoPretendido =
          texto(
            body?.cargoPretendido,
            'Cargo pretendido',
            modalidade !== 'TECNICO_CARGO_ATUAL',
            200,
          ) || null;
        if (!plano.colaborador.gestorUsuario)
          throw new ConflictException(
            'Colaborador sem gestor atual definido no AD.',
          );
        if (
          !Array.isArray(body?.questionarios) ||
          body.questionarios.length > 4
        )
          throw new BadRequestException(
            'Selecione os questionários da modalidade.',
          );
        const ids = body.questionarios.map((value: unknown) =>
          uuid(value, 'Questionário'),
        );
        const questionarios = await tx.pdiQuestionario.findMany({
          where: { id: { in: ids }, publicadoEm: { not: null } },
        });
        const tipos = instrumentos(modalidade);
        if (
          new Set(ids).size !== ids.length ||
          questionarios.length !== tipos.length ||
          tipos.some(
            (tipo) => questionarios.filter((q) => q.tipo === tipo).length !== 1,
          )
        )
          throw new BadRequestException(
            'Selecione uma versão publicada de cada avaliação exigida pela modalidade.',
          );
        await tx.pdiPlano.update({
          where: { id },
          data: {
            modalidade,
            cargoPretendido,
          },
        });
        await tx.pdiEtapa.updateMany({
          where: { pdiId: id, numero: { gte: 8 } },
          data: {
            status:
              modalidade === 'TECNICO_CARGO_ATUAL'
                ? 'NAO_APLICAVEL'
                : 'PENDENTE',
          },
        });
        await tx.pdiAvaliacao.createMany({
          data: questionarios.map((q) => ({
            pdiId: id,
            questionarioId: q.id,
            tipo: q.tipo,
            momento: 'INICIAL',
            responsavelUsuario: plano.colaborador.gestorUsuario!,
          })),
        });
        await this.transacao.avancar(tx, plano, 2, actor, {
          modalidade,
          questionarios: ids,
        });
        return {
          message:
            'Análise concluída. Avaliações iniciais liberadas para o gestor.',
        };
      },
    );
  }

  async acao(id: string, acaoId: string | undefined, body: any, user: any) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        const etapa = this.transacao.exigirEtapa(
          plano,
          actor,
          gestor,
          [4, 6],
          'AMBOS',
        );
        if (etapa.numero === 6 && !gestor)
          throw new ForbiddenException(
            'O acompanhamento das ações cabe ao gestor atual.',
          );
        const anterior = acaoId
          ? await tx.pdiAcao.findFirst({ where: { id: acaoId, pdiId: id } })
          : null;
        if (acaoId && !anterior)
          throw new NotFoundException('Ação não encontrada neste PDI.');
        if (!acaoId && etapa.numero !== 4)
          throw new ConflictException(
            'Novas ações devem ser definidas na elaboração do plano.',
          );
        const status = escolha(
          body?.status || anterior?.status || 'PENDENTE',
          ['PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA', 'CANCELADA'] as const,
          'Situação',
        );
        const progresso = {
          status,
          concluidaEm:
            status === 'CONCLUIDA' ? anterior?.concluidaEm || new Date() : null,
          atualizadoPorUsuario: actor.sam,
        };
        let dados: any = progresso;
        if (etapa.numero === 4) {
          const prazo = dataPdi(body?.prazo, 'Prazo da ação');
          const prazoInicial = dataPdi(
            body?.prazoInicial,
            'Prazo inicial da ação',
          );
          if (prazoInicial > prazo)
            throw new BadRequestException(
              'O prazo inicial deve ser anterior ou igual ao prazo final da ação.',
            );
          if (
            plano.dataPrevistaFinalizacao &&
            prazo > plano.dataPrevistaFinalizacao
          )
            throw new BadRequestException(
              'A ação deve respeitar a data prevista de finalização do PDI.',
            );
          dados = {
            ...progresso,
            titulo: texto(body?.titulo, 'Ação', true, 250),
            descricao: texto(body?.descricao, 'Descrição', false) || null,
            competencia: referenciaCultural(body?.competencia, 'competencias'),
            principio: referenciaCultural(body?.principio, 'principios'),
            pontoMelhoria: texto(body?.pontoMelhoria, 'Ponto de melhoria'),
            meta: texto(body?.meta, 'Meta / resultado a atingir'),
            prazoInicial,
            alavancaDesenvolvimento:
              texto(
                body?.alavancaDesenvolvimento,
                'Alavanca de desenvolvimento',
                false,
              ) || null,
            pontosAtencao:
              texto(body?.pontosAtencao, 'Pontos de atenção', false) || null,
            recursos: texto(body?.recursos, 'Recursos', false) || null,
            resultadoEsperado:
              texto(body?.resultadoEsperado, 'Resultado esperado', false) ||
              null,
            responsavelNome: texto(
              body?.responsavelNome,
              'Responsável',
              true,
              250,
            ),
            prazo,
          };
        }
        const acao = acaoId
          ? await tx.pdiAcao.update({ where: { id: acaoId }, data: dados })
          : await tx.pdiAcao.create({
              data: { ...dados, pdiId: id, criadoPorUsuario: actor.sam },
            });
        await this.transacao.historico(
          tx,
          id,
          actor,
          'ACAO_ATUALIZADA',
          acaoId ? 'Ação atualizada.' : 'Ação incluída no formulário.',
          {
            acaoId: acao.id,
            titulo: acao.titulo,
            status: acao.status,
            competencia: acao.competencia,
            principio: acao.principio,
            pontoMelhoria: acao.pontoMelhoria,
            meta: acao.meta,
            prazoInicial: acao.prazoInicial?.toISOString() ?? null,
            prazo: acao.prazo?.toISOString() ?? null,
            descricao: acao.descricao,
            resultadoEsperado: acao.resultadoEsperado,
            responsavelNome: acao.responsavelNome,
            alavancaDesenvolvimento: acao.alavancaDesenvolvimento,
            pontosAtencao: acao.pontosAtencao,
            recursos: acao.recursos,
          },
          anterior
            ? {
                titulo: anterior.titulo,
                status: anterior.status,
                competencia: anterior.competencia,
                principio: anterior.principio,
                pontoMelhoria: anterior.pontoMelhoria,
                meta: anterior.meta,
                prazoInicial: anterior.prazoInicial?.toISOString() ?? null,
                prazo: anterior.prazo?.toISOString() ?? null,
                descricao: anterior.descricao,
                resultadoEsperado: anterior.resultadoEsperado,
                responsavelNome: anterior.responsavelNome,
                alavancaDesenvolvimento: anterior.alavancaDesenvolvimento,
                pontosAtencao: anterior.pontosAtencao,
                recursos: anterior.recursos,
              }
            : undefined,
        );
        return acao;
      },
    );
  }

  async acompanhamento(id: string, body: any, user: any) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(plano, actor, gestor, [6], 'GESTOR');
        const dataConversa = dataPdi(body?.dataConversa, 'Data da conversa');
        if (dataConversa.getTime() > Date.now())
          throw new BadRequestException('Registre uma conversa já realizada.');
        const acaoId = body?.acaoId ? uuid(body.acaoId, 'Ação') : null;
        if (
          acaoId &&
          !(await tx.pdiAcao.findFirst({
            where: { id: acaoId, pdiId: id },
            select: { id: true },
          }))
        )
          throw new BadRequestException('A ação deve pertencer a este PDI.');
        const result = await tx.pdiAcompanhamento.create({
          data: {
            pdiId: id,
            acaoId,
            dataConversa,
            feedback: texto(body?.feedback, 'Feedback'),
            evolucaoObservada:
              texto(body?.evolucaoObservada, 'Evolução', false) || null,
            pendencias: texto(body?.pendencias, 'Pendências', false) || null,
            consideracoes:
              texto(body?.consideracoes, 'Considerações', false) || null,
            registradoPorUsuario: actor.sam,
          },
        });
        await this.transacao.historico(
          tx,
          id,
          actor,
          'ACOMPANHAMENTO',
          'Conversa de acompanhamento registrada.',
          { acompanhamentoId: result.id, dataConversa: body.dataConversa },
        );
        return result;
      },
    );
  }

  async concluirEtapa(id: string, numero: number, body: any, user: any) {
    if (![4, 5, 6, 8, 9].includes(numero))
      throw new BadRequestException(
        'Esta etapa é concluída por sua operação específica.',
      );
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(
          plano,
          actor,
          gestor,
          [numero],
          numero === 8 ? 'TD' : numero === 4 ? 'AMBOS' : 'GESTOR',
        );
        if (numero === 4) {
          if (!plano.dataPrevistaFinalizacao)
            throw new BadRequestException(
              'O gestor deve preencher a data prevista de finalização do PDI antes de concluir o plano de ação.',
            );
          const acoes = await tx.pdiAcao.findMany({
            where: { pdiId: id, status: { not: 'CANCELADA' } },
          });
          if (
            !acoes.length ||
            acoes.some(
              (a) =>
                !a.prazo ||
                !a.prazoInicial ||
                !a.responsavelNome ||
                !a.meta ||
                !a.pontoMelhoria ||
                !opcoesPlanoAcao.competencias.includes(a.competencia || '') ||
                !opcoesPlanoAcao.principios.includes(a.principio || '') ||
                a.prazo > plano.dataPrevistaFinalizacao!,
            )
          )
            throw new BadRequestException(
              'Complete o ponto de melhoria, meta, competência, princípio, responsável e prazos de todas as ações antes de apresentar o plano.',
            );
          await this.transacao.avancar(tx, plano, numero, actor);
        } else if (numero === 5) {
          const data = dataPdi(body?.dataApresentacao, 'Data da apresentação');
          if (data.getTime() > Date.now())
            throw new BadRequestException(
              'Registre uma apresentação já realizada.',
            );
          await this.transacao.avancar(tx, plano, numero, actor, {
            dataApresentacao: body.dataApresentacao,
            participantes: texto(body?.participantes, 'Participantes'),
            compromissos: texto(body?.compromissos, 'Compromissos assumidos'),
            consideracoes: texto(body?.consideracoes, 'Considerações', false),
          });
        } else if (numero === 6) {
          if (!(await tx.pdiAcompanhamento.count({ where: { pdiId: id } })))
            throw new BadRequestException(
              'Registre ao menos uma conversa de acompanhamento.',
            );
          const consideracoes = texto(
            body?.consideracoesFinais,
            'Considerações finais do gestor',
          );
          const iniciais = await tx.pdiAvaliacao.findMany({
            where: { pdiId: id, momento: 'INICIAL', status: 'CONCLUIDA' },
          });
          if (iniciais.length !== instrumentos(plano.modalidade).length)
            throw new ConflictException(
              'As avaliações iniciais precisam estar concluídas.',
            );
          await tx.pdiAvaliacao.createMany({
            data: iniciais.map((a) => ({
              pdiId: id,
              questionarioId: a.questionarioId,
              tipo: a.tipo,
              momento: 'FINAL',
              avaliacaoInicialId: a.id,
              responsavelUsuario: actor.sam,
            })),
          });
          await this.transacao.avancar(tx, plano, numero, actor, {
            consideracoesFinais: consideracoes,
          });
        } else if (numero === 8) {
          const decisao = escolha(
            body?.decisao,
            ['APROVADO', 'REPROVADO', 'REPLANEJAR'] as const,
            'Parecer',
          );
          const justificativa = texto(
            body?.justificativa,
            'Justificativa do parecer',
          );
          await tx.pdiParecer.create({
            data: {
              pdiId: id,
              decisao,
              justificativa,
              competenciasDesenvolvidas:
                texto(body?.competenciasDesenvolvidas, 'Competências', false) ||
                null,
              recomendacoes:
                texto(body?.recomendacoes, 'Recomendações', false) || null,
              registradoPorUsuario: actor.sam,
            },
          });
          await this.transacao.avancar(tx, plano, numero, actor, {
            decisao,
            justificativa,
          });
          if (decisao !== 'APROVADO') {
            await tx.pdiEtapa.update({
              where: { pdiId_numero: { pdiId: id, numero: 9 } },
              data: { status: 'NAO_APLICAVEL', iniciadaEm: null },
            });
            await tx.pdiPlano.update({
              where: { id },
              data: {
                status: 'REPROVADO',
                encerradoEm: new Date(),
                motivoEncerramento: justificativa,
              },
            });
            await this.transacao.historico(
              tx,
              id,
              actor,
              'ENCERRAMENTO',
              decisao === 'REPLANEJAR'
                ? 'PDI encerrado com recomendação de novo ciclo.'
                : 'PDI encerrado com reprovação.',
              { decisao, justificativa },
            );
          }
        } else {
          const decisaoPromocao = escolha(
            body?.decisaoPromocao,
            ['SOLICITAR', 'NAO_SOLICITAR'] as const,
            'Decisão sobre promoção',
          );
          if (decisaoPromocao === 'SOLICITAR')
            throw new BadRequestException(
              'Prepare e envie a proposta pelo formulário de promoção para registrar o gestor como solicitante no Zeev.',
            );
          const promocao = await tx.pdiPromocaoZeev.findUnique({
            where: { pdiId: id },
            select: { status: true },
          });
          if (
            promocao &&
            ['ENVIANDO', 'INCERTO', 'ENVIADO'].includes(promocao.status)
          )
            throw new ConflictException(
              'Existe um envio de promoção em andamento ou confirmado. Consulte o protocolo antes de encerrar.',
            );
          const justificativa = texto(
            body?.justificativa,
            'Justificativa da decisão',
          );
          await this.transacao.avancar(tx, plano, numero, actor, {
            decisaoPromocao,
            justificativa,
            integracaoZeev: 'NAO_SOLICITADA',
          });
          await tx.pdiPlano.update({
            where: { id },
            data: {
              status: 'CONCLUIDO',
              encerradoEm: new Date(),
              motivoEncerramento: justificativa,
              decisaoPromocao,
              decisaoPromocaoEm: new Date(),
              decisaoPromocaoPorUsuario: actor.sam,
            },
          });
          await this.transacao.historico(
            tx,
            id,
            actor,
            'ENCERRAMENTO',
            'PDI concluído com a decisão do gestor de não solicitar promoção neste momento.',
            { decisaoPromocao, justificativa },
          );
        }
        return { message: 'Etapa registrada com sucesso.' };
      },
    );
  }

  async cancelar(id: string, body: any, user: any) {
    return this.transacao.executar(id, user, async (tx, plano, actor) => {
      if (!actor.td)
        throw new ForbiddenException('Cancelamento é exclusivo de T&D.');
      const motivo = texto(body?.motivo, 'Motivo do cancelamento');
      const promocao = await tx.pdiPromocaoZeev.findUnique({
        where: { pdiId: id },
        select: { status: true },
      });
      if (
        promocao &&
        ['ENVIANDO', 'INCERTO', 'ENVIADO'].includes(promocao.status)
      )
        throw new ConflictException(
          'A promoção está em envio ou confirmação no Zeev. Resolva o protocolo antes de cancelar o PDI.',
        );
      await tx.pdiPlano.update({
        where: { id },
        data: {
          status: 'CANCELADO',
          encerradoEm: new Date(),
          motivoEncerramento: motivo,
        },
      });
      await tx.pdiEtapa.updateMany({
        where: { pdiId: id, status: { in: ['PENDENTE', 'EM_ANDAMENTO'] } },
        data: { status: 'NAO_APLICAVEL', atualizadaPor: actor.sam },
      });
      await this.transacao.historico(
        tx,
        id,
        actor,
        'CANCELAMENTO',
        'PDI cancelado por T&D.',
        { motivo },
      );
      return { message: 'PDI cancelado.' };
    });
  }
}
