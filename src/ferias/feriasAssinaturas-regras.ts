import { ConflictException } from '@nestjs/common';
export function exigirParcelaParaDocumento(parcela: {
  status: string;
  SolicitacaoFerias: { status: string };
}) {
  if (parcela.status === 'DOCUMENTO_ASSINADO')
    throw new ConflictException(
      'O documento já foi assinado pelo colaborador e não pode ser substituído.',
    );
  if (
    !['APROVADO', 'DOCUMENTO_DISPONIVEL', 'DOCUMENTO_ASSINADO'].includes(
      parcela.status,
    ) ||
    ['CANCELADO', 'REPROVADO', 'CONCLUIDO'].includes(
      parcela.SolicitacaoFerias.status,
    )
  )
    throw new ConflictException(
      'A parcela ainda não está aprovada ou não permite receber o documento.',
    );
}

export function exigirDocumentoNaoAssinado(
  documentos: Array<{
    status: string;
    signatarios: Array<{ papel: string; status: string }>;
  }>,
) {
  if (
    documentos.some(
      (d) =>
        d.status === 'ASSINADO' ||
        d.signatarios.some(
          (s) => s.papel === 'COLABORADOR' && s.status === 'approved',
        ),
    )
  )
    throw new ConflictException(
      'O documento já foi assinado pelo colaborador e não pode ser substituído.',
    );
}
