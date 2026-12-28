import { BadRequestException, Injectable } from '@nestjs/common';

type CodigoLegenda = { code: string; label: string };

/** Campos consumidos da API v2. Recursos opcionais podem faltar no HTTP 206. */
export interface EstabelecimentoCnpja {
  taxId: string;
  updatedAt: string;
  incorporationDate?: string;
  registrationDate?: string;
  tradeName?: string | null;
  type?: CodigoLegenda;
  status?: CodigoLegenda;
  statusDate?: string;
  statusReason?: CodigoLegenda;
  specialStatus?: CodigoLegenda;
  specialStatusDate?: string;
  company: {
    legalName: string;
    shareCapital?: number;
    legalNature?: CodigoLegenda;
    size?: CodigoLegenda;
    taxRegime?: {
      updatedAt?: string;
      type?: CodigoLegenda;
      simplesNacionalStartDate?: string | null;
      simeiStartDate?: string | null;
    };
    partners?: Array<{
      role?: CodigoLegenda;
      admissionDate?: string | null;
      person?: {
        legalName?: string;
        taxId?: string | null;
        domicileCountry?: CodigoLegenda;
      };
    }>;
  };
  address?: {
    street?: string | null;
    number?: string | null;
    details?: string | null;
    district?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    municipality?: string | null;
    country?: CodigoLegenda;
  };
  primaryActivity?: CodigoLegenda;
  secondaryActivities?: CodigoLegenda[];
  phones?: Array<{ number: string }>;
  emails?: Array<{ address: string }>;
}

export class CnpjaError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class CnpjaService {
  private readonly cache = new Map<
    string,
    { expiraEm: number; dados: Record<string, any> }
  >();
  private readonly pendentes = new Map<string, Promise<Record<string, any>>>();

  async consultar(valor: unknown): Promise<Record<string, any>> {
    const cnpj = String(valor ?? '').replace(/\D/g, '');
    const digito = (base: string, pesos: number[]) => {
      const resto =
        [...base].reduce((total, n, i) => total + Number(n) * pesos[i], 0) % 11;
      return resto < 2 ? 0 : 11 - resto;
    };
    const base = cnpj.slice(0, 12);
    const primeiro = digito(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const segundo = digito(
      base + primeiro,
      [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
    );
    if (
      !/^\d{14}$/.test(cnpj) ||
      /^(\d)\1{13}$/.test(cnpj) ||
      cnpj !== base + primeiro + segundo
    )
      throw new BadRequestException('O CNPJ informado é inválido.');

    const apiKey = process.env.CNPJA_API_KEY?.trim();
    const chave = `${apiKey ? 'autenticado' : 'publico'}:${cnpj}`;
    const salvo = this.cache.get(chave);
    if (salvo && salvo.expiraEm > Date.now())
      return structuredClone(salvo.dados);
    const pendente = this.pendentes.get(chave);
    if (pendente) return structuredClone(await pendente);

    const consulta = this.buscar(cnpj, apiKey);
    this.pendentes.set(chave, consulta);
    try {
      const dados = await consulta;
      if (this.cache.size >= 200)
        this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(chave, { expiraEm: Date.now() + 5 * 60_000, dados });
      return structuredClone(dados);
    } finally {
      this.pendentes.delete(chave);
    }
  }

  private async buscar(
    cnpj: string,
    apiKey?: string,
  ): Promise<Record<string, any>> {
    const url = new URL(`https://api.cnpja.com/v2/establishments/${cnpj}`);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Language': 'pt-BR',
    };
    if (apiKey) {
      headers.Authorization = apiKey; // Chave integral, sem prefixo Bearer.
      url.searchParams.set('expand', 'company.taxRegime');
    }

    let response: Response;
    try {
      response = await fetch(url, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(65_000),
      });
    } catch {
      // Não propaga erros do fetch/provedor, que podem conter credenciais.
      throw new CnpjaError(
        503,
        'A CNPJá não respondeu dentro do prazo ou está indisponível.',
      );
    }
    if (!response.ok) {
      const mensagens: Record<number, string> = {
        400: 'A CNPJá recusou os parâmetros da consulta (HTTP 400).',
        401: 'A chave da CNPJá está inválida, revogada ou é necessária para este CNPJ (HTTP 401).',
        402: 'A cota de consultas da CNPJá foi esgotada (HTTP 402).',
        404: 'CNPJ não encontrado na CNPJá (HTTP 404).',
        429: 'Limite de consultas da CNPJá atingido (HTTP 429).',
      };
      throw new CnpjaError(
        response.status,
        mensagens[response.status] ??
          `A CNPJá não pôde concluir a consulta (HTTP ${response.status}).`,
      );
    }

    let dados: EstabelecimentoCnpja;
    try {
      dados = await response.json();
    } catch {
      throw new CnpjaError(502, 'A CNPJá retornou uma resposta inválida.');
    }
    if (
      dados?.taxId !== cnpj ||
      !dados.company?.legalName?.trim() ||
      !/^\d{7}$/.test(dados.primaryActivity?.code ?? '') ||
      !dados.address?.state
    ) {
      throw new CnpjaError(
        502,
        'A CNPJá retornou dados cadastrais incompletos ou de outro CNPJ.',
      );
    }
    return this.normalizar(dados, response.status === 206);
  }

  private normalizar(
    d: EstabelecimentoCnpja,
    parcial: boolean,
  ): Record<string, any> {
    const empresa = d.company,
      endereco = d.address;
    const regime = empresa.taxRegime;
    const codigo = regime?.type?.code;
    const simples = codigo?.startsWith('SIMPLES_NACIONAL')
      ? true
      : ['ACTUAL_PROFIT', 'PRESUMED_PROFIT', 'ARBITRATED_PROFIT'].includes(
            codigo ?? '',
          )
        ? false
        : null;
    const mei =
      codigo === 'SIMPLES_NACIONAL_SIMEI'
        ? true
        : simples !== null
          ? false
          : null;
    const situacoes: Record<string, number> = {
      ACTIVE: 2,
      CLOSED: 8,
      NONCOMPLIANT: 4,
      SUSPENDED: 3,
      VOID: 1,
    };
    const telefone = (i: number) =>
      d.phones?.[i]?.number?.replace(/^\+55/, '') ?? null;
    const regimes: Record<string, string> = {
      ACTUAL_PROFIT: 'LUCRO_REAL',
      PRESUMED_PROFIT: 'LUCRO_PRESUMIDO',
      ARBITRATED_PROFIT: 'LUCRO_ARBITRADO',
      SIMPLES_NACIONAL: 'SIMPLES_NACIONAL',
      SIMPLES_NACIONAL_HYBRID: 'SIMPLES_NACIONAL',
      SIMPLES_NACIONAL_SIMEI: 'MEI',
    };
    return {
      cnpj: d.taxId,
      razao_social: empresa.legalName,
      nome_fantasia: d.tradeName ?? null,
      data_inicio_atividade: d.incorporationDate ?? d.registrationDate ?? null,
      situacao_cadastral: situacoes[d.status?.code ?? ''] ?? null,
      descricao_situacao_cadastral: d.status?.label?.toUpperCase() ?? null,
      data_situacao_cadastral: d.statusDate ?? null,
      descricao_motivo_situacao_cadastral: d.statusReason?.label ?? null,
      situacao_especial: d.specialStatus?.label ?? null,
      data_situacao_especial: d.specialStatusDate ?? null,
      cnae_fiscal: d.primaryActivity?.code ?? null,
      cnae_fiscal_descricao: d.primaryActivity?.label ?? null,
      cnaes_secundarios: (d.secondaryActivities ?? []).map((a) => ({
        codigo: a.code,
        descricao: a.label,
      })),
      qsa: (empresa.partners ?? []).map((s) => ({
        nome_socio: s.person?.legalName ?? '',
        cnpj_cpf_do_socio: s.person?.taxId ?? null,
        qualificacao_socio: s.role?.label ?? null,
        codigo_qualificacao_socio: s.role?.code ?? null,
        data_entrada_sociedade: s.admissionDate ?? null,
        pais: s.person?.domicileCountry?.label ?? null,
      })),
      natureza_juridica: empresa.legalNature?.label ?? null,
      codigo_natureza_juridica: empresa.legalNature?.code ?? null,
      porte: empresa.size?.label ?? null,
      descricao_porte: empresa.size?.label ?? null,
      capital_social: empresa.shareCapital ?? null,
      identificador_matriz_filial:
        d.type?.code === 'HEAD' ? 1 : d.type?.code === 'BRANCH' ? 2 : null,
      descricao_identificador_matriz_filial: d.type?.label ?? null,
      pais: endereco?.country?.label ?? null,
      logradouro: endereco?.street ?? null,
      numero: endereco?.number ?? null,
      complemento: endereco?.details ?? null,
      bairro: endereco?.district ?? null,
      municipio: endereco?.city ?? null,
      codigo_municipio_ibge: endereco?.municipality ?? null,
      uf: endereco?.state ?? null,
      cep: endereco?.postalCode ?? null,
      email: d.emails?.[0]?.address ?? null,
      ddd_telefone_1: telefone(0),
      ddd_telefone_2: telefone(1),
      opcao_pelo_simples: simples,
      opcao_pelo_mei: mei,
      data_opcao_pelo_simples: regime?.simplesNacionalStartDate ?? null,
      data_opcao_pelo_mei: regime?.simeiStartDate ?? null,
      data_exclusao_do_simples: null,
      simplesStatus:
        simples === true ? 'SIM' : simples === false ? 'NÃO' : 'NÃO INFORMADO',
      ie: null, // Inscrições estaduais não são solicitadas por esta integração.
      atualizado_em: d.updatedAt,
      cnpja_regime_tributario: regime?.type ?? null,
      regimeTributario: regimes[codigo ?? ''] ?? 'NAO_IDENTIFICADO',
      cnpja_regime_atualizado_em: regime?.updatedAt ?? null,
      cnpja_resposta_parcial: parcial,
    };
  }
}
