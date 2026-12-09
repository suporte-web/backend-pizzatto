jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PeriodosAdministracaoService } from './periodosAdministracao.service';

describe('Relatório geral de períodos aquisitivos', () => {
  let prisma: any, service: PeriodosAdministracaoService;
  beforeEach(() => {
    prisma = {
      periodoAquisitivoFerias: {
        count: jest.fn().mockResolvedValue(3),
        findMany: jest.fn().mockResolvedValue([
          {
            usuarioId: 'a',
            status: 'DISPONIVEL',
            UsuarioChat: { ativo: true },
          },
          { usuarioId: 'a', status: 'CONCLUIDO', UsuarioChat: { ativo: true } },
          { usuarioId: 'b', status: 'AFASTADO', UsuarioChat: { ativo: false } },
        ]),
      },
    };
    prisma.$transaction = jest.fn(async (fn) => fn(prisma));
    service = new PeriodosAdministracaoService(prisma);
  });
  it.each(['DEPARTAMENTO_PESSOAL', 'DESENVOLVIMENTO'])(
    'exporta todos para %s',
    async (role) => {
      const result = await service.relatorio({
        roles: [role],
        sam: 'dp',
        name: 'DP',
      });
      expect(result.totalPeriodos).toBe(3);
      expect(result.totalColaboradores).toBe(2);
      expect(result.data[2].UsuarioChat.ativo).toBe(false);
      const args = prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0];
      expect(args.where).toBeUndefined();
      expect(args.skip).toBeUndefined();
      expect(args.take).toBeUndefined();
      expect(prisma.$transaction.mock.calls[0][1].isolationLevel).toBe(
        'RepeatableRead',
      );
    },
  );
  it.each([undefined, [], ['GESTOR'], ['ADMIN']])(
    'recusa outros perfis %p',
    async (roles) => {
      await expect(service.relatorio({ roles })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it('não trunca relatório acima do limite', async () => {
    prisma.periodoAquisitivoFerias.count.mockResolvedValue(100001);
    await expect(
      service.relatorio({ roles: ['DEPARTAMENTO_PESSOAL'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.periodoAquisitivoFerias.findMany).not.toHaveBeenCalled();
  });
  it('aceita base vazia', async () => {
    prisma.periodoAquisitivoFerias.findMany.mockResolvedValue([]);
    const result = await service.relatorio({ roles: ['DEPARTAMENTO_PESSOAL'] });
    expect(result.totalPeriodos).toBe(0);
    expect(result.totalColaboradores).toBe(0);
  });
});
