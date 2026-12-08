jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
import { PeriodoAquisitivoFeriasService } from './periodoAquisitivoFerias.service';

describe('Relatório dos períodos aquisitivos da equipe', () => {
  let prisma: any, service: PeriodoAquisitivoFeriasService;
  const user = { sam: ' Gestor.Equipe ', name: 'Gestor Teste' };
  beforeEach(() => {
    prisma = {
      periodoAquisitivoFerias: {
        count: jest.fn().mockResolvedValue(3),
        findMany: jest.fn().mockResolvedValue([
          { id: 'p1', usuarioId: 'c1' },
          { id: 'p2', usuarioId: 'c1' },
          { id: 'p3', usuarioId: 'c2' },
        ]),
      },
    };
    prisma.$transaction = jest.fn(async (value) =>
      typeof value === 'function' ? value(prisma) : Promise.all(value),
    );
    service = new PeriodoAquisitivoFeriasService(prisma);
  });
  it('exporta toda a busca, sem a paginação da tela e sem aceitar outro gestor', async () => {
    const result = await service.relatorioEquipe(
      { pesquisa: ' Ana ', gestorUsuario: 'outro.gestor', page: 4, limit: 1 },
      user,
    );
    const query = prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0];
    expect(query).not.toHaveProperty('skip');
    expect(query).not.toHaveProperty('take');
    expect(query.where.UsuarioChat.is).toEqual({
      ativo: true,
      gestorUsuario: { equals: 'gestor.equipe', mode: 'insensitive' },
      nome: { contains: 'Ana', mode: 'insensitive' },
    });
    expect(prisma.periodoAquisitivoFerias.count).toHaveBeenCalledWith({
      where: query.where,
    });
    expect(result).toMatchObject({
      pesquisa: 'Ana',
      gestor: { usuario: 'gestor.equipe', nome: 'Gestor Teste' },
      totalPeriodos: 3,
      totalColaboradores: 2,
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
      timeout: 30000,
    });
  });
  it('aplica exatamente o mesmo filtro de equipe e pesquisa da listagem', async () => {
    await service.findByFilterEquipe(
      { pesquisa: 'Ana', page: 1, limit: 10 },
      user,
    );
    const filtroListagem =
      prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0].where;
    await service.relatorioEquipe({ pesquisa: 'Ana' }, user);
    expect(
      prisma.periodoAquisitivoFerias.findMany.mock.calls[1][0].where,
    ).toEqual(filtroListagem);
  });
  it('não concede visão global mesmo para perfis administrativos', async () => {
    await service.relatorioEquipe(
      {},
      { sam: 'gestor', roles: ['ADMIN', 'DEPARTAMENTO_PESSOAL'] },
    );
    expect(
      prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0].where.UsuarioChat
        .is.gestorUsuario.equals,
    ).toBe('gestor');
  });
  it('recusa relatório sem identidade autenticada', async () => {
    await expect(service.relatorioEquipe({}, {})).rejects.toThrow(
      'usuário autenticado',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('retorna relatório vazio quando não existem períodos da equipe', async () => {
    prisma.periodoAquisitivoFerias.count.mockResolvedValue(0);
    prisma.periodoAquisitivoFerias.findMany.mockResolvedValue([]);
    const result = await service.relatorioEquipe({}, user);
    expect(result).toMatchObject({
      data: [],
      totalPeriodos: 0,
      totalColaboradores: 0,
    });
  });
  it('não exporta parcialmente uma equipe maior do que o limite suportado', async () => {
    prisma.periodoAquisitivoFerias.count.mockResolvedValue(10001);
    await expect(service.relatorioEquipe({}, user)).rejects.toThrow(
      'Refine a pesquisa',
    );
    expect(prisma.periodoAquisitivoFerias.findMany).not.toHaveBeenCalled();
  });
  it('combina filial, departamento, status e vigência na listagem e no Excel', async () => {
    const filtros = {
      pesquisa: ' Ana ',
      empresa: ' Matriz ',
      departamento: ' Operações ',
      status: 'AFASTADO',
      anoVigencia: '2026',
      gestorUsuario: 'outro',
    };
    await service.findByFilterEquipe(filtros, user);
    const where =
      prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      status: 'AFASTADO',
      anoVigencia: 2026,
      UsuarioChat: {
        is: {
          ativo: true,
          gestorUsuario: { equals: 'gestor.equipe' },
          empresa: { equals: 'Matriz', mode: 'insensitive' },
          departamento: { equals: 'Operações', mode: 'insensitive' },
        },
      },
    });
    const result = await service.relatorioEquipe(filtros, user);
    expect(
      prisma.periodoAquisitivoFerias.findMany.mock.calls[1][0].where,
    ).toEqual(where);
    expect(result.filtros).toEqual({
      pesquisa: 'Ana',
      empresa: 'Matriz',
      departamento: 'Operações',
      status: 'AFASTADO',
      anoVigencia: '2026',
    });
  });
  it.each([
    { status: 'INVALIDO' },
    { anoVigencia: '2026x' },
    { anoVigencia: 0 },
    { anoVigencia: '2026.5' },
  ])('recusa filtros inválidos %j', async (filtros) => {
    await expect(service.relatorioEquipe(filtros, user)).rejects.toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('carrega opções de toda a equipe sem depender de busca ou paginação', async () => {
    prisma.periodoAquisitivoFerias.findMany.mockResolvedValue([
      {
        anoVigencia: 2025,
        UsuarioChat: { empresa: 'Matriz', departamento: 'TI' },
      },
      {
        anoVigencia: 2026,
        UsuarioChat: { empresa: 'Costeira', departamento: 'TI' },
      },
      { anoVigencia: 2026, UsuarioChat: { empresa: null, departamento: null } },
    ]);
    expect(await service.opcoesFiltrosEquipe(user)).toEqual({
      empresas: ['Costeira', 'Matriz'],
      departamentos: ['TI'],
      anosVigencia: [2026, 2025],
    });
    const query = prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0];
    expect(query.where.UsuarioChat.is).toEqual({
      ativo: true,
      gestorUsuario: { equals: 'gestor.equipe', mode: 'insensitive' },
    });
    expect(query).not.toHaveProperty('take');
    expect(query).not.toHaveProperty('skip');
  });
});
