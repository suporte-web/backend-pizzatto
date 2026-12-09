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
  diasAfastamento,
  TERMINAIS_AFASTAMENTO,
} from './afastamentoFerias.utils';

const STATUS = [
  'EM_AQUISICAO',
  'AFASTADO',
  'PERDIDO_AFASTAMENTO',
  'SUBSTITUIDO',
  'DISPONIVEL',
  'PROGRAMADO',
  'EM_ANDAMENTO',
  'CONCLUIDO',
  'VENCIDO',
];
const CAMPOS = [
  'dataInicioAquisitivo',
  'dataFimAquisitivo',
  'dataLimiteConcessivo',
  'quantidadeDiasDireito',
  'diasUtilizados',
  'diasVendidos',
] as const;
const RELACOES = {
  UsuarioChat: {
    select: {
      id: true,
      nome: true,
      usuario: true,
      email: true,
      empresa: true,
      departamento: true,
      cargo: true,
      ativo: true,
      dataAdmissao: true,
      dataBaseFerias: true,
      afastamentosFerias: { orderBy: { dataInicio: 'desc' } },
      gestorNome: true,
    },
  },
  SolicitacaoFerias: {
    where: { status: { notIn: ['CANCELADO', 'REPROVADO'] } },
    select: {
      id: true,
      status: true,
      ParcelaFerias: {
        select: { dataInicio: true, dataFim: true, status: true },
      },
    },
  },
} satisfies Prisma.PeriodoAquisitivoFeriasInclude;

@Injectable()
export class PeriodosAdministracaoService {
  constructor(private readonly prisma: PrismaService) {}

  private autorizar(user: any) {
    const roles = Array.isArray(user?.roles) ? user.roles : [];
    if (
      !['DEPARTAMENTO_PESSOAL', 'DESENVOLVIMENTO'].some((r) =>
        roles.includes(r),
      )
    ) {
      throw new ForbiddenException(
        'Acesso restrito ao Departamento Pessoal e Desenvolvimento.',
      );
    }
  }

  async relatorio(user: any) {
    this.autorizar(user);
    const data = await this.prisma.$transaction(
      async (tx) => {
        const total = await tx.periodoAquisitivoFerias.count();
        if (total > 100000)
          throw new BadRequestException(
            'O relatório excede 100.000 períodos e não pode ser exportado integralmente.',
          );
        return tx.periodoAquisitivoFerias.findMany({
          orderBy: [
            { UsuarioChat: { nome: 'asc' } },
            { anoVigencia: 'asc' },
            { id: 'asc' },
          ],
          select: {
            id: true,
            usuarioId: true,
            anoVigencia: true,
            dataInicioAquisitivo: true,
            dataFimAquisitivo: true,
            dataLimiteConcessivo: true,
            quantidadeDiasDireito: true,
            diasUtilizados: true,
            diasVendidos: true,
            status: true,
            UsuarioChat: {
              select: {
                nome: true,
                usuario: true,
                empresa: true,
                cargo: true,
                dataAdmissao: true,
                email: true,
                departamento: true,
                gestorNome: true,
                ativo: true,
              },
            },
          },
        });
      },
      { isolationLevel: 'RepeatableRead', timeout: 30000 },
    );
    return {
      data,
      emitidoEm: new Date().toISOString(),
      gestor: {
        usuario: String(user?.sam || ''),
        nome: String(user?.name || user?.sam || ''),
      },
      pesquisa: '',
      totalPeriodos: data.length,
      totalColaboradores: new Set(data.map((p) => p.usuarioId)).size,
    };
  }

  async listar(body: any, user: any) {
    this.autorizar(user);
    const page = Number(body?.page ?? 1),
      limit = Number(body?.limit ?? 12);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger((page - 1) * limit)
    )
      throw new BadRequestException('Paginação inválida.');
    const status = body?.status ?? 'ABERTOS';
    if (!['ABERTOS', 'TODOS', ...STATUS].includes(status))
      throw new BadRequestException('Status inválido.');
    const pesquisa =
      typeof body?.pesquisa === 'string' ? body.pesquisa.trim() : '';
    const empresa =
      typeof body?.empresa === 'string' ? body.empresa.trim() : '';
    const where: Prisma.PeriodoAquisitivoFeriasWhereInput = {
      ...(status === 'ABERTOS'
        ? {
            status: {
              notIn: ['CONCLUIDO', 'PERDIDO_AFASTAMENTO', 'SUBSTITUIDO'],
            },
          }
        : status !== 'TODOS'
          ? { status }
          : {}),
      UsuarioChat: {
        is: {
          ...(empresa
            ? { empresa: { contains: empresa, mode: 'insensitive' } }
            : {}),
          ...(pesquisa
            ? {
                OR: ['nome', 'usuario', 'email'].map((campo) => ({
                  [campo]: { contains: pesquisa, mode: 'insensitive' },
                })),
              }
            : {}),
        },
      },
    };
    const [total, data] = await this.prisma.$transaction([
      this.prisma.periodoAquisitivoFerias.count({ where }),
      this.prisma.periodoAquisitivoFerias.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [
          { UsuarioChat: { nome: 'asc' } },
          { anoVigencia: 'asc' },
          { id: 'asc' },
        ],
        include: RELACOES,
      }),
    ]);
    return {
      data: data.map((p) => ({
        ...p,
        diasAfastamento: diasAfastamento(
          p.dataInicioAquisitivo,
          p.dataFimAquisitivo,
          p.UsuarioChat.afastamentosFerias,
        ),
      })),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async editar(id: string, body: any, user: any, ip: string) {
    this.autorizar(user);
    if (
      !body ||
      typeof body !== 'object' ||
      Object.keys(body).some(
        (k) =>
          ![...CAMPOS, 'status', 'updatedAt', 'motivoAlteracao'].includes(k),
      )
    )
      throw new BadRequestException('Campos de edição inválidos.');
    if (body.status !== undefined && !STATUS.includes(body.status)) {
      throw new BadRequestException('Status inválido.');
    }
    const motivo =
      typeof body.motivoAlteracao === 'string'
        ? body.motivoAlteracao.trim()
        : '';
    if (motivo.length < 5 || motivo.length > 1000)
      throw new BadRequestException(
        'Informe o motivo da alteração, entre 5 e 1000 caracteres.',
      );
    const versao =
      typeof body.updatedAt === 'string'
        ? new Date(body.updatedAt)
        : new Date(NaN);
    if (Number.isNaN(versao.getTime()))
      throw new BadRequestException('Recarregue o período antes de editar.');
    const datas = {} as Record<
      'dataInicioAquisitivo' | 'dataFimAquisitivo' | 'dataLimiteConcessivo',
      Date
    >;
    for (const campo of [
      'dataInicioAquisitivo',
      'dataFimAquisitivo',
      'dataLimiteConcessivo',
    ] as const) {
      const valor = body[campo];
      if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor))
        throw new BadRequestException(
          'Informe as datas no formato AAAA-MM-DD.',
        );
      const data = new Date(valor + 'T00:00:00Z');
      if (
        Number.isNaN(data.getTime()) ||
        data.toISOString().slice(0, 10) !== valor
      )
        throw new BadRequestException('Data inválida.');
      datas[campo] = data;
    }
    if (
      datas.dataFimAquisitivo < datas.dataInicioAquisitivo ||
      datas.dataLimiteConcessivo <= datas.dataFimAquisitivo
    )
      throw new BadRequestException(
        'Confira a ordem das datas: início, fim aquisitivo e limite concessivo.',
      );
    const {
      quantidadeDiasDireito: direito,
      diasUtilizados: utilizados,
      diasVendidos: vendidos,
    } = body;
    if (
      ![direito, utilizados, vendidos].every(Number.isSafeInteger) ||
      direito < 1 ||
      direito > 366 ||
      utilizados < 0 ||
      vendidos < 0 ||
      utilizados + vendidos > direito
    )
      throw new BadRequestException(
        'Os dias devem ser inteiros e o total utilizado e vendido não pode superar o direito.',
      );
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "public"."PeriodoAquisitivoFerias" WHERE "id" = ${id}::uuid FOR UPDATE`;
          const atual = await tx.periodoAquisitivoFerias.findUnique({
            where: { id },
            include: RELACOES,
          });
          if (!atual)
            throw new NotFoundException('Período aquisitivo não encontrado.');
          if (
            TERMINAIS_AFASTAMENTO.includes(atual.status) ||
            (body.status && TERMINAIS_AFASTAMENTO.includes(body.status))
          )
            throw new BadRequestException(
              'Períodos perdidos ou substituídos são preservados como histórico e não podem ser reabertos por edição.',
            );
          if (
            atual.status === 'AFASTADO' &&
            body.status !== undefined &&
            body.status !== 'AFASTADO' &&
            atual.UsuarioChat.afastamentosFerias?.some((a) => !a.dataRetorno)
          )
            throw new BadRequestException(
              'Registre o retorno do afastamento antes de alterar o status.',
            );
          if (atual.updatedAt.getTime() !== versao.getTime())
            throw new ConflictException(
              'Este período foi alterado. Recarregue antes de salvar.',
            );
          const vinculado = atual.SolicitacaoFerias.length > 0;
          if (
            vinculado &&
            body.status !== undefined &&
            body.status !== atual.status
          ) {
            throw new BadRequestException(
              'Há solicitações válidas vinculadas. Ajuste as solicitações antes de alterar o status deste período.',
            );
          }
          if (
            vinculado &&
            (direito !== atual.quantidadeDiasDireito ||
              utilizados !== atual.diasUtilizados ||
              vendidos !== atual.diasVendidos)
          )
            throw new BadRequestException(
              'Há solicitações válidas vinculadas. Ajuste as solicitações antes de alterar os saldos deste período.',
            );
          for (const solicitacao of atual.SolicitacaoFerias)
            for (const parcela of solicitacao.ParcelaFerias) {
              if (['CANCELADO', 'REPROVADO'].includes(parcela.status)) continue;
              if (
                parcela.dataInicio <= datas.dataFimAquisitivo ||
                parcela.dataFim > datas.dataLimiteConcessivo
              )
                throw new BadRequestException(
                  'As datas informadas não comportam as parcelas de férias vinculadas.',
                );
            }
          const sobreposto = await tx.periodoAquisitivoFerias.findFirst({
            where: {
              id: { not: id },
              usuarioId: atual.usuarioId,
              status: { notIn: ['PERDIDO_AFASTAMENTO', 'SUBSTITUIDO'] },
              dataInicioAquisitivo: { lte: datas.dataFimAquisitivo },
              dataFimAquisitivo: { gte: datas.dataInicioAquisitivo },
            },
            select: { id: true },
          });
          if (sobreposto)
            throw new BadRequestException(
              'O período aquisitivo se sobrepõe a outro período do colaborador.',
            );
          const hoje = new Date(
            new Intl.DateTimeFormat('en-CA', {
              timeZone: 'America/Sao_Paulo',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(new Date()) + 'T00:00:00Z',
          );
          const status =
            body.status ??
            (atual.status === 'AFASTADO'
              ? 'AFASTADO'
              : vinculado
                ? atual.status
                : utilizados + vendidos === direito
                  ? 'CONCLUIDO'
                  : datas.dataFimAquisitivo >= hoje
                    ? 'EM_AQUISICAO'
                    : datas.dataLimiteConcessivo < hoje
                      ? 'VENCIDO'
                      : 'DISPONIVEL');
          const dados = {
            ...datas,
            quantidadeDiasDireito: direito,
            diasUtilizados: utilizados,
            diasVendidos: vendidos,
            status,
            updatedAt: new Date(
              Math.max(Date.now(), atual.updatedAt.getTime() + 1),
            ),
          };
          // A linha já está bloqueada; a versão é comparada acima na precisão do Client.
          // Evita comparar diretamente timestamps(6) com datas JS de precisão milissegundo.
          await tx.periodoAquisitivoFerias.update({
            where: { id },
            data: dados,
          });
          const snapshot = (value: any) =>
            Object.fromEntries([...CAMPOS, 'status'].map((k) => [k, value[k]]));
          await tx.audit_logs.create({
            data: {
              acao: JSON.stringify({
                acao: 'EDICAO_PERIODO_AQUISITIVO',
                periodoId: id,
                usuarioId: atual.usuarioId,
                anoVigencia: atual.anoVigencia,
                motivo,
                anterior: snapshot(atual),
                novo: snapshot(dados),
                responsavelUsuario: user.sam,
              }),
              entidade: user.name || user.sam,
              filialEntidade: user.company ?? null,
              ipAddress: ip,
            },
          });
          return tx.periodoAquisitivoFerias.findUnique({
            where: { id },
            include: RELACOES,
          });
        },
        { isolationLevel: 'Serializable', timeout: 15000 },
      );
    } catch (error) {
      if ((error as any)?.code === 'P2034' || (error as any)?.code === 'P2002')
        throw new ConflictException(
          'Houve uma alteração simultânea. Recarregue o período e tente novamente.',
        );
      throw error;
    }
  }
}
