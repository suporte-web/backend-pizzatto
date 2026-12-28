jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), {
  virtual: true,
});
import { CnpjConsultaService } from './cnpjConsulta.service';
import { CnpjaError } from './cnpja.service';

const cnpj = '37335118000180';
const dadosCnpja = () => ({
  cnpj,
  razao_social: 'EMPRESA CNPJA LTDA',
  cnae_fiscal: '4930202',
  cnae_fiscal_descricao: 'Transporte de cargas',
  uf: 'PR',
  regimeTributario: 'LUCRO_REAL',
  cnpja_regime_tributario: { code: 'ACTUAL_PROFIT', label: 'Lucro Real' },
  opcao_pelo_simples: false,
  opcao_pelo_mei: false,
  cnpja_regime_atualizado_em: '2026-12-27T12:00:00Z',
  cnaes_secundarios: [],
  qsa: [{ nome_socio: 'Sócio Teste' }],
});
const fonte = (dados: any, nome = 'BrasilAPI / Receita Federal') => ({
  fonte: nome,
  status: 'SUCESSO',
  dados,
  consultadoEm: new Date().toISOString(),
});

describe('CNPJá na consulta principal', () => {
  let service: CnpjConsultaService;
  const cnpja = { consultar: jest.fn() };
  const simples = { consultar: jest.fn() };
  const prisma = { cnpjSimplesVerificacao: { findFirst: jest.fn() } };
  const referenciaOriginal = process.env.CNPJ_EMPRESA_REFERENCIA;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.CNPJ_EMPRESA_REFERENCIA = cnpj;
    cnpja.consultar.mockResolvedValue(dadosCnpja());
    prisma.cnpjSimplesVerificacao.findFirst.mockResolvedValue(null);
    service = new CnpjConsultaService(
      prisma as any,
      simples as any,
      cnpja as any,
    );
    for (const metodo of [
      'consultarReclameAqui',
      'consultarDatajud',
      'consultarCertidaoFederal',
      'consultarCertidaoEstadual',
    ])
      jest.spyOn(service as any, metodo).mockResolvedValue(fonte({}, metodo));
    jest
      .spyOn(service as any, 'consultarReceitaComFallback')
      .mockResolvedValue(fonte(dadosCnpja()));
    jest
      .spyOn(service as any, 'consultarMinhaReceita')
      .mockResolvedValue(fonte({}, 'Minha Receita'));
    jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Rede não permitida neste teste'));
  });
  afterEach(() => {
    if (referenciaOriginal === undefined)
      delete process.env.CNPJ_EMPRESA_REFERENCIA;
    else process.env.CNPJ_EMPRESA_REFERENCIA = referenciaOriginal;
    jest.restoreAllMocks();
  });

  it('mantém cadastro, regime, Simples/MEI e classificação provenientes da CNPJá', async () => {
    const result = await service.consultar(cnpj, 'CNPJA');
    expect(result.data).toMatchObject({
      razao_social: 'EMPRESA CNPJA LTDA',
      regimeTributario: 'LUCRO_REAL',
      opcao_pelo_simples: false,
      opcao_pelo_mei: false,
      simplesStatus: 'NÃO',
      qsa: [{ nome_socio: 'Sócio Teste' }],
    });
    expect(result.data.classificacaoNicho.pontuacao).toBeGreaterThan(0);
    expect(result.consultas.receita.fonte).toBe('CNPJá v2');
    expect(result.consultas.simples.dados).toMatchObject({
      fonte: 'CNPJá v2',
      optanteSimples: false,
      optanteMei: false,
      verificacao: 'INDICADO_POR_API',
    });
    expect(cnpja.consultar).toHaveBeenCalledWith(cnpj);
    expect(simples.consultar).not.toHaveBeenCalled();
    expect((service as any).consultarReceitaComFallback).not.toHaveBeenCalled();
    expect((service as any).consultarMinhaReceita).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('não converte regime ausente em não optante e mantém o resultado parcial', async () => {
    cnpja.consultar.mockResolvedValue({
      ...dadosCnpja(),
      regimeTributario: 'NAO_IDENTIFICADO',
      opcao_pelo_simples: null,
      opcao_pelo_mei: null,
      cnpja_regime_tributario: null,
      cnpja_resposta_parcial: true,
    });
    const result = await service.consultar(cnpj, 'CNPJA');
    expect(result.data).toMatchObject({
      regimeTributario: 'NAO_IDENTIFICADO',
      opcao_pelo_simples: null,
      opcao_pelo_mei: null,
      cnpja_resposta_parcial: true,
    });
    expect(result.consultas.simples.dados?.verificacao).toBe(
      'NAO_IDENTIFICADO',
    );
  });

  it('mantém as consultas complementares existentes', async () => {
    const result = await service.consultar(cnpj, 'CNPJA');
    expect(result.consultas.reclameAqui.status).toBe('SUCESSO');
    expect(result.consultas.datajud.status).toBe('SUCESSO');
    expect((service as any).consultarCertidaoEstadual).toHaveBeenCalledWith(
      cnpj,
      'PR',
    );
  });

  it('usa cache da empresa de referência sem confundir a fonte', async () => {
    await service.consultar(cnpj, 'CNPJA');
    await service.consultar(cnpj, 'CNPJA');
    // Duas empresas consultadas e uma leitura da referência, guardada por 24h.
    expect(cnpja.consultar).toHaveBeenCalledTimes(3);
    expect((service as any).cacheEmpresaReferencia.fonteCadastral).toBe(
      'CNPJA',
    );
  });

  it('retorna falha da CNPJá sem consultar fontes cadastrais alternativas', async () => {
    cnpja.consultar.mockRejectedValue(new CnpjaError(402, 'Cota esgotada'));
    await expect(service.consultar(cnpj, 'CNPJA')).rejects.toMatchObject({
      status: 502,
    });
    expect((service as any).consultarReceitaComFallback).not.toHaveBeenCalled();
    expect((service as any).consultarMinhaReceita).not.toHaveBeenCalled();
    expect(simples.consultar).not.toHaveBeenCalled();
  });

  it('preserva o contrato antigo para chamadas sem seleção de fonte', async () => {
    simples.consultar.mockResolvedValue({
      optanteSimples: true,
      optanteMei: false,
      verificacao: 'INDICADO_POR_API',
      fonte: 'Fontes anteriores',
      requerConfirmacaoOficial: true,
    });
    const result = await service.consultar(cnpj);
    expect(result.data.regimeTributario).toBe('SIMPLES_NACIONAL');
    expect(simples.consultar).toHaveBeenCalled();
    expect(cnpja.consultar).not.toHaveBeenCalled();
  });

  it('recusa fonte desconhecida antes de consultar ou acessar o banco', async () => {
    await expect(service.consultar(cnpj, 'OUTRA' as any)).rejects.toMatchObject(
      { status: 400 },
    );
    expect(cnpja.consultar).not.toHaveBeenCalled();
    expect(prisma.cnpjSimplesVerificacao.findFirst).not.toHaveBeenCalled();
  });
});
