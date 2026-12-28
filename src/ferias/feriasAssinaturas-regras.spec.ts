import {
  exigirDocumentoNaoAssinado,
  exigirParcelaParaDocumento,
} from './feriasAssinaturas-regras';

describe('Substituição de documentos de férias', () => {
  it('bloqueia parcelas com documento assinado', () => {
    expect(() =>
      exigirParcelaParaDocumento({
        status: 'DOCUMENTO_ASSINADO',
        SolicitacaoFerias: { status: 'APROVADO' },
      }),
    ).toThrow('não pode ser substituído');
  });

  it('bloqueia após assinatura do colaborador, mesmo antes de baixar o PDF final', () => {
    expect(() =>
      exigirDocumentoNaoAssinado([
        {
          status: 'AGUARDANDO_ASSINATURA_COLABORADOR',
          signatarios: [{ papel: 'COLABORADOR', status: 'approved' }],
        },
      ]),
    ).toThrow('não pode ser substituído');
  });

  it('bloqueia documentos concluídos', () => {
    expect(() =>
      exigirDocumentoNaoAssinado([{ status: 'ASSINADO', signatarios: [] }]),
    ).toThrow('não pode ser substituído');
  });

  it('permite substituir enquanto somente o DP assinou', () => {
    expect(() =>
      exigirDocumentoNaoAssinado([
        {
          status: 'AGUARDANDO_ASSINATURA_COLABORADOR',
          signatarios: [
            { papel: 'DP', status: 'approved' },
            { papel: 'COLABORADOR', status: 'waiting' },
          ],
        },
      ]),
    ).not.toThrow();
  });
});
