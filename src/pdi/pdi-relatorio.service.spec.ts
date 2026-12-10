jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { PdiRelatorioService } from './pdi-relatorio.service';
describe('Relatório anual PDI', () => {
  const user = { sam: 'td', adObjectGuid: 'guid', roles: ['PDI_TD'] };
  let prisma: any, service: PdiRelatorioService;
  beforeEach(() => {
    prisma = {
      pdiPlano: {
        count: jest.fn().mockResolvedValue(2),
        findMany: jest.fn().mockResolvedValue([
          {
            id: '1',
            acoes: [
              { competencia: 'Aprendizado Contínuo', principio: 'Lealdade' },
              { competencia: 'Aprendizado Contínuo', principio: 'Respeito' },
            ],
          },
          {
            id: '2',
            acoes: [{ competencia: 'Comunicação antiga', principio: null }],
          },
        ]),
      },
      pdiAcao: { count: jest.fn().mockResolvedValue(3) },
    };
    prisma.$transaction = jest.fn(async (fn) => fn(prisma));
    service = new PdiRelatorioService(prisma);
  });
  it('conta ações e PDIs distintos sem duplicar o mesmo PDI na competência', async () => {
    const r = await service.anual('2026', user);
    expect(r.abertosNoAno).toBe(2);
    expect(r.concluidosNoAno).toBe(2);
    expect(r.totalAcoes).toBe(3);
    expect(r.competencias[0]).toEqual({
      nome: 'Aprendizado Contínuo',
      quantidadePdis: 1,
      quantidadeAcoes: 2,
    });
    expect(r.competencias.at(-1)).toEqual({
      nome: 'Não informado / legado',
      quantidadePdis: 1,
      quantidadeAcoes: 1,
    });
    const query = prisma.pdiPlano.findMany.mock.calls[0][0];
    expect(query.where.status).toBe('CONCLUIDO');
    expect(query.where.encerradoEm.gte).toEqual(
      new Date('2026-01-01T03:00:00Z'),
    );
    expect(query.where.encerradoEm.lt).toEqual(
      new Date('2027-01-01T03:00:00Z'),
    );
    expect(query.select.acoes.where.status.not).toBe('CANCELADA');
    expect(query.skip).toBeUndefined();
  });
  it.each([[['ADMIN']], [['DESENVOLVIMENTO']], [[]]])(
    'restringe visão corporativa ao T&D %p',
    async (roles) => {
      await expect(service.anual('2026', { ...user, roles })).rejects.toThrow();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it.each(['26', '2026x', '1999', undefined])(
    'recusa ano inválido %p',
    async (ano) => {
      await expect(service.anual(ano, user)).rejects.toThrow('ano válido');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it('não trunca relatório acima do limite', async () => {
    prisma.pdiAcao.count.mockResolvedValue(100001);
    await expect(service.anual('2026', user)).rejects.toThrow('100.000');
    expect(prisma.pdiPlano.findMany).not.toHaveBeenCalled();
  });
  it('preserva as categorias com zero em ano vazio', async () => {
    prisma.pdiPlano.findMany.mockResolvedValue([]);
    const r = await service.anual('2026', user);
    expect(r.concluidosNoAno).toBe(0);
    expect(r.competencias).toHaveLength(5);
    expect(r.competencias.every((g) => g.quantidadeAcoes === 0)).toBe(true);
  });
});
