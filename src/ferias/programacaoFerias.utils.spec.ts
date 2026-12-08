import {
  statusPeriodoSemProgramacao,
  validarInicioAposAquisicao,
} from './programacaoFerias.utils';

describe('Programação antes da conclusão do período aquisitivo', () => {
  const periodo = {
    status: 'PROGRAMADO' as const,
    dataFimAquisitivo: new Date('2027-01-24'),
    dataLimiteConcessivo: new Date('2028-01-24'),
  };
  it.each(['2027-01-01', '2027-01-24'])(
    'bloqueia o início em %s antes de concluir o aquisitivo',
    (valor) => {
      expect(() =>
        validarInicioAposAquisicao(new Date(valor), periodo.dataFimAquisitivo),
      ).toThrow('após a conclusão');
    },
  );
  it('permite o primeiro dia após a conclusão e compara as datas sem o horário', () => {
    expect(() =>
      validarInicioAposAquisicao(
        new Date('2027-01-25'),
        new Date('2027-01-24T23:59:59Z'),
      ),
    ).not.toThrow();
  });
  it('restaura aquisição até o último dia e disponibilidade no dia seguinte', () => {
    expect(statusPeriodoSemProgramacao(periodo, new Date('2027-01-24'))).toBe(
      'EM_AQUISICAO',
    );
    expect(statusPeriodoSemProgramacao(periodo, new Date('2027-01-25'))).toBe(
      'DISPONIVEL',
    );
    expect(statusPeriodoSemProgramacao(periodo, new Date('2028-01-25'))).toBe(
      'VENCIDO',
    );
  });
  it.each([
    'AFASTADO',
    'PERDIDO_AFASTAMENTO',
    'SUBSTITUIDO',
    'CONCLUIDO',
  ] as const)('não libera o status protegido %s', (status) => {
    expect(
      statusPeriodoSemProgramacao(
        { ...periodo, status },
        new Date('2027-01-25'),
      ),
    ).toBe(status);
  });
});
