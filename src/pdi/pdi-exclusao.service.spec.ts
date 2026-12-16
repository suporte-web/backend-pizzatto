jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PdiExclusaoService } from './pdi-exclusao.service';

describe('Exclusão administrativa do PDI', () => {
  const td = { sam: 'td.teste', adObjectGuid: 'guid', roles: ['PDI_TD'] };
  const body = { confirmacao: 'EXCLUIR', motivo: 'PDI de testes' };
  let prisma: any, service: PdiExclusaoService;
  beforeEach(() => {
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      audit_logs: { create: jest.fn() },
      pdiPlano: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'pdi',
          colaboradorId: 'colab',
          colaboradorNomeAbertura: 'Teste',
          status: 'ABERTO',
          anexos: [],
          promocaoZeev: null,
        }),
        updateMany: jest.fn(),
        delete: jest.fn(),
      },
    };
    for (const table of [
      'pdiResposta',
      'pdiAvaliacao',
      'pdiAcompanhamento',
      'pdiAcao',
      'pdiEtapa',
      'pdiAnexo',
      'pdiParecer',
      'pdiHistorico',
      'pdiPromocaoZeev',
    ])
      prisma[table] = { deleteMany: jest.fn() };
    prisma.$transaction = jest.fn((cb) => cb(prisma));
    service = new PdiExclusaoService(prisma);
  });
  it.each([{ roles: [] }, { roles: ['DESENVOLVIMENTO'] }, { roles: ['RH'] }])(
    'exige T&D antes de acessar o banco (%s)',
    async ({ roles }) => {
      await expect(
        service.excluir('pdi', body, { ...td, roles }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it.each([
    { motivo: 'Teste' },
    { confirmacao: 'EXCLUIR' },
    { confirmacao: 'EXCLUIR', motivo: ' ' },
  ])('exige confirmação e motivo', async (invalid) => {
    await expect(service.excluir('pdi', invalid, td)).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('retorna não encontrado sem executar exclusões', async () => {
    prisma.pdiPlano.findUnique.mockResolvedValue(null);
    await expect(service.excluir('pdi', body, td)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.pdiPlano.delete).not.toHaveBeenCalled();
  });
  it.each(['ABERTO', 'CONCLUIDO', 'CANCELADO'])(
    'permite excluir com status %s e remove somente os vínculos do PDI',
    async (status) => {
      prisma.pdiPlano.findUnique.mockResolvedValue({
        id: 'pdi',
        colaboradorId: 'colab',
        status,
        anexos: [],
        promocaoZeev: { status: 'ENVIADO', instanciaId: 123 },
      });
      await service.excluir('pdi', body, td);
      expect(prisma.pdiResposta.deleteMany).toHaveBeenCalledWith({
        where: { avaliacao: { pdiId: 'pdi' } },
      });
      expect(prisma.pdiAvaliacao.deleteMany.mock.calls).toEqual([
        [{ where: { pdiId: 'pdi', momento: 'FINAL' } }],
        [{ where: { pdiId: 'pdi' } }],
      ]);
      expect(prisma.pdiPlano.updateMany).toHaveBeenCalledWith({
        where: { anteriorId: 'pdi' },
        data: { anteriorId: null },
      });
      expect(prisma.pdiPlano.delete).toHaveBeenCalledWith({
        where: { id: 'pdi' },
      });
      const audit = JSON.parse(
        prisma.audit_logs.create.mock.calls[0][0].data.acao,
      );
      expect(audit).toMatchObject({
        operacao: 'PDI_EXCLUIDO',
        pdiId: 'pdi',
        motivo: body.motivo,
        instanciaZeevId: 123,
      });
      expect(prisma.pdiHistorico.deleteMany).toHaveBeenCalledWith({
        where: { pdiId: 'pdi' },
      });
    },
  );
  it('não continua a exclusão se falhar o registro da auditoria', async () => {
    prisma.audit_logs.create.mockRejectedValue(new Error('Falha simulada'));
    await expect(service.excluir('pdi', body, td)).rejects.toThrow(
      'Falha simulada',
    );
    expect(prisma.pdiPlano.delete).not.toHaveBeenCalled();
  });
});
