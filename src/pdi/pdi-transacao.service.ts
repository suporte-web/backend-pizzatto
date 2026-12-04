import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { identidadePdi } from './pdi-regras';
import { superiorAtual } from './pdi-superior';

export type ActorPdi = ReturnType<typeof identidadePdi>;
export type TxPdi = Prisma.TransactionClient;
export type PlanoPdiOperacao = Prisma.PdiPlanoGetPayload<{
  include: { colaborador: true; etapas: true };
}>;

@Injectable()
export class PdiTransacaoService {
  constructor(private readonly prisma: PrismaService) {}
  async executar<T>(
    id: string,
    user: any,
    operation: (
      tx: TxPdi,
      plano: PlanoPdiOperacao,
      actor: ActorPdi,
      gestor: boolean,
      aprovador: boolean,
    ) => Promise<T>,
    permitirSuperior = false,
  ) {
    const actor = identidadePdi(user);
    return this.prisma.$transaction(
      async (tx) => {
        const ref = await tx.pdiPlano.findUnique({
          where: { id },
          select: { colaboradorId: true },
        });
        if (!ref) throw new NotFoundException('PDI não encontrado.');
        // Mesma ordem em toda escrita: colaborador, depois PDI. A troca AD aguarda a operação.
        await tx.$queryRaw`SELECT id FROM public."UsuarioChat" WHERE id = ${ref.colaboradorId}::uuid FOR SHARE`;
        // Na aprovação, estabiliza também o vínculo do gestor antes do lock do plano.
        const colaborador = permitirSuperior
          ? await tx.usuarioChat.findUnique({
              where: { id: ref.colaboradorId },
            })
          : null;
        if (colaborador) await superiorAtual(tx, colaborador, undefined, true);
        await tx.$queryRaw`SELECT id FROM pdi."PdiPlano" WHERE id = ${id}::uuid FOR UPDATE`;
        const plano = await tx.pdiPlano.findUnique({
          where: { id },
          include: { colaborador: true, etapas: true },
        });
        if (!plano) throw new NotFoundException('PDI não encontrado.');
        const gestor =
          plano.colaborador.ativo &&
          plano.colaborador.gestorUsuario?.trim().toLowerCase() === actor.sam &&
          plano.colaborador.adObjectGuid.toLowerCase() !==
            actor.guid.toLowerCase();
        // A indicação manual pode ter mudado enquanto esta operação aguardava o lock.
        const aprovador =
          permitirSuperior &&
          !!(await superiorAtual(tx, plano.colaborador, actor, false, plano));
        if (!actor.td && !gestor && !aprovador)
          throw new ForbiddenException(
            'Somente o gestor atual ou T&D podem executar esta operação.',
          );
        if (plano.status !== 'ABERTO')
          throw new ConflictException(
            'O PDI está encerrado. Abra um replanejamento para um novo ciclo.',
          );
        return operation(tx, plano, actor, gestor, aprovador);
      },
      { maxWait: 5000, timeout: 15000 },
    );
  }

  exigirEtapa(
    plano: PlanoPdiOperacao,
    actor: ActorPdi,
    gestor: boolean,
    numeros: number[],
    papel: 'GESTOR' | 'TD' | 'AMBOS',
  ) {
    const atual = plano.etapas.find((etapa) => etapa.status === 'EM_ANDAMENTO');
    if (!atual || !numeros.includes(atual.numero))
      throw new ConflictException(
        'Esta operação não pertence à etapa atual. Atualize o PDI.',
      );
    if (
      (papel === 'GESTOR' && !gestor) ||
      (papel === 'TD' && !actor.td) ||
      (papel === 'AMBOS' && !gestor && !actor.td)
    )
      throw new ForbiddenException(
        'Esta etapa é de responsabilidade de outro participante.',
      );
    return atual;
  }

  async historico(
    tx: TxPdi,
    pdiId: string,
    actor: ActorPdi,
    tipo: string,
    descricao: string,
    dadosNovos?: Prisma.InputJsonValue,
    dadosAnteriores?: Prisma.InputJsonValue,
  ) {
    await tx.pdiHistorico.create({
      data: {
        pdiId,
        tipo,
        descricao,
        responsavelUsuario: actor.sam,
        ...(dadosNovos !== undefined ? { dadosNovos } : {}),
        ...(dadosAnteriores !== undefined ? { dadosAnteriores } : {}),
      },
    });
  }

  async avancar(
    tx: TxPdi,
    plano: PlanoPdiOperacao,
    numero: number,
    actor: ActorPdi,
    registro: Prisma.InputJsonValue = {},
  ) {
    const now = new Date();
    await tx.pdiEtapa.update({
      where: { pdiId_numero: { pdiId: plano.id, numero } },
      data: {
        status: 'CONCLUIDA',
        concluidaEm: now,
        atualizadaPor: actor.sam,
        registro,
      },
    });
    const next = plano.etapas
      .filter((e) => e.numero > numero && e.status !== 'NAO_APLICAVEL')
      .sort((a, b) => a.numero - b.numero)[0];
    if (next)
      await tx.pdiEtapa.update({
        where: { id: next.id },
        data: {
          status: 'EM_ANDAMENTO',
          iniciadaEm: now,
          atualizadaPor: actor.sam,
        },
      });
    await this.historico(
      tx,
      plano.id,
      actor,
      'ETAPA_CONCLUIDA',
      `Etapa ${numero} concluída.`,
      { numero },
    );
  }
}
