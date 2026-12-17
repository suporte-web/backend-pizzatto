import { ConflictException } from '@nestjs/common';
export function exigirParcelaParaDocumento(parcela: { status: string; SolicitacaoFerias: { status: string } }) {
  if (!['APROVADO', 'DOCUMENTO_DISPONIVEL', 'DOCUMENTO_ASSINADO'].includes(parcela.status) || ['CANCELADO', 'REPROVADO', 'CONCLUIDO'].includes(parcela.SolicitacaoFerias.status))
    throw new ConflictException('A parcela ainda não está aprovada ou não permite receber o documento.');
}
