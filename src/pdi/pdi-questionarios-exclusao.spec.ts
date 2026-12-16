jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PdiQuestionariosService } from './pdi-questionarios.service';

describe('Exclusão de questionários por Desenvolvimento', () => {
  const dev = {
    sam: 'dev.teste',
    adObjectGuid: 'guid',
    roles: ['DESENVOLVIMENTO'],
  };
  const body = { confirmacao: 'EXCLUIR', excluirVinculos: true };
  let prisma: any, service: PdiQuestionariosService;
  beforeEach(() => {
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      audit_logs: { create: jest.fn() },
      pdiQuestionario: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'questionario',
            tipo: 'FEEDBACK',
            versao: 1,
            titulo: 'Teste',
            publicadoEm: new Date(),
            _count: { avaliacoes: 2, registrosRealizados: 1 },
          }),
        delete: jest.fn(),
        findMany: jest.fn(),
      },
      pdiAvaliacao: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ pdiId: 'plano' }, { pdiId: 'plano' }]),
        deleteMany: jest.fn(),
      },
      pdiResposta: { deleteMany: jest.fn() },
      pdiRegistroAvaliacao: { deleteMany: jest.fn() },
      pdiAlternativa: { deleteMany: jest.fn() },
      pdiPergunta: { deleteMany: jest.fn() },
      pdiHistorico: { createMany: jest.fn() },
    };
    prisma.$transaction = jest.fn((cb) => cb(prisma));
    service = new PdiQuestionariosService(prisma);
  });
  it.each([{ roles: [] }, { roles: ['PDI_TD'] }, { roles: ['RH', 'ADMIN'] }])(
    'recusa exclusão sem DESENVOLVIMENTO (%s)',
    async ({ roles }) => {
      await expect(
        service.excluir('questionario', body, { ...dev, roles }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it.each([
    { confirmacao: 'EXCLUIR' },
    { excluirVinculos: true },
    { confirmacao: 'EXCLUIR', excluirVinculos: false },
  ])('exige confirmação explícita do impacto', async (invalid) => {
    await expect(service.excluir('questionario', invalid, dev)).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('retorna não encontrado antes de remover registros', async () => {
    prisma.pdiQuestionario.findUnique.mockResolvedValue(null);
    await expect(service.excluir('questionario', body, dev)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.pdiQuestionario.delete).not.toHaveBeenCalled();
  });
  it('remove versão publicada e somente as avaliações, respostas e itens dessa versão', async () => {
    await service.excluir('questionario', body, dev);
    expect(prisma.pdiResposta.deleteMany).toHaveBeenCalledWith({
      where: { questionarioId: 'questionario' },
    });
    expect(prisma.pdiAvaliacao.deleteMany.mock.calls).toEqual([
      [{ where: { questionarioId: 'questionario', momento: 'FINAL' } }],
      [{ where: { questionarioId: 'questionario' } }],
    ]);
    expect(prisma.pdiRegistroAvaliacao.deleteMany).toHaveBeenCalledWith({
      where: { questionarioId: 'questionario' },
    });
    expect(prisma.pdiPergunta.deleteMany).toHaveBeenCalledWith({
      where: { questionarioId: 'questionario' },
    });
    expect(prisma.pdiAlternativa.deleteMany).toHaveBeenCalledWith({
      where: { pergunta: { questionarioId: 'questionario' } },
    });
    expect(prisma.pdiQuestionario.delete).toHaveBeenCalledWith({
      where: { id: 'questionario' },
    });
    expect(prisma.pdiHistorico.createMany.mock.calls[0][0].data).toHaveLength(
      1,
    );
    expect(
      JSON.parse(prisma.audit_logs.create.mock.calls[0][0].data.acao),
    ).toMatchObject({
      questionarioId: 'questionario',
      avaliacoesPdi: 2,
      avaliacoesRealizadas: 1,
      pdis: ['plano'],
    });
  });
  it('não remove dados se a auditoria falhar', async () => {
    prisma.audit_logs.create.mockRejectedValue(new Error('Falha simulada'));
    await expect(service.excluir('questionario', body, dev)).rejects.toThrow(
      'Falha simulada',
    );
    expect(prisma.pdiResposta.deleteMany).not.toHaveBeenCalled();
  });
  it('permite consultar modelos com DESENVOLVIMENTO sem conceder edição', () => {
    service.listar(dev);
    expect(prisma.pdiQuestionario.findMany).toHaveBeenCalled();
    expect(() => service.configuracaoApl(dev)).not.toThrow();
  });
});
