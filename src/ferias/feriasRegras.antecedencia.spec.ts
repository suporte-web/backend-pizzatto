jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
import { FeriasRegrasService } from './feriasRegras.service';

describe('Antecedência mínima de 45 dias corridos para férias', () => {
  const regras = new FeriasRegrasService({} as any);
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T15:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it.each([0, 29, 30, 44])(
    'recusa início com %i dias de antecedência',
    (dias) => {
      const inicio = new Date('2026-12-08T00:00:00Z');
      inicio.setUTCDate(inicio.getUTCDate() + dias);
      expect(() => regras.validarAntecedenciaMinima(inicio)).toThrow(
        'no mínimo 45 dias corridos',
      );
    },
  );
  it.each([45, 46, 90])(
    'aceita início com %i dias de antecedência, inclusive na mudança de ano',
    (dias) => {
      const inicio = new Date('2026-12-08T00:00:00Z');
      inicio.setUTCDate(inicio.getUTCDate() + dias);
      expect(() => regras.validarAntecedenciaMinima(inicio)).not.toThrow();
    },
  );
  it('compara dias completos, sem exigir que o horário do início supere o horário atual', () => {
    jest.setSystemTime(new Date('2026-12-08T23:59:59Z'));
    expect(() =>
      regras.validarAntecedenciaMinima(new Date('2027-01-22T00:00:00Z')),
    ).not.toThrow();
    expect(() =>
      regras.validarAntecedenciaMinima(new Date('2027-01-21T23:59:59Z')),
    ).toThrow('45 dias');
  });
});
