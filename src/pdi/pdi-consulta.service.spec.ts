jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PdiConsultaService } from './pdi-consulta.service';

describe('Consulta PDI pelo vínculo atual', () => {
  const user = { sam: 'gestor', adObjectGuid: 'guid-gestor', roles: [] };
  let prisma: any;
  let service: PdiConsultaService;
  beforeEach(() => {
    prisma = {
      usuarioChat: { findFirst: jest.fn().mockResolvedValue(null) },
      pdiPlano: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn(),
      },
      $transaction: jest.fn((requests) => Promise.all(requests)),
    };
    service = new PdiConsultaService(prisma);
  });
  it('equipe inclui encerrados e usa o vínculo atual, nunca o snapshot da abertura', async () => {
    await service.listar(
      { visualizacao: 'EQUIPE' },
      { ...user, manager: { sam: 'outra.pessoa' } },
    );
    const args = prisma.pdiPlano.findMany.mock.calls[0][0];
    expect(args.where.AND).toContainEqual({
      colaborador: {
        is: {
          ativo: true,
          gestorUsuario: { equals: user.sam, mode: 'insensitive' },
          NOT: {
            adObjectGuid: { equals: user.adObjectGuid, mode: 'insensitive' },
          },
        },
      },
    });
    expect(JSON.stringify(args.where)).not.toContain('Abertura');
    expect(JSON.stringify(args.where)).not.toContain('ABERTO');
  });
  it('uma antiga responsabilidade não permite consultar pelo ID', async () => {
    prisma.pdiPlano.findFirst.mockResolvedValue(null);
    await expect(service.detalhar('id', user)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.pdiPlano.findFirst).toHaveBeenCalledTimes(1);
  });
  it('colaborador recebe somente a linha de andamento, sem respostas e pareceres', async () => {
    prisma.pdiPlano.findFirst
      .mockResolvedValueOnce({
        id: 'id',
        colaborador: {
          gestorUsuario: 'outra.pessoa',
          adObjectGuid: user.adObjectGuid,
        },
      })
      .mockResolvedValueOnce({ id: 'id', etapas: [] });
    await service.detalhar('id', user);
    const args = prisma.pdiPlano.findFirst.mock.calls[1][0];
    expect(args.select.etapas.select).not.toHaveProperty('registro');
    expect(args.select).not.toHaveProperty('avaliacoes');
    expect(args.select).not.toHaveProperty('pareceres');
    expect(args.select).not.toHaveProperty('historicos');
    expect(JSON.stringify(args.where)).toContain(user.adObjectGuid);
  });
  it('revalida o vínculo se houver uma troca de gestor durante a consulta', async () => {
    prisma.pdiPlano.findFirst
      .mockResolvedValueOnce({
        id: 'id',
        colaborador: { gestorUsuario: user.sam, adObjectGuid: 'outro-guid' },
      })
      .mockResolvedValueOnce(null);
    await expect(service.detalhar('id', user)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const args = prisma.pdiPlano.findFirst.mock.calls[1][0];
    expect(args.where.AND[0].colaborador.is.gestorUsuario.equals).toBe(
      user.sam,
    );
  });
  it.each(['ADMIN', 'DESENVOLVIMENTO', 'PESSOAS_E_CULTURA', 'LIDERANCA'])(
    'perfil %s sozinho não concede acesso global aos PDIs',
    async (role) => {
      await expect(
        service.listar({ visualizacao: 'TODOS' }, { ...user, roles: [role] }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.pdiPlano.findMany).not.toHaveBeenCalled();
    },
  );
  it('perfil específico de T&D pode consultar a visão global', async () => {
    await expect(
      service.listar({ visualizacao: 'TODOS' }, { ...user, roles: ['PDI_TD'] }),
    ).resolves.toMatchObject({ data: [] });
  });
});
