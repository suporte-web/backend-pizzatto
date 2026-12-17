jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
import { ReplanejamentoFeriasService } from './replanejamentoFerias.service';
import { FeriasRegrasService } from './feriasRegras.service';

describe('Replanejamento do DP após férias retiradas', () => {
  let prisma: any,
    service: ReplanejamentoFeriasService,
    s: any,
    p: any,
    retiradas: any,
    futura: any;
  const dp = { sam: 'dp', name: 'DP Teste', roles: ['DEPARTAMENTO_PESSOAL'] };
  const gestor = { sam: 'GESTOR', name: 'Gestor Teste' };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T15:00:00Z'));
    retiradas = {
      id: 'retirada',
      solicitacaoId: 's1',
      ordem: 1,
      status: 'FERIAS_RETIRADAS',
      quantidadeDias: 20,
      dataInicio: new Date('2026-11-02'),
      dataFim: new Date('2026-11-21'),
      dataRetorno: new Date('2026-11-22'),
      aprovadoPorUsuario: 'gestor',
      aprovadoEm: new Date('2026-09-01'),
      DocumentoFerias: [
        {
          id: 'doc-retirada',
          nomeArquivo: 'aviso-assinado.pdf',
          tipoDocumento: 'AVISO_FERIAS_ASSINADO',
          updatedAt: new Date('2026-10-01'),
        },
      ],
    };
    futura = {
      id: 'futura',
      solicitacaoId: 's1',
      ordem: 2,
      status: 'APROVADO',
      quantidadeDias: 10,
      dataInicio: new Date('2027-02-01'),
      dataFim: new Date('2027-02-10'),
      dataRetorno: new Date('2027-02-11'),
      aprovadoPorUsuario: 'gestor',
      DocumentoFerias: [{ id: 'doc-antigo', nomeArquivo: 'aviso-antigo.pdf' }],
    };
    p = {
      id: 'p1',
      usuarioId: 'c1',
      status: 'EM_ANDAMENTO',
      quantidadeDiasDireito: 30,
      diasUtilizados: 0,
      diasVendidos: 0,
      dataFimAquisitivo: new Date('2025-12-31'),
      dataLimiteConcessivo: new Date('2027-12-31'),
      UsuarioChat: {
        id: 'c1',
        usuario: 'colaborador',
        nome: 'Colaborador Teste',
        ativo: true,
        empresa: 'Matriz',
        cargo: 'Analista',
      },
    };
    s = {
      id: 's1',
      modalidade: 'DIAS_20_10',
      status: 'EM_ANDAMENTO',
      gestorUsuario: 'gestor',
      quantidadeDiasFerias: 30,
      quantidadeDiasVendidos: 0,
      replanejamentoDP: false,
      abonoPendente: false,
      abonoAprovadoEm: null,
      ParcelaFerias: [retiradas, futura],
      PeriodoAquisitivoFerias: p,
    };
    const carregada = () => ({
      ...s,
      ParcelaFerias: [...s.ParcelaFerias],
      PeriodoAquisitivoFerias: {
        ...p,
        SolicitacaoFerias: [
          {
            id: s.id,
            status: s.status,
            quantidadeDiasVendidos: s.quantidadeDiasVendidos,
            abonoPendente: s.abonoPendente,
            ParcelaFerias: s.ParcelaFerias.filter(
              (parcela: any) => parcela.status === 'FERIAS_RETIRADAS',
            ).map((parcela: any) => ({
              quantidadeDias: parcela.quantidadeDias,
            })),
          },
        ],
      },
    });
    prisma = {
      assinaturaDocumento: { findMany: jest.fn().mockResolvedValue([]) },
      solicitacaoFerias: {
        findUnique: jest.fn(async () => carregada()),
        update: jest.fn(async ({ data }) => Object.assign(s, data)),
        updateMany: jest.fn(async ({ where, data }) => {
          if (where.abonoPendente && !s.abonoPendente) return { count: 0 };
          Object.assign(s, data);
          return { count: 1 };
        }),
      },
      parcelaFerias: {
        updateMany: jest.fn(async ({ where, data }) => {
          const itens = s.ParcelaFerias.filter((parcela: any) =>
            where.id.in.includes(parcela.id),
          );
          itens.forEach((parcela: any) => Object.assign(parcela, data));
          return { count: itens.length };
        }),
        createMany: jest.fn(async ({ data }) => {
          data.forEach((parcela: any, index: number) =>
            s.ParcelaFerias.push({
              id: 'nova' + index,
              ...parcela,
              aprovadoEm: null,
              aprovadoPorUsuario: null,
              DocumentoFerias: [],
            }),
          );
        }),
      },
      periodoAquisitivoFerias: {
        update: jest.fn(async ({ data }) => Object.assign(p, data)),
      },
      usuarioChat: { findFirst: jest.fn(async () => null) },
      feriado: { findFirst: jest.fn(async () => null) },
      historicoSolicitacaoFerias: { create: jest.fn(async () => ({})) },
      $queryRaw: jest.fn(async () => []),
    };
    prisma.$transaction = jest.fn(async (work) => work(prisma));
    service = new ReplanejamentoFeriasService(
      prisma,
      new FeriasRegrasService(prisma),
    );
  });
  afterEach(() => jest.useRealTimers());
  const salvar = async (
    service: ReplanejamentoFeriasService,
    modalidade = 'DIAS_20_5_5',
    datasRestantes = ['2027-01-25', '2027-02-01'],
  ) => {
    const previa = await service.previa('s1', dp);
    return service.alterar(
      {
        solicitacaoId: 's1',
        versao: previa.versao,
        modalidade,
        datasRestantes,
        motivo: 'Reorganização solicitada pelo DP',
      },
      'ip',
      dp,
    );
  };
  it.each(
    [[], ['DESENVOLVIMENTO'], ['ADMIN'], ['PESSOAS_E_CULTURA']].map(
      (roles) => ({ roles }),
    ),
  )('somente DP consulta e altera: %j', async ({ roles }) => {
    await expect(service.previa('s1', { sam: 'outro', roles })).rejects.toThrow(
      'exclusiva',
    );
    await expect(
      service.alterar({}, 'ip', { sam: 'outro', roles }),
    ).rejects.toThrow('exclusiva');
    expect(prisma.solicitacaoFerias.findUnique).not.toHaveBeenCalled();
  });
  it('oferece apenas modalidades que preservam os 20 dias já retirados, incluindo a venda para Analista', async () => {
    const previa = await service.previa('s1', dp);
    expect(previa.opcoes.map((opcao) => opcao.modalidade)).toEqual([
      'DIAS_20_10_VENDIDOS',
      'DIAS_20_5_5',
    ]);
    expect(previa.saldoReplanejavel).toBe(10);
  });
  it('preserva retirada, aprovações e documentos; arquiva a futura e cria novas pendentes', async () => {
    const antes = structuredClone(retiradas),
      docAntigo = structuredClone(futura.DocumentoFerias);
    await salvar(service);
    expect(retiradas).toEqual(antes);
    expect(futura.status).toBe('CANCELADO');
    expect(futura.DocumentoFerias).toEqual(docAntigo);
    expect(s.ParcelaFerias.slice(2)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ordem: 3,
          quantidadeDias: 5,
          status: 'AGUARDANDO_APROVACAO',
          aprovadoEm: null,
        }),
        expect.objectContaining({
          ordem: 4,
          quantidadeDias: 5,
          status: 'AGUARDANDO_APROVACAO',
        }),
      ]),
    );
    expect(s).toMatchObject({
      modalidade: 'DIAS_20_5_5',
      status: 'EM_ANDAMENTO',
      replanejamentoDP: true,
      abonoPendente: false,
    });
    expect(p.diasUtilizados).toBe(20);
    expect(
      prisma.historicoSolicitacaoFerias.create.mock.calls[0][0].data,
    ).toMatchObject({
      responsavelUsuario: dp.sam,
      tipoEvento: 'EDICAO',
      dadosAnteriores: { modalidade: 'DIAS_20_10' },
      dadosNovos: { modalidade: 'DIAS_20_5_5' },
    });
    expect(
      prisma.historicoSolicitacaoFerias.create.mock.calls[0][0].data.descricao,
    ).toContain('Justificativa:');
  });
  it('recusa modalidade incompatível sem escrever', async () => {
    await expect(salvar(service, 'DIAS_15_15')).rejects.toThrow('compatível');
    expect(prisma.parcelaFerias.updateMany).not.toHaveBeenCalled();
  });
  it('exige justificativa', async () => {
    await expect(
      service.alterar({ solicitacaoId: 's1' }, 'ip', dp),
    ).rejects.toThrow('justificativa');
    expect(prisma.solicitacaoFerias.findUnique).not.toHaveBeenCalled();
  });
  it('impede sobrescrever uma aprovação ou documento alterado depois da prévia', async () => {
    const previa = await service.previa('s1', dp);
    futura.DocumentoFerias.push({ id: 'novo-doc', nomeArquivo: 'novo.pdf' });
    await expect(
      service.alterar(
        {
          solicitacaoId: 's1',
          versao: previa.versao,
          modalidade: 'DIAS_20_5_5',
          datasRestantes: ['2027-01-25', '2027-02-01'],
          motivo: 'Ajustar',
        },
        'ip',
        dp,
      ),
    ).rejects.toThrow('Reabra');
    expect(prisma.parcelaFerias.updateMany).not.toHaveBeenCalled();
  });
  it.each([
    ['2027-01-20', '2027-02-01'],
    ['2027-01-28', '2027-02-01'],
    ['2028-01-24', '2028-02-01'],
  ])(
    'aplica antecedência, dias permitidos e limite concessivo: %j',
    async (primeira, segunda) => {
      await expect(
        salvar(service, 'DIAS_20_5_5', [primeira, segunda]),
      ).rejects.toThrow();
      expect(prisma.parcelaFerias.updateMany).not.toHaveBeenCalled();
    },
  );
  it('converte o saldo em venda sem criar parcela de férias de zero dias ou efetivar a venda antes do gestor', async () => {
    await salvar(service, 'DIAS_20_10_VENDIDOS', []);
    expect(prisma.parcelaFerias.createMany).not.toHaveBeenCalled();
    expect(retiradas.status).toBe('FERIAS_RETIRADAS');
    expect(s).toMatchObject({
      abonoPendente: true,
      quantidadeDiasVendidos: 10,
      quantidadeDiasFerias: 20,
      status: 'EM_ANDAMENTO',
    });
    expect(p.diasVendidos).toBe(0);
    await expect(service.aprovarAbono('s1', 'ip', dp)).rejects.toThrow(
      'Somente o gestor',
    );
    await service.aprovarAbono('s1', 'ip', gestor);
    expect(p.diasVendidos).toBe(10);
    expect(s.abonoPendente).toBe(false);
    expect(s.abonoAprovadoEm).toBeInstanceOf(Date);
    await expect(service.aprovarAbono('s1', 'ip', gestor)).rejects.toThrow(
      'Não há abono',
    );
    expect(p.diasVendidos).toBe(10);
  });
  it('não permite desfazer uma venda já aprovada', async () => {
    await salvar(service, 'DIAS_20_10_VENDIDOS', []);
    await service.aprovarAbono('s1', 'ip', gestor);
    await expect(service.previa('s1', dp)).rejects.toThrow('não permite');
  });
  it('saldo já consumido por ajuste anterior não pode ser reutilizado', async () => {
    p.diasUtilizados = 25;
    expect((await service.previa('s1', dp)).opcoes).toEqual([]);
  });
  it.each(['CONCLUIDO', 'CANCELADO', 'REPROVADO'])(
    'bloqueia solicitação %s',
    async (status) => {
      s.status = status;
      await expect(service.previa('s1', dp)).rejects.toThrow('não permite');
    },
  );
  it('bloqueia alteração durante uma parcela em férias', async () => {
    futura.status = 'EM_FERIAS';
    await expect(service.previa('s1', dp)).rejects.toThrow('Aguarde');
  });
});
