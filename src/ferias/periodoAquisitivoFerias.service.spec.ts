jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
import { PeriodoAquisitivoFeriasService } from './periodoAquisitivoFerias.service';

describe('Gerador de períodos após correção administrativa', () => {
  let prisma: any, existente: any;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2027-06-01T12:00:00Z'));
    existente = {
      id: 'periodo',
      status: 'EM_AQUISICAO',
      dataFimAquisitivo: new Date('2027-04-30'),
    };
    prisma = {
      usuarioChat: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'usuario', dataAdmissao: new Date('2026-01-01') },
          ]),
      },
      periodoAquisitivoFerias: {
        findUnique: jest.fn(async ({ where }) =>
          where.usuarioId_dataInicioAquisitivo.dataInicioAquisitivo
            .toISOString()
            .startsWith('2026-01-01')
            ? existente
            : null,
        ),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({}),
      },
    };
  });
  afterEach(() => jest.useRealTimers());
  it('libera o período usando a data salva, sem substituir as datas ajustadas pelo DP', async () => {
    await new PeriodoAquisitivoFeriasService(prisma).gerarPeriodosAquisitivos();
    expect(prisma.periodoAquisitivoFerias.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'periodo',
        status: 'EM_AQUISICAO',
        dataFimAquisitivo: { lt: new Date('2027-06-01') },
      },
      data: { status: 'DISPONIVEL' },
    });
  });
  it('não libera antes do fim aquisitivo corrigido, mesmo que a data calculada pela admissão já tenha passado', async () => {
    existente.dataFimAquisitivo = new Date('2027-12-31');
    await new PeriodoAquisitivoFeriasService(prisma).gerarPeriodosAquisitivos();
    expect(prisma.periodoAquisitivoFerias.updateMany).not.toHaveBeenCalled();
  });
  it('não contabiliza atualização quando outra execução já mudou o registro', async () => {
    prisma.periodoAquisitivoFerias.updateMany.mockResolvedValue({ count: 0 });
    const result = await new PeriodoAquisitivoFeriasService(
      prisma,
    ).gerarPeriodosAquisitivos();
    expect(result.atualizados).toBe(0);
  });
});
