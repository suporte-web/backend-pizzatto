import type { Prisma } from '../../generated/prisma/client';

// Executado na mesma transação de cancelamento/replanejamento das parcelas.
export async function bloquearAssinaturasFerias(
  tx: Prisma.TransactionClient,
  parcelas: string[],
  motivo: string,
  usuario?: string,
) {
  const docs = await tx.assinaturaDocumento.findMany({
    where: { modulo: 'FERIAS', referenciaId: { in: parcelas }, ativo: true },
  });
  for (const doc of docs) {
    await tx.assinaturaDocumento.update({
      where: { id: doc.id },
      data: {
        ativo: false,
        cancelamentoEm: new Date(),
        motivoCancelamento: motivo,
        ...(doc.status === 'ASSINADO'
          ? {}
          : { status: 'CANCELAMENTO_PENDENTE' }),
      },
    });
    await tx.assinaturaOperacao.updateMany({
      where: {
        documentoId: doc.id,
        tipo: { in: ['ENVIAR', 'REENVIAR'] },
        status: 'PENDENTE',
      },
      data: { status: 'CANCELADO' },
    });
    if (doc.status !== 'ASSINADO')
      await tx.assinaturaOperacao.createMany({
        data: [
          {
            documentoId: doc.id,
            tipo: 'CANCELAR',
            chave: `${doc.id}:CANCELAR`,
          },
        ],
        skipDuplicates: true,
      });
    await tx.assinaturaEvento.createMany({
      data: [
        {
          documentoId: doc.id,
          chave: `${doc.id}:BLOQUEIO_FERIAS`,
          tipo: 'BLOQUEIO_FERIAS',
          descricao: motivo,
          responsavelUsuario: usuario,
        },
      ],
      skipDuplicates: true,
    });
  }
}
