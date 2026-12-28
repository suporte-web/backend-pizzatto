import { CnpjaError, CnpjaService } from './cnpja.service';

const cnpj = '37335118000180';
const cadastro = () => ({
  taxId: cnpj,
  updatedAt: '2026-12-20T12:00:00Z',
  incorporationDate: '2020-06-05',
  company: {
    legalName: 'EMPRESA DE TESTE LTDA',
    shareCapital: 10000,
    legalNature: { code: '2062', label: 'Sociedade Empresária Limitada' },
    size: { code: 'SMALL', label: 'Empresa de Pequeno Porte' },
    taxRegime: {
      type: { code: 'SIMPLES_NACIONAL_SIMEI', label: 'SIMEI' },
      simplesNacionalStartDate: '2020-06-05',
      simeiStartDate: '2020-06-05',
    },
    partners: [
      {
        role: { code: '49', label: 'Sócio-Administrador' },
        person: { legalName: 'Sócio Teste', taxId: '***000000**' },
        admissionDate: '2020-06-05',
      },
    ],
  },
  type: { code: 'HEAD', label: 'Matriz' },
  status: { code: 'ACTIVE', label: 'Ativa' },
  address: {
    street: 'Rua Teste',
    number: '10',
    city: 'Curitiba',
    state: 'PR',
    postalCode: '80000000',
  },
  primaryActivity: { code: '4930202', label: 'Transporte de cargas' },
  secondaryActivities: [
    { code: '6201501', label: 'Desenvolvimento de software' },
  ],
  phones: [{ number: '+554130000000' }],
  emails: [{ address: 'teste@example.com' }],
});

describe('CnpjaService — consulta isolada v2', () => {
  let service: CnpjaService;
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  const apiKeyOriginal = process.env.CNPJA_API_KEY;
  const responder = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

  beforeEach(() => {
    delete process.env.CNPJA_API_KEY;
    service = new CnpjaService();
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => {
    if (apiKeyOriginal === undefined) delete process.env.CNPJA_API_KEY;
    else process.env.CNPJA_API_KEY = apiKeyOriginal;
    jest.restoreAllMocks();
  });

  it('consulta somente o endpoint público v2, sem parâmetros nem chave', async () => {
    const fixture = cadastro();
    delete (fixture.company as any).taxRegime;
    responder(fixture);
    const dados = await service.consultar('37.335.118/0001-80');
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`https://api.cnpja.com/v2/establishments/${cnpj}`);
    expect(options?.headers).not.toHaveProperty('Authorization');
    expect(options?.redirect).toBe('error');
    expect(dados).toMatchObject({
      razao_social: 'EMPRESA DE TESTE LTDA',
      cnae_fiscal: '4930202',
      uf: 'PR',
      opcao_pelo_simples: null,
      opcao_pelo_mei: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('envia a chave integral só ao provedor e normaliza cadastro, sócios e tributação', async () => {
    process.env.CNPJA_API_KEY = ' chave-ficticia ';
    responder(cadastro());
    const dados = await service.consultar(cnpj);
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      `https://api.cnpja.com/v2/establishments/${cnpj}?expand=company.taxRegime`,
    );
    expect(options?.headers).toMatchObject({ Authorization: 'chave-ficticia' });
    expect(dados).toMatchObject({
      opcao_pelo_simples: true,
      opcao_pelo_mei: true,
      capital_social: 10000,
      data_opcao_pelo_simples: '2020-06-05',
      data_opcao_pelo_mei: '2020-06-05',
      ddd_telefone_1: '4130000000',
      situacao_cadastral: 2,
    });
    expect(dados.qsa[0]).toMatchObject({
      nome_socio: 'Sócio Teste',
      qualificacao_socio: 'Sócio-Administrador',
      cnpj_cpf_do_socio: '***000000**',
    });
    expect(dados.cnaes_secundarios[0].codigo).toBe('6201501');
    expect(JSON.stringify(dados)).not.toContain('chave-ficticia');
  });

  it.each(['', '123', '00000000000000', '37335118000181'])(
    'recusa CNPJ inválido antes de chamar o provedor: %s',
    async (valor) => {
      await expect(service.consultar(valor)).rejects.toThrow(
        'CNPJ informado é inválido',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('rejeita resposta de outro CNPJ', async () => {
    responder({ ...cadastro(), taxId: '11222333000181' });
    await expect(service.consultar(cnpj)).rejects.toThrow('outro CNPJ');
  });

  it('rejeita cadastro sem campos necessários à análise', async () => {
    responder({ ...cadastro(), primaryActivity: null });
    await expect(service.consultar(cnpj)).rejects.toThrow('incompletos');
  });

  it('preserva ausência de regime como desconhecido no sucesso parcial', async () => {
    const fixture = cadastro();
    delete (fixture.company as any).taxRegime;
    responder(fixture, 206);
    const dados = await service.consultar(cnpj);
    expect(dados.cnpja_resposta_parcial).toBe(true);
    expect(dados.opcao_pelo_simples).toBeNull();
    expect(dados.opcao_pelo_mei).toBeNull();
  });

  it.each([
    ['SIMPLES_NACIONAL', true, false],
    ['SIMPLES_NACIONAL_HYBRID', true, false],
    ['ACTUAL_PROFIT', false, false],
    ['PRESUMED_PROFIT', false, false],
    ['NOT_APPLICABLE', null, null],
  ])(
    'normaliza o regime %s sem inventar opção quando desconhecido',
    async (code, simples, mei) => {
      const fixture = cadastro();
      fixture.company.taxRegime.type.code = code as string;
      responder(fixture);
      expect(await service.consultar(cnpj)).toMatchObject({
        opcao_pelo_simples: simples,
        opcao_pelo_mei: mei,
      });
    },
  );

  it.each([400, 401, 402, 404, 429, 500, 504])(
    'trata HTTP %s sem repetir nem chamar outra fonte',
    async (status) => {
      responder({ message: 'mensagem-externa-com-chave-secreta' }, status);
      await expect(service.consultar(cnpj)).rejects.toMatchObject({ status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await service
        .consultar(cnpj)
        .catch((e) => expect(e.message).not.toContain('mensagem-externa'));
      expect(fetchMock).toHaveBeenCalledTimes(2); // Falhas não são guardadas no cache.
    },
  );

  it('não revela mensagem do erro de rede', async () => {
    fetchMock.mockRejectedValue(new Error('erro com chave-secreta'));
    await expect(service.consultar(cnpj)).rejects.toThrow(CnpjaError);
    await service
      .consultar(cnpj)
      .catch((e) => expect(e.message).not.toContain('chave-secreta'));
  });

  it('rejeita JSON inválido', async () => {
    fetchMock.mockResolvedValue(new Response('html inválido'));
    await expect(service.consultar(cnpj)).rejects.toThrow('resposta inválida');
  });

  it('reutiliza consultas simultâneas e cache por cinco minutos sem compartilhar mutações', async () => {
    responder(cadastro());
    const [a, b] = await Promise.all([
      service.consultar(cnpj),
      service.consultar(cnpj),
    ]);
    a.razao_social = 'ALTERADO';
    expect(b.razao_social).toBe('EMPRESA DE TESTE LTDA');
    expect((await service.consultar(cnpj)).razao_social).toBe(
      'EMPRESA DE TESTE LTDA',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    responder(cadastro());
    await service.consultar(cnpj);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('não reutiliza resultado público depois de configurar uma chave', async () => {
    responder(cadastro());
    await service.consultar(cnpj);
    process.env.CNPJA_API_KEY = 'nova-chave-ficticia';
    responder(cadastro());
    await service.consultar(cnpj);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
