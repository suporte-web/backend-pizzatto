jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
jest.mock('../../generated/prisma/client', () => ({
  Prisma: {
    TransactionIsolationLevel: { Serializable: 'Serializable' },
    PrismaClientKnownRequestError: class extends Error {},
  },
}));
import { SolicitacaoFeriasService } from './solicitacaoFerias.service';
import { FeriasRegrasService } from './feriasRegras.service';

describe('Cadastro manual do DP com duas aprovações', () => {
  let prisma: any,
    service: SolicitacaoFeriasService,
    periodo: any,
    pessoas: any[],
    solicitacao: any,
    parcelas: any[];
  const dp = {
    sam: 'usuario.dp',
    name: 'DP Teste',
    roles: ['DEPARTAMENTO_PESSOAL'],
    manager: { sam: 'gestor.do.dp' },
  };
  const gestor = { sam: 'GESTOR', name: 'Gestor Teste' };
  const gerente = { sam: 'gerente', name: 'Gerente Teste' };
  const body = () => ({
    periodoAquisitivoId: 'periodo',
    modalidade: 'DIAS_20_10_VENDIDOS',
    parcelas: [{ dataInicio: '2027-01-25' }],
    gestorUsuario: 'forjado',
    gerenteUsuario: 'forjado',
  });
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T15:00:00Z'));
    pessoas = [
      {
        id: 'colaborador',
        usuario: 'colaborador',
        nome: 'Colaborador Teste',
        ativo: true,
        cargo: 'Analista',
        empresa: 'Matriz',
        dataAdmissao: new Date('2020-01-01'),
        gestorUsuario: 'gestor',
      },
      {
        id: 'gestor',
        usuario: 'gestor',
        nome: 'Gestor Teste',
        ativo: true,
        gestorUsuario: 'gerente',
      },
      { id: 'gerente', usuario: 'gerente', nome: 'Gerente Teste', ativo: true },
    ];
    periodo = {
      id: 'periodo',
      usuarioId: 'colaborador',
      status: 'DISPONIVEL',
      quantidadeDiasDireito: 30,
      diasUtilizados: 0,
      diasVendidos: 0,
      anoVigencia: 2026,
      dataFimAquisitivo: new Date('2025-12-31'),
      dataLimiteConcessivo: new Date('2027-12-31'),
    };
    parcelas = [];
    solicitacao = null;
    prisma = {
      usuarioChat: {
        findFirst: jest.fn(async ({ where }) => {
          if (where.OR) return null;
          return (
            pessoas.find(
              (p) =>
                (where.id
                  ? p.id === where.id
                  : p.usuario.toLowerCase() ===
                    where.usuario.equals.toLowerCase()) &&
                (!where.ativo || p.ativo),
            ) ?? null
          );
        }),
      },
      periodoAquisitivoFerias: {
        findUnique: jest.fn(async () => ({ ...periodo })),
        findFirst: jest.fn(async () => ({ ...periodo })),
        findMany: jest.fn(async () => []),
        update: jest.fn(async ({ data }) => Object.assign(periodo, data)),
      },
      solicitacaoFerias: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }) => {
          solicitacao = {
            id: 'solicitacao',
            criadoManualmenteDP: false,
            ...data,
          };
          return { ...solicitacao };
        }),
        findUnique: jest.fn(async () =>
          solicitacao
            ? {
                ...solicitacao,
                ParcelaFerias: [...parcelas],
                PeriodoAquisitivoFerias: {
                  ...periodo,
                  UsuarioChat: pessoas[0],
                },
              }
            : null,
        ),
        update: jest.fn(async ({ data }) => Object.assign(solicitacao, data)),
        findMany: jest.fn(async () => []),
        count: jest.fn(async () => 0),
      },
      parcelaFerias: {
        createMany: jest.fn(async ({ data }) => {
          parcelas = data.map((p, i) => ({
            id: 'parcela' + i,
            aprovacaoGestorEm: null,
            aprovacaoGestorUsuario: null,
            aprovadoEm: null,
            ...p,
          }));
        }),
        findUnique: jest.fn(async ({ where }) => {
          const p = parcelas.find((p) => p.id === where.id);
          return p
            ? {
                ...p,
                SolicitacaoFerias: { ...solicitacao },
                DocumentoFerias: [],
              }
            : null;
        }),
        findMany: jest.fn(async ({ where }: any = {}) =>
          parcelas
            .filter((p) =>
              where?.status?.not ? p.status !== where.status.not : true,
            )
            .map((p) => ({ ...p })),
        ),
        updateMany: jest.fn(async ({ where, data }) => {
          const p = parcelas.find(
            (p) => p.id === where.id && p.status === where.status,
          );
          if (!p) return { count: 0 };
          Object.assign(p, data);
          return { count: 1 };
        }),
      },
      historicoSolicitacaoFerias: { create: jest.fn(async () => ({})) },
      feriado: { findFirst: jest.fn(async () => null) },
      $queryRaw: jest.fn(async () => []),
    };
    prisma.$transaction = jest.fn(async (work) =>
      typeof work === 'function' ? work(prisma) : Promise.all(work),
    );
    service = new SolicitacaoFeriasService(
      prisma,
      new FeriasRegrasService(prisma),
      {} as any,
    );
  });
  afterEach(() => jest.useRealTimers());
  it('gestor pode programar um período em aquisição para depois da conclusão', async () => {
    periodo.status = 'EM_AQUISICAO';
    periodo.dataFimAquisitivo = new Date('2027-01-24');
    await service.createEquipe(
      { ...body(), modalidade: 'DIAS_30' },
      'ip',
      gestor,
    );
    expect(periodo.status).toBe('PROGRAMADO');
    expect(solicitacao.status).toBe('AGUARDANDO_APROVACAO');
  });
  it('recusa início no último dia do aquisitivo, mesmo respeitando os 45 dias', async () => {
    periodo.status = 'EM_AQUISICAO';
    periodo.dataFimAquisitivo = new Date('2027-01-25');
    await expect(
      service.createEquipe({ ...body(), modalidade: 'DIAS_30' }, 'ip', gestor),
    ).rejects.toThrow('após a conclusão');
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it('não libera período em aquisição para criação comum ou manual do DP', async () => {
    periodo.status = 'EM_AQUISICAO';
    pessoas[0].cargo = 'Motorista';
    await expect(
      service.create(body(), 'ip', { sam: 'colaborador' }),
    ).rejects.toThrow('não está disponível');
    await expect(service.createManualDP(body(), 'ip', dp)).rejects.toThrow(
      'não está disponível',
    );
  });

  it('gestor solicita para sua equipe e permanece como aprovador, sem aprovação automática', async () => {
    await service.createEquipe({ ...body(), modalidade: 'DIAS_30' }, 'ip', {
      ...gestor,
      manager: { sam: 'gerente' },
    });
    expect(solicitacao).toMatchObject({
      gestorUsuario: 'GESTOR',
      criadoManualmenteDP: false,
      status: 'AGUARDANDO_APROVACAO',
    });
    expect(
      prisma.historicoSolicitacaoFerias.create.mock.calls[0][0].data,
    ).toMatchObject({
      responsavelUsuario: 'GESTOR',
      dadosNovos: {
        solicitadoPeloGestor: true,
        colaboradorUsuario: 'colaborador',
      },
    });
    await service.aprovarSolicitacao('parcela0', 'ip', gestor, '');
    expect(solicitacao.status).toBe('APROVADO');
  });
  it.each([
    { sam: 'outro' },
    { sam: 'colaborador' },
    { sam: 'usuario.dp', roles: ['DEPARTAMENTO_PESSOAL'] },
  ])(
    'impede solicitar para outra equipe ou para si pelo cadastro de equipe: %j',
    async (user) => {
      await expect(
        service.createEquipe(
          { ...body(), modalidade: 'DIAS_30', gestorUsuario: user.sam },
          'ip',
          user,
        ),
      ).rejects.toThrow('própria equipe');
      expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
    },
  );
  it('revalida o vínculo após travar o colaborador, antes de gravar', async () => {
    prisma.$queryRaw.mockImplementation(async () => {
      pessoas[0].gestorUsuario = 'novo.gestor';
      return [];
    });
    await expect(
      service.createEquipe({ ...body(), modalidade: 'DIAS_30' }, 'ip', gestor),
    ).rejects.toThrow('própria equipe');
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it('gestor continua respeitando os 45 dias e a restrição da venda para motoristas', async () => {
    await expect(service.createEquipe(body(), 'ip', gestor)).rejects.toThrow(
      'somente para motoristas',
    );
    await expect(
      service.createEquipe(
        {
          ...body(),
          modalidade: 'DIAS_30',
          parcelas: [{ dataInicio: '2027-01-20' }],
        },
        'ip',
        gestor,
      ),
    ).rejects.toThrow('45 dias');
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it('filtra os períodos pelo gestor autenticado e recusa busca sem identidade', async () => {
    await expect(
      service.periodosCadastroEquipe({ pesquisa: 'Ana' }, {}),
    ).rejects.toThrow('gestor autenticado');
    expect(prisma.periodoAquisitivoFerias.findMany).not.toHaveBeenCalled();
    await service.periodosCadastroEquipe(
      { pesquisa: 'Ana', gestorUsuario: 'outro' },
      gestor,
    );
    expect(
      prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0],
    ).toMatchObject({
      where: {
        status: { in: ['DISPONIVEL', 'EM_AQUISICAO'] },
        UsuarioChat: {
          is: {
            gestorUsuario: { equals: 'GESTOR', mode: 'insensitive' },
            ativo: true,
          },
        },
      },
    });
  });

  it('permite ao DP criar para colaborador não motorista e usa a hierarquia do colaborador, sem aceitar aprovadores do body ou do DP', async () => {
    await service.createManualDP(body(), 'ip', dp);
    expect(solicitacao).toMatchObject({
      criadoManualmenteDP: true,
      gestorUsuario: 'gestor',
      gerenteUsuario: 'gerente',
      modalidade: 'DIAS_20_10_VENDIDOS',
      quantidadeDiasFerias: 20,
      quantidadeDiasVendidos: 10,
      status: 'AGUARDANDO_APROVACAO',
    });
    expect(parcelas).toHaveLength(1);
    expect(parcelas[0].quantidadeDias).toBe(20);
    expect(
      prisma.historicoSolicitacaoFerias.create.mock.calls[0][0].data,
    ).toMatchObject({
      responsavelUsuario: dp.sam,
      dadosNovos: {
        colaboradorUsuario: 'colaborador',
        criadoManualmenteDP: true,
      },
    });
    expect(periodo.status).toBe('PROGRAMADO');
  });
  it.each(
    [[], ['ADMIN'], ['PESSOAS_E_CULTURA'], ['DESENVOLVIMENTO']].map(
      (roles) => ({ roles }),
    ),
  )('recusa cadastro e pesquisa sem o perfil DP: %j', async ({ roles }) => {
    await expect(
      service.createManualDP(body(), 'ip', { sam: 'outro', roles }),
    ).rejects.toThrow('restrito');
    await expect(
      service.periodosCadastroDP({ pesquisa: 'Ana' }, { sam: 'outro', roles }),
    ).rejects.toThrow('restrito');
    expect(prisma.periodoAquisitivoFerias.findUnique).not.toHaveBeenCalled();
  });
  it('recusa modalidades diferentes no cadastro manual', async () => {
    await expect(
      service.createManualDP({ ...body(), modalidade: 'DIAS_30' }, 'ip', dp),
    ).rejects.toThrow('somente 20');
  });
  it('mantém a restrição de motoristas no cadastro comum, mesmo com flag manual forjada', async () => {
    await expect(
      service.create({ ...body(), criadoManualmenteDP: true }, 'ip', {
        sam: 'colaborador',
        manager: { sam: 'gestor' },
      }),
    ).rejects.toThrow('somente para motoristas');
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it('mantém os 45 dias de antecedência no cadastro manual', async () => {
    await expect(
      service.createManualDP(
        { ...body(), parcelas: [{ dataInicio: '2027-01-20' }] },
        'ip',
        dp,
      ),
    ).rejects.toThrow('45 dias corridos');
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it.each([
    { diasUtilizados: 1 },
    { diasVendidos: 10 },
    { quantidadeDiasDireito: 20 },
  ])('recusa período sem saldo integral de 30 dias: %j', async (saldo) => {
    Object.assign(periodo, saldo);
    await expect(service.createManualDP(body(), 'ip', dp)).rejects.toThrow(
      'saldo integral',
    );
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it.each(['gestor', 'gerente'])(
    'recusa hierarquia incompleta: %s',
    async (faltante) => {
      pessoas = pessoas.filter((p) => p.usuario !== faltante);
      await expect(service.createManualDP(body(), 'ip', dp)).rejects.toThrow(
        'hierarquia',
      );
      expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
    },
  );
  it('recusa gestor e superior iguais', async () => {
    pessoas[1].gestorUsuario = 'gestor';
    await expect(service.createManualDP(body(), 'ip', dp)).rejects.toThrow(
      'distintos',
    );
  });
  it('bloqueia cadastro de colaborador afastado, inclusive quando outro período dele está disponível', async () => {
    prisma.usuarioChat.findFirst.mockImplementation(async ({ where }) =>
      where.OR
        ? pessoas[0]
        : pessoas.find((p) =>
            where.id ? p.id === where.id : p.usuario === where.usuario.equals,
          ),
    );
    await expect(service.createManualDP(body(), 'ip', dp)).rejects.toThrow(
      'afastado',
    );
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it('recusa cadastro se o período mudou durante a transação', async () => {
    prisma.periodoAquisitivoFerias.findUnique
      .mockResolvedValueOnce({ ...periodo })
      .mockResolvedValueOnce({ ...periodo, status: 'AFASTADO' });
    await expect(service.createManualDP(body(), 'ip', dp)).rejects.toThrow(
      'alterado',
    );
    expect(prisma.solicitacaoFerias.create).not.toHaveBeenCalled();
  });
  it('não permite que o gerente substitua a aprovação do gestor', async () => {
    await service.createManualDP(body(), 'ip', dp);
    await expect(
      service.aprovarSolicitacao('parcela0', 'ip', gerente, ''),
    ).rejects.toThrow('gestor deve ocorrer antes');
    expect(parcelas[0].status).toBe('AGUARDANDO_APROVACAO');
  });
  it('exige duas pessoas em sequência e não libera documento após a primeira aprovação', async () => {
    await service.createManualDP(body(), 'ip', dp);
    await service.aprovarSolicitacao('parcela0', 'ip', gestor, '');
    expect(solicitacao.status).toBe('APROVADO_PARCIALMENTE');
    expect(parcelas[0]).toMatchObject({
      status: 'APROVADO_PARCIALMENTE',
      aprovacaoGestorUsuario: 'GESTOR',
      aprovadoEm: null,
    });
    await expect(
      service.disponibilizarDocumento(
        {
          parcelaId: 'parcela0',
          arquivo: {
            originalname: 'teste.pdf',
            mimetype: 'application/pdf',
            size: 5,
          } as any,
        },
        'ip',
        dp,
      ),
    ).rejects.toThrow('ainda não está aprovado');
    await expect(
      service.aprovarSolicitacao('parcela0', 'ip', gestor, ''),
    ).rejects.toThrow('superior do gestor');
    await service.aprovarSolicitacao('parcela0', 'ip', gerente, '');
    expect(solicitacao.status).toBe('APROVADO');
    expect(parcelas[0]).toMatchObject({
      status: 'APROVADO',
      aprovacaoGestorUsuario: 'GESTOR',
      aprovadoPorUsuario: 'gerente',
    });
    expect(parcelas[0].aprovadoEm).toBeInstanceOf(Date);
    await expect(
      service.aprovarSolicitacao('parcela0', 'ip', gerente, ''),
    ).rejects.toThrow('não está disponível');
    expect(
      prisma.historicoSolicitacaoFerias.create.mock.calls.filter(
        ([arg]) => arg.data.tipoEvento === 'APROVACAO',
      ),
    ).toHaveLength(2);
  });
  it('DP, desenvolvimento e terceiro não ganham aprovação por perfil', async () => {
    await service.createManualDP(body(), 'ip', dp);
    for (const user of [
      dp,
      { sam: 'dev', roles: ['DESENVOLVIMENTO'] },
      { sam: 'terceiro' },
      { sam: 'colaborador' },
    ]) {
      await expect(
        service.aprovarSolicitacao('parcela0', 'ip', user, ''),
      ).rejects.toThrow();
    }
    expect(prisma.parcelaFerias.updateMany).not.toHaveBeenCalled();
  });
  it('não sobrescreve uma aprovação concorrente', async () => {
    await service.createManualDP(body(), 'ip', dp);
    prisma.parcelaFerias.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.aprovarSolicitacao('parcela0', 'ip', gestor, ''),
    ).rejects.toThrow('simultaneamente');
    expect(prisma.solicitacaoFerias.update).not.toHaveBeenCalled();
  });
  it('mantém a aprovação simples para motoristas no fluxo comum', async () => {
    pessoas[0].cargo = 'Motorista';
    await service.create(body(), 'ip', {
      sam: 'colaborador',
      manager: { sam: 'gestor' },
    });
    await service.aprovarSolicitacao('parcela0', 'ip', gestor, '');
    expect(solicitacao).toMatchObject({
      criadoManualmenteDP: false,
      status: 'APROVADO',
    });
  });
  it('replanejamento aprova somente as novas parcelas pelo gestor, preservando retiradas e ignorando canceladas', async () => {
    await service.createEquipe(
      { ...body(), modalidade: 'DIAS_30' },
      'ip',
      gestor,
    );
    Object.assign(solicitacao, {
      status: 'EM_ANDAMENTO',
      replanejamentoDP: true,
      modalidade: 'DIAS_20_5_5',
    });
    parcelas = [
      {
        id: 'retirada',
        solicitacaoId: solicitacao.id,
        ordem: 1,
        status: 'FERIAS_RETIRADAS',
        aprovadoPorUsuario: 'gestor.original',
      },
      {
        id: 'cancelada',
        solicitacaoId: solicitacao.id,
        ordem: 2,
        status: 'CANCELADO',
      },
      {
        id: 'nova1',
        solicitacaoId: solicitacao.id,
        ordem: 3,
        status: 'AGUARDANDO_APROVACAO',
      },
      {
        id: 'nova2',
        solicitacaoId: solicitacao.id,
        ordem: 4,
        status: 'AGUARDANDO_APROVACAO',
      },
    ];
    await expect(
      service.aprovarSolicitacao('nova1', 'ip', gerente, ''),
    ).rejects.toThrow('Somente o gestor');
    await service.aprovarSolicitacao('nova1', 'ip', gestor, '');
    expect(solicitacao.status).toBe('EM_ANDAMENTO');
    expect(parcelas[3].status).toBe('AGUARDANDO_APROVACAO');
    await service.aprovarSolicitacao('nova2', 'ip', gestor, '');
    expect(parcelas[0]).toMatchObject({
      status: 'FERIAS_RETIRADAS',
      aprovadoPorUsuario: 'gestor.original',
    });
    expect(parcelas[1].status).toBe('CANCELADO');
    expect(solicitacao.status).toBe('EM_ANDAMENTO');
    expect(solicitacao.aprovadoPorUsuario).toBe(gestor.sam);
  });
  it('o fluxo antigo de edição não pode apagar parcelas já retiradas', async () => {
    await service.createEquipe(
      { ...body(), modalidade: 'DIAS_30' },
      'ip',
      gestor,
    );
    parcelas[0].status = 'FERIAS_RETIRADAS';
    await expect(
      service.updateSolicitacao(
        { ...body(), solicitacaoId: solicitacao.id, modalidade: 'DIAS_20_5_5' },
        'ip',
        { sam: 'admin', roles: ['ADMIN'] },
      ),
    ).rejects.toThrow('preservar');
  });
  it('a exclusão do fluxo antigo também protege uma retirada ocorrida durante a edição', async () => {
    await service.createEquipe(
      { ...body(), modalidade: 'DIAS_30' },
      'ip',
      gestor,
    );
    prisma.parcelaFerias.findFirst = jest.fn().mockResolvedValue(null);
    prisma.parcelaFerias.deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    prisma.parcelaFerias.createMany.mockClear();
    await expect(
      service.updateSolicitacao(
        {
          solicitacaoId: solicitacao.id,
          modalidade: 'DIAS_30',
          parcelas: [{ dataInicio: '2027-01-25' }],
        },
        'ip',
        { sam: 'admin', roles: ['ADMIN'] },
      ),
    ).rejects.toThrow('histórico foi preservado');
    expect(
      prisma.parcelaFerias.deleteMany.mock.calls[0][0].where.status.notIn,
    ).toEqual(['FERIAS_RETIRADAS', 'EM_FERIAS']);
    expect(prisma.parcelaFerias.createMany).not.toHaveBeenCalled();
  });
  it('permite ao DP acompanhar o cadastro em Todas', async () => {
    await service.findByFilter({ tipoVisualizacao: 'TODAS' }, dp);
    expect(prisma.solicitacaoFerias.findMany).toHaveBeenCalled();
  });
  it('pesquisa períodos de colaboradores ativos sem afastamento, sem expor dados para buscas vazias', async () => {
    expect(await service.periodosCadastroDP({ pesquisa: 'a' }, dp)).toEqual([]);
    expect(prisma.periodoAquisitivoFerias.findMany).not.toHaveBeenCalled();
    await service.periodosCadastroDP({ pesquisa: ' Ana ' }, dp);
    expect(
      prisma.periodoAquisitivoFerias.findMany.mock.calls[0][0],
    ).toMatchObject({
      take: 30,
      where: {
        status: 'DISPONIVEL',
        UsuarioChat: {
          is: {
            ativo: true,
            afastamentosFerias: { none: { dataRetorno: null } },
          },
        },
      },
    });
  });
});
