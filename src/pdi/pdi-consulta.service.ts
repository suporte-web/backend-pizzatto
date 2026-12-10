import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { pendenciasSuperior, superiorAtual } from './pdi-superior';

const linhaAndamento = {
  id: true,
  modalidade: true,
  status: true,
  objetivo: true,
  dataPrevistaFinalizacao: true,
  createdAt: true,
  encerradoEm: true,
  anteriorId: true,
  colaborador: { select: { id: true, nome: true, gestorNome: true } },
  etapas: {
    orderBy: { numero: 'asc' },
    select: {
      numero: true,
      titulo: true,
      responsavel: true,
      status: true,
      iniciadaEm: true,
      concluidaEm: true,
    },
  },
} satisfies Prisma.PdiPlanoSelect;

@Injectable()
export class PdiConsultaService {
  constructor(private readonly prisma: PrismaService) {}

  private identidade(user: any) {
    const sam =
      typeof user?.sam === 'string' ? user.sam.trim().toLowerCase() : '';
    const guid =
      typeof user?.adObjectGuid === 'string' ? user.adObjectGuid.trim() : '';
    if (!sam || !guid)
      throw new UnauthorizedException('Usuário autenticado não identificado.');
    return {
      sam,
      guid,
      td: Array.isArray(user?.roles) && user.roles.includes('PDI_TD'),
    };
  }

  private proprio(guid: string): Prisma.PdiPlanoWhereInput {
    return {
      colaborador: {
        is: {
          ativo: true,
          adObjectGuid: { equals: guid, mode: 'insensitive' },
        },
      },
    };
  }

  private equipe(sam: string, guid: string): Prisma.PdiPlanoWhereInput {
    // Inclui encerrados, mas somente enquanto o vínculo atual de gestor existir.
    // Snapshot da abertura e user.manager do JWT nunca concedem acesso.
    return {
      colaborador: {
        is: {
          ativo: true,
          gestorUsuario: { equals: sam, mode: 'insensitive' },
          NOT: { adObjectGuid: { equals: guid, mode: 'insensitive' } },
        },
      },
    };
  }

  async listar(query: any, user: any) {
    const actor = this.identidade(user);
    const page = Number(query?.page ?? 1),
      limit = Number(query?.limit ?? 20);
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new BadRequestException('Paginação inválida.');
    const visualizacao = query?.visualizacao || 'MEUS';
    let acesso: Prisma.PdiPlanoWhereInput;
    if (visualizacao === 'MEUS') acesso = this.proprio(actor.guid);
    else if (visualizacao === 'EQUIPE')
      acesso = this.equipe(actor.sam, actor.guid);
    else if (visualizacao === 'APROVACOES')
      acesso = await pendenciasSuperior(this.prisma, actor);
    else if (visualizacao === 'TODOS') {
      if (!actor.td)
        throw new ForbiddenException(
          'A visão global do PDI é exclusiva de T&D.',
        );
      acesso = {};
    } else throw new BadRequestException('Visualização inválida.');
    const status = query?.status;
    if (
      status &&
      !['ABERTO', 'CONCLUIDO', 'REPROVADO', 'CANCELADO'].includes(status)
    )
      throw new BadRequestException('Status inválido.');
    const where: Prisma.PdiPlanoWhereInput = {
      AND: [acesso, ...(status ? [{ status }] : [])],
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.pdiPlano.findMany({
        where,
        select: linhaAndamento,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.pdiPlano.count({ where }),
    ]);
    return {
      data,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async detalhar(id: string, user: any) {
    const actor = this.identidade(user);
    const aprovacao = await pendenciasSuperior(this.prisma, actor);
    const acesso = actor.td
      ? {}
      : {
          OR: [
            this.proprio(actor.guid),
            this.equipe(actor.sam, actor.guid),
            aprovacao,
          ],
        };
    const registro = await this.prisma.pdiPlano.findFirst({
      where: { id, AND: [acesso] },
      select: {
        id: true,
        superiorManualId: true,
        superiorManualGestorUsuario: true,
        colaborador: { select: { gestorUsuario: true, adObjectGuid: true } },
      },
    });
    if (!registro) throw new NotFoundException('PDI não encontrado.');
    if (
      !actor.td &&
      (registro.colaborador.adObjectGuid.toLowerCase() ===
        actor.guid.toLowerCase() ||
        registro.colaborador.gestorUsuario?.trim().toLowerCase() !== actor.sam)
    ) {
      const abertura =
        registro.colaborador.adObjectGuid.toLowerCase() !==
        actor.guid.toLowerCase()
          ? await this.prisma.pdiPlano.findFirst({
              where: { id, AND: [aprovacao] },
              select: {
                ...linhaAndamento,
                justificativa: true,
                cargoPretendido: true,
                colaboradorNomeAbertura: true,
                cargoAbertura: true,
                departamentoAbertura: true,
                regional: true,
                cidade: true,
              },
            })
          : null;
      if (
        abertura &&
        (await superiorAtual(
          this.prisma,
          { ativo: true, ...registro.colaborador },
          actor,
          false,
          registro,
        ))
      )
        return {
          ...abertura,
          permissoes: { gestor: false, td: false, aprovador: true },
        };
      const plano = await this.prisma.pdiPlano.findFirst({
        where: { id, AND: [this.proprio(actor.guid)] },
        select: linhaAndamento,
      });
      if (!plano) throw new NotFoundException('PDI não encontrado.');
      return { ...plano, permissoes: { gestor: false, td: false } };
    }
    // Revalida o vínculo na consulta detalhada para não liberar dados após uma troca concorrente.
    const plano = await this.prisma.pdiPlano.findFirst({
      where: { id, AND: [actor.td ? {} : this.equipe(actor.sam, actor.guid)] },
      include: {
        colaborador: {
          select: {
            nome: true,
            usuario: true,
            empresa: true,
            gestorUsuario: true,
            gestorNome: true,
            ativo: true,
            adObjectGuid: true,
          },
        },
        replanejamento: { select: { id: true } },
        promocaoZeev: {
          select: {
            id: true,
            status: true,
            instanciaId: true,
            enviadoEm: true,
            gestorNome: true,
            situacaoZeev: true,
            consultadoEm: true,
          },
        },
        etapas: { orderBy: { numero: 'asc' } },
        acoes: { orderBy: { createdAt: 'asc' } },
        acompanhamentos: { orderBy: { dataConversa: 'desc' } },
        avaliacoes: {
          include: {
            respostas: true,
            questionario: {
              include: {
                perguntas: {
                  include: { alternativas: true },
                  orderBy: { ordem: 'asc' },
                },
              },
            },
          },
        },
        pareceres: { orderBy: { createdAt: 'desc' } },
        historicos: { orderBy: { createdAt: 'asc' } },
        anexos: {
          select: {
            id: true,
            nomeOriginal: true,
            mimeType: true,
            tamanhoBytes: true,
            descricao: true,
            createdAt: true,
          },
        },
      },
    });
    if (!plano) throw new NotFoundException('PDI não encontrado.');
    const pendente = plano.etapas.some(
      (e) =>
        e.numero === 1 &&
        e.responsavel === 'SUPERIOR' &&
        e.status === 'EM_ANDAMENTO',
    );
    const superior = pendente
      ? await superiorAtual(
          this.prisma,
          plano.colaborador,
          undefined,
          false,
          plano,
        )
      : null;
    return {
      ...plano,
      superiorAbertura: superior,
      permissoes: {
        aprovador: !!(
          pendente &&
          (await superiorAtual(
            this.prisma,
            plano.colaborador,
            actor,
            false,
            plano,
          ))
        ),
        gestor:
          plano.colaborador.ativo &&
          plano.colaborador.gestorUsuario?.trim().toLowerCase() === actor.sam &&
          plano.colaborador.adObjectGuid.toLowerCase() !==
            actor.guid.toLowerCase(),
        td: actor.td,
      },
    };
  }

  async acesso(id: string, user: any) {
    const actor = this.identidade(user);
    const aprovacao = await pendenciasSuperior(this.prisma, actor);
    const plano = await this.prisma.pdiPlano.findFirst({
      where: {
        id,
        AND: [
          actor.td
            ? {}
            : {
                OR: [
                  this.proprio(actor.guid),
                  this.equipe(actor.sam, actor.guid),
                  aprovacao,
                ],
              },
        ],
      },
      select: {
        status: true,
        superiorManualId: true,
        superiorManualGestorUsuario: true,
        colaborador: {
          select: { adObjectGuid: true, gestorUsuario: true, ativo: true },
        },
        etapas: {
          where: { status: 'EM_ANDAMENTO' },
          select: { numero: true, responsavel: true },
          take: 1,
        },
      },
    });
    if (!plano) throw new NotFoundException('PDI não encontrado.');
    return {
      status: plano.status,
      etapaAtual: plano.etapas[0]?.numero,
      permissoes: {
        td: actor.td,
        aprovador:
          plano.etapas[0]?.numero === 1 &&
          plano.etapas[0]?.responsavel === 'SUPERIOR' &&
          !!(await superiorAtual(
            this.prisma,
            plano.colaborador,
            actor,
            false,
            plano,
          )),
        gestor:
          plano.colaborador.ativo &&
          plano.colaborador.gestorUsuario?.trim().toLowerCase() === actor.sam &&
          plano.colaborador.adObjectGuid.toLowerCase() !==
            actor.guid.toLowerCase(),
      },
    };
  }
}
