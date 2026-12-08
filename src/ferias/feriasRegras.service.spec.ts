jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
import { FeriasRegrasService } from './feriasRegras.service';
describe('Bloqueio de férias por afastamento', () => {
  it('bloqueia qualquer período disponível quando há afastamento aberto ou status AFASTADO do colaborador', async () => {
    const prisma: any = {
      periodoAquisitivoFerias: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'periodo', status: 'DISPONIVEL' }),
      },
      usuarioChat: {
        findFirst: jest.fn().mockResolvedValue({ id: 'usuario' }),
      },
    };
    await expect(
      new FeriasRegrasService(prisma).validarPeriodoDisponivel(
        'periodo',
        'usuario',
      ),
    ).rejects.toThrow('afastado');
    expect(prisma.usuarioChat.findFirst.mock.calls[0][0].where).toEqual({
      id: 'usuario', OR: [
        { afastamentosFerias: { some: { dataRetorno: null } } },
        { PeriodoAquisitivoFerias: { some: { status: 'AFASTADO' } } },
      ],
    });
  });
  it('mantém a solicitação disponível após retorno sem afastamento em aberto', async () => {
    const periodo = { id: 'periodo', status: 'DISPONIVEL' };
    const prisma: any = {
      periodoAquisitivoFerias: {
        findFirst: jest.fn().mockResolvedValue(periodo),
      },
      usuarioChat: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    await expect(
      new FeriasRegrasService(prisma).validarPeriodoDisponivel(
        'periodo',
        'usuario',
      ),
    ).resolves.toEqual(periodo);
  });
  it('trava o colaborador na transação e confere novamente um afastamento registrado durante a operação', async () => {
    const prisma: any = { usuarioChat: { findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'usuario' }) }, $queryRaw: jest.fn().mockResolvedValue([]) };
    const regras = new FeriasRegrasService(prisma);
    await regras.validarColaboradorNaoAfastado('usuario');
    await expect(regras.validarColaboradorNaoAfastado('usuario', prisma)).rejects.toThrow('afastado');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.usuarioChat.findFirst).toHaveBeenCalledTimes(2);
  });
});
