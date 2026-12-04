jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PdiRegistrosService } from './pdi-registros.service';

const id = '11111111-1111-4111-8111-111111111111';
const perguntaId = '22222222-2222-4222-8222-222222222222';
const actor = { sam: 'gestor', adObjectGuid: 'gestor-guid', roles: [] };
function setup(
  colaborador: any = {
    ativo: true,
    adObjectGuid: 'colaborador-guid',
    gestorUsuario: 'gestor',
  },
  publicada = true,
) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    usuarioChat: {
      findUnique: jest.fn().mockResolvedValue(colaborador),
      count: jest.fn().mockResolvedValue(1),
    },
    pdiQuestionario: {
      findUnique: jest
        .fn()
        .mockResolvedValue({
          id,
          tipo: 'FEEDBACK',
          versao: 1,
          publicadoEm: publicada ? new Date() : null,
          perguntas: [
            {
              id: perguntaId,
              ordem: 1,
              tipo: 'ESCALA',
              enunciado: 'Observação',
              obrigatoria: true,
              configuracao: { min: 1, max: 5 },
            },
          ],
        }),
    },
    pdiRegistroAvaliacao: {
      create: jest
        .fn()
        .mockImplementation(({ data }) => Promise.resolve({ id, ...data })),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
  };
  return {
    tx,
    service: new PdiRegistrosService({
      ...tx,
      $transaction: (fn: any) => fn(tx),
    } as any),
  };
}
const body = () => ({
  colaboradorId: id,
  questionarioId: id,
  respostas: [{ perguntaId, valor: 5 }],
  resultado: { media: 999 },
});

describe('Aplicações independentes de avaliação', () => {
  it.each([
    null,
    { ativo: false, adObjectGuid: 'colaborador-guid', gestorUsuario: 'gestor' },
    {
      ativo: true,
      adObjectGuid: 'colaborador-guid',
      gestorUsuario: 'novo.gestor',
    },
    { ativo: true, adObjectGuid: 'gestor-guid', gestorUsuario: 'gestor' },
  ])(
    'nega acesso sem vínculo atual, inclusive ao antigo gestor e à autoavaliação',
    async (colaborador) => {
      const { tx, service } = setup(colaborador);
      await expect(service.registrar(body(), actor)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.listar({ colaboradorId: id }, actor),
      ).rejects.toThrow(ForbiddenException);
      expect(tx.pdiRegistroAvaliacao.create).not.toHaveBeenCalled();
    },
  );
  it('T&D pode registrar fora da própria equipe e o resultado é calculado no servidor', async () => {
    const { service, tx } = setup({
      ativo: true,
      adObjectGuid: 'colaborador-guid',
      gestorUsuario: 'outro',
    });
    const r = await service.registrar(body(), { ...actor, roles: ['PDI_TD'] });
    expect(r).toMatchObject({
      resultado: { media: 5 },
      registradoPorUsuario: 'gestor',
    });
    expect(tx.$queryRaw).toHaveBeenCalled();
  });
  it('não grava respostas ao consultar a prévia', async () => {
    const { tx, service } = setup();
    await expect(service.registrar(body(), actor, true)).resolves.toMatchObject(
      { resultado: { media: 5 } },
    );
    expect(tx.pdiRegistroAvaliacao.create).not.toHaveBeenCalled();
  });
  it('não aplica versões ainda em rascunho', async () => {
    const { service } = setup(undefined, false);
    await expect(service.registrar(body(), actor)).rejects.toThrow(
      ConflictException,
    );
  });
});
