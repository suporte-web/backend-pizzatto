import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import {
  escolha,
  identidadePdi,
  texto,
  tiposQuestionario,
  uuid,
} from './pdi-regras';
import { calcularResultado, prepararRespostas } from './pdi-resultados';

const modeloCompleto = {
  perguntas: {
    orderBy: { ordem: 'asc' as const },
    include: { alternativas: { orderBy: { ordem: 'asc' as const } } },
  },
};

@Injectable()
export class PdiRegistrosService {
  constructor(private readonly prisma: PrismaService) {}

  async colaboradores(query: any, user: any) {
    const actor = identidadePdi(user);
    const pesquisa = texto(query?.pesquisa, 'Pesquisa', false, 150);
    return this.prisma.usuarioChat.findMany({
      where: {
        ativo: true,
        ...(query?.id ? { id: uuid(query.id, 'Colaborador') } : {}),
        ...(!actor.td
          ? {
              gestorUsuario: {
                equals: actor.sam,
                mode: 'insensitive' as const,
              },
              NOT: {
                adObjectGuid: {
                  equals: actor.guid,
                  mode: 'insensitive' as const,
                },
              },
            }
          : {}),
        ...(pesquisa
          ? { nome: { contains: pesquisa, mode: 'insensitive' as const } }
          : {}),
      },
      select: { id: true, nome: true, cargo: true, empresa: true },
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
      take: 50,
    });
  }

  private async autorizar(
    tx: Prisma.TransactionClient | PrismaService,
    colaboradorId: string,
    user: any,
    lock = false,
  ) {
    const actor = identidadePdi(user);
    if (lock)
      await tx.$queryRaw`SELECT id FROM public."UsuarioChat" WHERE id=${colaboradorId}::uuid FOR SHARE`;
    const colaborador = await tx.usuarioChat.findUnique({
      where: { id: colaboradorId },
    });
    if (
      !colaborador ||
      !colaborador.ativo ||
      (!actor.td &&
        (colaborador.gestorUsuario?.trim().toLowerCase() !== actor.sam ||
          colaborador.adObjectGuid.toLowerCase() === actor.guid.toLowerCase()))
    )
      throw new ForbiddenException(
        'Somente o gestor atual ou T&D podem acessar as avaliações deste colaborador.',
      );
    return actor;
  }

  async modelos(user: any) {
    const actor = identidadePdi(user);
    if (
      !actor.td &&
      !(await this.prisma.usuarioChat.count({
        where: {
          ativo: true,
          gestorUsuario: { equals: actor.sam, mode: 'insensitive' },
          NOT: { adObjectGuid: { equals: actor.guid, mode: 'insensitive' } },
        },
      }))
    )
      throw new ForbiddenException('Acesso exclusivo do gestor atual ou T&D.');
    return this.prisma.pdiQuestionario.findMany({
      where: { publicadoEm: { not: null } },
      include: modeloCompleto,
      orderBy: [{ tipo: 'asc' }, { versao: 'desc' }],
    });
  }

  async listar(query: any, user: any) {
    const colaboradorId = uuid(query?.colaboradorId, 'Colaborador');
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
    const tipo = query.tipo
      ? escolha(query.tipo, tiposQuestionario, 'Tipo')
      : undefined;
    return this.prisma.$transaction(async (tx) => {
      await this.autorizar(tx, colaboradorId, user, true);
      const where = { colaboradorId, ...(tipo ? { tipo } : {}) };
      const [data, total] = await Promise.all([
        tx.pdiRegistroAvaliacao.findMany({
          where,
          select: {
            id: true,
            tipo: true,
            concluidaEm: true,
            registradoPorUsuario: true,
            questionarioId: true,
            questionario: { select: { titulo: true, versao: true } },
            resultado: true,
          },
          orderBy: [{ concluidaEm: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        tx.pdiRegistroAvaliacao.count({ where }),
      ]);
      return {
        data,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    });
  }

  async detalhar(id: string, user: any) {
    return this.prisma.$transaction(async (tx) => {
      const ref = await tx.pdiRegistroAvaliacao.findUnique({
        where: { id },
        select: { colaboradorId: true },
      });
      if (!ref) throw new NotFoundException('Avaliação não encontrada.');
      await this.autorizar(tx, ref.colaboradorId, user, true);
      const registro = await tx.pdiRegistroAvaliacao.findUniqueOrThrow({
        where: { id },
        include: { questionario: { include: modeloCompleto } },
      });
      return { ...registro, status: 'CONCLUIDA' };
    });
  }

  async registrar(body: any, user: any, previa = false) {
    const colaboradorId = uuid(body?.colaboradorId, 'Colaborador');
    const questionarioId = uuid(body?.questionarioId, 'Questionário');
    return this.prisma.$transaction(async (tx) => {
      const actor = await this.autorizar(tx, colaboradorId, user, true);
      const questionario = await tx.pdiQuestionario.findUnique({
        where: { id: questionarioId },
        include: modeloCompleto,
      });
      if (!questionario?.publicadoEm)
        throw new ConflictException('Selecione uma versão publicada.');
      const respostas = prepararRespostas(
        questionario,
        body?.respostas,
        !previa,
      );
      const resultado = calcularResultado(questionario, respostas, !previa);
      if (previa) return { resultado };
      return tx.pdiRegistroAvaliacao.create({
        data: {
          colaboradorId,
          questionarioId,
          tipo: questionario.tipo,
          respostas,
          ...(resultado ? { resultado } : {}),
          observacoes: texto(body?.observacoes, 'Observações', false) || null,
          registradoPorUsuario: actor.sam,
        },
      });
    });
  }
}
