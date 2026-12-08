jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
import { StatusFeriasService } from './statusFerias.service';

describe('Agendamento dos status de férias com programação antecipada', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T15:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());
  it('não conclui o pedido nem o período enquanto o abono replanejado aguarda o gestor', async () => {
    const parcela = {
      id: 'retirada',
      status: 'FERIAS_RETIRADAS',
      quantidadeDias: 20,
    };
    const s = {
      id: 's1',
      status: 'EM_ANDAMENTO',
      abonoPendente: true,
      quantidadeDiasVendidos: 10,
      ParcelaFerias: [
        parcela,
        { id: 'antiga', status: 'CANCELADO', quantidadeDias: 10 },
      ],
    };
    const prisma: any = {
      parcelaFerias: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      solicitacaoFerias: {
        findMany: jest.fn().mockResolvedValue([s]),
        updateMany: jest.fn(),
      },
      periodoAquisitivoFerias: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            {
              id: 'p1',
              status: 'EM_ANDAMENTO',
              diasUtilizados: 20,
              diasVendidos: 0,
              dataFimAquisitivo: new Date('2025-12-31'),
              dataLimiteConcessivo: new Date('2027-12-31'),
              SolicitacaoFerias: [s],
            },
          ]),
        updateMany: jest.fn(),
      },
    };
    const result = await new StatusFeriasService(
      prisma,
    ).atualizarStatusAutomaticos();
    expect(result.solicitacoesConcluidas).toBe(0);
    expect(result.periodosConcluidos).toBe(0);
    expect(prisma.solicitacaoFerias.updateMany).not.toHaveBeenCalled();
    expect(prisma.periodoAquisitivoFerias.updateMany).not.toHaveBeenCalled();
  });
  it('consolida o consumo retirado sem somar parcelas canceladas nem contar duas vezes', async () => {
    const periodo = {
      id: 'p1',
      status: 'EM_ANDAMENTO',
      diasUtilizados: 20,
      diasVendidos: 0,
      dataFimAquisitivo: new Date('2025-12-31'),
      dataLimiteConcessivo: new Date('2027-12-31'),
      SolicitacaoFerias: [
        {
          status: 'EM_ANDAMENTO',
          ParcelaFerias: [
            { status: 'FERIAS_RETIRADAS', quantidadeDias: 20 },
            { status: 'CANCELADO', quantidadeDias: 10 },
            { status: 'FERIAS_RETIRADAS', quantidadeDias: 5 },
            { status: 'AGUARDANDO_APROVACAO', quantidadeDias: 5 },
          ],
        },
      ],
    };
    const prisma: any = {
      parcelaFerias: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      solicitacaoFerias: { findMany: jest.fn().mockResolvedValue([]) },
      periodoAquisitivoFerias: {
        findMany: jest.fn().mockResolvedValue([periodo]),
        updateMany: jest.fn(async ({ data }) => {
          Object.assign(periodo, data);
          return { count: 1 };
        }),
      },
    };
    await new StatusFeriasService(prisma).atualizarStatusAutomaticos();
    expect(periodo.diasUtilizados).toBe(25);
    await new StatusFeriasService(prisma).atualizarStatusAutomaticos();
    expect(periodo.diasUtilizados).toBe(25);
    expect(prisma.periodoAquisitivoFerias.updateMany).toHaveBeenCalledTimes(1);
  });
  it.each(['AGUARDANDO_APROVACAO', 'APROVADO_PARCIALMENTE', 'APROVADO'])(
    'preserva a reserva enquanto a solicitação estiver %s',
    async (status) => {
      const prisma: any = {
        parcelaFerias: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
        },
        solicitacaoFerias: { findMany: jest.fn().mockResolvedValue([]) },
        periodoAquisitivoFerias: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'periodo',
              status: 'PROGRAMADO',
              dataFimAquisitivo: new Date('2027-01-24'),
              dataLimiteConcessivo: new Date('2028-01-24'),
              SolicitacaoFerias: [
                {
                  status,
                  ParcelaFerias: [{ status: 'AGUARDANDO_APROVACAO' }],
                },
              ],
            },
          ]),
          updateMany: jest.fn(),
        },
      };
      await new StatusFeriasService(prisma).atualizarStatusAutomaticos();
      expect(
        prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0].include
          .SolicitacaoFerias.where.status.in,
      ).toContain(status);
      expect(prisma.periodoAquisitivoFerias.updateMany).not.toHaveBeenCalled();
    },
  );
  it('devolve um período sem programação válida para em aquisição', async () => {
    const prisma: any = {
      parcelaFerias: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      solicitacaoFerias: { findMany: jest.fn().mockResolvedValue([]) },
      periodoAquisitivoFerias: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'periodo',
            status: 'PROGRAMADO',
            dataFimAquisitivo: new Date('2027-01-24'),
            dataLimiteConcessivo: new Date('2028-01-24'),
            SolicitacaoFerias: [],
          },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      historicoSolicitacaoFerias: { create: jest.fn() },
    };
    const result = await new StatusFeriasService(
      prisma,
    ).atualizarStatusAutomaticos();
    expect(prisma.periodoAquisitivoFerias.updateMany).toHaveBeenCalledWith({
      where: { id: 'periodo', status: 'PROGRAMADO' },
      data: { status: 'EM_AQUISICAO' },
    });
    expect(result.periodosEmAquisicao).toBe(1);
  });
});
