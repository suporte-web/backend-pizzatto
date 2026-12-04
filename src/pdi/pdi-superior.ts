import type { Prisma } from '../../generated/prisma/client';
import type { ActorPdi } from './pdi-transacao.service';

type Banco = Pick<
  Prisma.TransactionClient,
  'usuarioChat' | 'pdiPlano' | '$queryRaw'
>;
type IndicacaoManual = {
  superiorManualId?: string | null;
  superiorManualGestorUsuario?: string | null;
};

export function indicacaoManualVigente(
  plano: IndicacaoManual,
  gestorUsuario: string | null,
) {
  return (
    !!plano.superiorManualId &&
    !!gestorUsuario &&
    plano.superiorManualGestorUsuario?.trim().toLowerCase() ===
      gestorUsuario.trim().toLowerCase()
  );
}
type Colaborador = {
  adObjectGuid: string;
  gestorUsuario: string | null;
  ativo: boolean;
};

// A indicação manual é persistida por operação autorizada e vale apenas neste PDI
// e enquanto o vínculo do gestor permanecer o mesmo. Nunca confiar no JWT.manager.
export async function superiorAtual(
  db: Banco,
  colaborador: Colaborador,
  actor?: ActorPdi,
  bloquear = false,
  manual: IndicacaoManual = {},
) {
  if (!colaborador.ativo || !colaborador.gestorUsuario) return null;
  if (indicacaoManualVigente(manual, colaborador.gestorUsuario)) {
    const superior = await db.usuarioChat.findUnique({
      where: { id: manual.superiorManualId! },
    });
    if (
      !superior?.ativo ||
      superior.adObjectGuid.toLowerCase() ===
        colaborador.adObjectGuid.toLowerCase() ||
      superior.usuario.trim().toLowerCase() ===
        colaborador.gestorUsuario.trim().toLowerCase()
    )
      return null;
    if (
      actor &&
      (actor.guid.toLowerCase() !== superior.adObjectGuid.toLowerCase() ||
        actor.sam !== superior.usuario.trim().toLowerCase())
    )
      return null;
    return {
      id: superior.id,
      usuario: superior.usuario,
      nome: superior.nome,
      origem: 'MANUAL' as const,
    };
  }
  const gestores = await db.usuarioChat.findMany({
    where: {
      ativo: true,
      usuario: { equals: colaborador.gestorUsuario, mode: 'insensitive' },
    },
    take: 2,
  });
  if (gestores.length !== 1) return null;
  let gestor = gestores[0];
  if (bloquear) {
    await db.$queryRaw`SELECT id FROM public."UsuarioChat" WHERE id=${gestor.id}::uuid FOR SHARE`;
    const atual = await db.usuarioChat.findUnique({ where: { id: gestor.id } });
    if (
      !atual?.ativo ||
      atual.usuario.toLowerCase() !== colaborador.gestorUsuario.toLowerCase()
    )
      return null;
    gestor = atual;
  }
  const sam = gestor.gestorUsuario?.trim();
  if (
    !sam ||
    sam.toLowerCase() === gestor.usuario.toLowerCase() ||
    gestor.adObjectGuid.toLowerCase() === colaborador.adObjectGuid.toLowerCase()
  )
    return null;
  const superiores = await db.usuarioChat.findMany({
    where: { ativo: true, usuario: { equals: sam, mode: 'insensitive' } },
    take: 2,
  });
  if (superiores.length !== 1) return null;
  const superior = superiores[0];
  if (
    superior.adObjectGuid.toLowerCase() ===
    colaborador.adObjectGuid.toLowerCase()
  )
    return null;
  if (
    actor &&
    (actor.sam !== superior.usuario.trim().toLowerCase() ||
      actor.guid.toLowerCase() !== superior.adObjectGuid.toLowerCase())
  )
    return null;
  return {
    id: superior.id,
    usuario: superior.usuario,
    nome: superior.nome,
    gestorId: gestor.id,
    origem: 'AD' as const,
  };
}

export async function pendenciasSuperior(
  db: Banco,
  actor: ActorPdi,
): Promise<Prisma.PdiPlanoWhereInput> {
  const superior = await db.usuarioChat.findFirst({
    where: {
      ativo: true,
      usuario: { equals: actor.sam, mode: 'insensitive' },
      adObjectGuid: { equals: actor.guid, mode: 'insensitive' },
    },
    select: { id: true },
  });
  const gestores = superior
    ? await db.usuarioChat.findMany({
        where: {
          ativo: true,
          gestorUsuario: { equals: actor.sam, mode: 'insensitive' },
          NOT: { usuario: { equals: actor.sam, mode: 'insensitive' } },
        },
        select: { usuario: true },
      })
    : [];
  const candidatos = gestores.length
    ? await db.usuarioChat.findMany({
        where: {
          ativo: true,
          usuario: { in: gestores.map((g) => g.usuario), mode: 'insensitive' },
        },
        select: { usuario: true },
      })
    : [];
  const unicos = gestores.filter(
    (g) =>
      candidatos.filter(
        (c) => c.usuario.toLowerCase() === g.usuario.toLowerCase(),
      ).length === 1,
  );
  const manuais = superior
    ? await db.pdiPlano.findMany({
        where: {
          status: 'ABERTO',
          superiorManualId: { not: null },
          etapas: {
            some: {
              numero: 1,
              responsavel: 'SUPERIOR',
              status: 'EM_ANDAMENTO',
            },
          },
          OR: [
            { superiorManualId: superior.id },
            {
              colaborador: {
                gestorUsuario: {
                  in: unicos.map((g) => g.usuario),
                  mode: 'insensitive',
                },
              },
            },
          ],
        },
        select: {
          id: true,
          superiorManualId: true,
          superiorManualGestorUsuario: true,
          colaborador: { select: { gestorUsuario: true } },
        },
      })
    : [];
  const vigentes = manuais.filter((p) =>
    indicacaoManualVigente(p, p.colaborador.gestorUsuario),
  );
  return {
    status: 'ABERTO',
    etapas: {
      some: { numero: 1, responsavel: 'SUPERIOR', status: 'EM_ANDAMENTO' },
    },
    OR: [
      {
        id: {
          in: vigentes
            .filter(
              (p) =>
                p.superiorManualId === superior?.id &&
                p.colaborador.gestorUsuario?.toLowerCase() !== actor.sam,
            )
            .map((p) => p.id),
        },
      },
      {
        AND: [{ id: { notIn: vigentes.map((p) => p.id) } }],
        colaborador: {
          is: {
            ativo: true,
            gestorUsuario: {
              in: unicos.map((g) => g.usuario),
              mode: 'insensitive',
            },
            NOT: { adObjectGuid: { equals: actor.guid, mode: 'insensitive' } },
          },
        },
      },
    ],
    colaborador: {
      is: {
        ativo: true,
        NOT: { adObjectGuid: { equals: actor.guid, mode: 'insensitive' } },
      },
    },
  };
}
