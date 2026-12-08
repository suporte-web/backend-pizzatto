jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PeriodosAdministracaoService } from './periodosAdministracao.service';

describe('Administração de períodos aquisitivos', () => {
  const user = {
    sam: 'dp.teste',
    name: 'DP Teste',
    roles: ['DEPARTAMENTO_PESSOAL'],
    company: 'Matriz',
  };
  const versao = '2026-12-01T10:00:00.000Z';
  let prisma: any, service: PeriodosAdministracaoService, atual: any, body: any;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-08T15:00:00Z'));
    atual = {
      id: 'periodo',
      usuarioId: 'usuario',
      anoVigencia: 2026,
      dataInicioAquisitivo: new Date('2025-01-01'),
      dataFimAquisitivo: new Date('2025-12-31'),
      dataLimiteConcessivo: new Date('2026-12-31'),
      quantidadeDiasDireito: 30,
      diasUtilizados: 0,
      diasVendidos: 0,
      status: 'DISPONIVEL',
      updatedAt: new Date(versao),
      SolicitacaoFerias: [],
      UsuarioChat: { afastamentosFerias: [] },
    };
    body = {
      dataInicioAquisitivo: '2025-01-01',
      dataFimAquisitivo: '2025-12-31',
      dataLimiteConcessivo: '2027-01-31',
      quantidadeDiasDireito: 30,
      diasUtilizados: 0,
      diasVendidos: 0,
      updatedAt: versao,
      motivoAlteracao: 'Correção após conferência do DP',
    };
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'periodo' }]),
      periodoAquisitivoFerias: {
        count: jest.fn().mockResolvedValue(2),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(async () => atual),
        update: jest.fn(async ({ data }) => ({ ...atual, ...data })),
      },
      audit_logs: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction = jest.fn(async (value) =>
      typeof value === 'function' ? value(prisma) : Promise.all(value),
    );
    service = new PeriodosAdministracaoService(prisma);
  });
  afterEach(() => jest.useRealTimers());
  it('permite alterar manualmente para AFASTADO e registra o status anterior e novo', async () => {
    await service.editar(
      'periodo',
      { ...body, status: 'AFASTADO' },
      user,
      'ip',
    );
    expect(
      prisma.periodoAquisitivoFerias.update.mock.calls[0][0].data.status,
    ).toBe('AFASTADO');
    expect(
      JSON.parse(prisma.audit_logs.create.mock.calls[0][0].data.acao),
    ).toMatchObject({
      anterior: { status: 'DISPONIVEL' },
      novo: { status: 'AFASTADO' },
    });
  });
  it('não permite reabrir manualmente períodos perdidos ou substituídos', async () => {
    atual.status = 'PERDIDO_AFASTAMENTO';
    await expect(
      service.editar('periodo', { ...body, status: 'DISPONIVEL' }, user, 'ip'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('exige registrar o retorno para tirar o status de afastado com intervalo aberto', async () => {
    atual.status = 'AFASTADO';
    atual.UsuarioChat.afastamentosFerias.push({ dataRetorno: null });
    await expect(
      service.editar('periodo', { ...body, status: 'DISPONIVEL' }, user, 'ip'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.editar('periodo', body, user, 'ip');
    expect(
      prisma.periodoAquisitivoFerias.update.mock.calls[0][0].data.status,
    ).toBe('AFASTADO');
  });
  it.each([undefined, [], ['ADMIN'], ['PESSOAS_E_CULTURA'], ['GESTOR']])(
    'recusa leitura e edição para perfis sem permissão: %p',
    async (roles) => {
      await expect(service.listar({}, { roles })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        service.editar('periodo', body, { roles }, 'ip'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it.each(['DEPARTAMENTO_PESSOAL', 'DESENVOLVIMENTO'])(
    'permite visão geral ao perfil %s sem limitar ao gestor',
    async (role) => {
      await service.listar(
        { pesquisa: 'Teste', empresa: 'Matriz' },
        { ...user, roles: [role] },
      );
      const where =
        prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0].where;
      expect(where.status).toEqual({
        notIn: ['CONCLUIDO', 'PERDIDO_AFASTAMENTO', 'SUBSTITUIDO'],
      });
      expect(where.UsuarioChat.is).not.toHaveProperty('gestorUsuario');
      expect(where.UsuarioChat.is).not.toHaveProperty('ativo');
      expect(where.UsuarioChat.is.OR).toHaveLength(3);
    },
  );
  it('permite filtrar os concluídos sem mudar o filtro inicial', async () => {
    await service.listar({ status: 'CONCLUIDO' }, user);
    expect(
      prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0].where.status,
    ).toBe('CONCLUIDO');
  });
  it.each([{ limit: 101 }, { page: 0 }, { page: 1.5 }, { status: 'INVALIDO' }])(
    'rejeita filtros inválidos %p',
    async (filtros) => {
      await expect(service.listar(filtros, user)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    },
  );
  it('registra antes/depois, justificativa e responsável na mesma transação', async () => {
    await service.editar('periodo', body, user, 'ip');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.periodoAquisitivoFerias.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dataLimiteConcessivo: new Date('2027-01-31'),
          status: 'DISPONIVEL',
        }),
      }),
    );
    const audit = prisma.audit_logs.create.mock.calls[0][0].data;
    const registro = JSON.parse(audit.acao);
    expect(registro).toMatchObject({
      periodoId: 'periodo',
      responsavelUsuario: user.sam,
      motivo: body.motivoAlteracao,
    });
    expect(registro.anterior.dataLimiteConcessivo).toContain('2026-12-31');
    expect(registro.novo.dataLimiteConcessivo).toContain('2027-01-31');
    expect(audit.entidade).toBe(user.name);
  });
  it.each([
    { motivoAlteracao: ' ' },
    { usuarioId: 'outro' },
    { status: 'INVALIDO' },
    { anoVigencia: 2030 },
    { dataFimAquisitivo: '2025-02-30' },
    { dataLimiteConcessivo: '2025-01-01' },
    { diasUtilizados: -1 },
    { diasVendidos: 1.5 },
    { diasUtilizados: 25, diasVendidos: 10 },
    { quantidadeDiasDireito: '30' },
  ])('rejeita edição inválida %p', async (alteracao) => {
    await expect(
      service.editar('periodo', { ...body, ...alteracao }, user, 'ip'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.periodoAquisitivoFerias.update).not.toHaveBeenCalled();
  });
  it('recusa alterações desatualizadas', async () => {
    atual.updatedAt = new Date('2026-12-02T10:00:00Z');
    await expect(
      service.editar('periodo', body, user, 'ip'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.audit_logs.create).not.toHaveBeenCalled();
  });
  it('recusa períodos inexistentes', async () => {
    atual = null;
    await expect(
      service.editar('periodo', body, user, 'ip'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
  it('rejeita períodos sobrepostos do mesmo colaborador', async () => {
    prisma.periodoAquisitivoFerias.findFirst.mockResolvedValue({ id: 'outro' });
    await expect(
      service.editar('periodo', body, user, 'ip'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('protege os saldos e o status de solicitações válidas', async () => {
    atual.status = 'PROGRAMADO';
    atual.SolicitacaoFerias = [
      { status: 'AGUARDANDO_APROVACAO', ParcelaFerias: [] },
    ];
    await expect(
      service.editar('periodo', { ...body, diasUtilizados: 5 }, user, 'ip'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.editar('periodo', body, user, 'ip');
    expect(
      prisma.periodoAquisitivoFerias.update.mock.calls[0][0].data.status,
    ).toBe('PROGRAMADO');
  });
  it('não permite que a alteração deixe uma parcela fora do intervalo', async () => {
    atual.SolicitacaoFerias = [
      {
        ParcelaFerias: [
          {
            status: 'APROVADO',
            dataInicio: new Date('2027-02-01'),
            dataFim: new Date('2027-02-28'),
          },
        ],
      },
    ];
    await expect(
      service.editar('periodo', body, user, 'ip'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each([
    [
      { dataFimAquisitivo: '2027-01-01', dataLimiteConcessivo: '2028-01-01' },
      'EM_AQUISICAO',
    ],
    [{ dataLimiteConcessivo: '2026-01-01' }, 'VENCIDO'],
    [{ diasUtilizados: 20, diasVendidos: 10 }, 'CONCLUIDO'],
  ])(
    'recalcula o status sem solicitação vinculada %p',
    async (alteracao, status) => {
      await service.editar('periodo', { ...body, ...alteracao }, user, 'ip');
      expect(
        prisma.periodoAquisitivoFerias.update.mock.calls[0][0].data.status,
      ).toBe(status);
    },
  );
  it('converte conflitos de transação em resposta de recarga', async () => {
    prisma.$transaction.mockRejectedValue({ code: 'P2034' });
    await expect(
      service.editar('periodo', body, user, 'ip'),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
