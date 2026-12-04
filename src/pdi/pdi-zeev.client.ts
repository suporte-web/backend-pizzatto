import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { CAMPOS_PROMOCAO, CampoPromocao } from './pdi-promocao-regras';

export class ErroZeev extends Error {
  constructor(
    message: string,
    public readonly incerto = false,
    public readonly status?: number,
  ) {
    super(message);
  }
}
type Solicitante = {
  id: number;
  name: string;
  username: string;
  email: string;
};
export type ContextoZeev = {
  token: string;
  solicitante: Solicitante;
  flowId: number;
  versao?: number;
};
@Injectable()
export class PdiZeevClient {
  private readonly base = 'https://pizzattolog.zeev.it';
  private cache?: { flowId: number; expires: number; campos: CampoPromocao[] };
  configuracao() {
    const token = process.env.TOKEN_ZEEV_PROMOTION?.trim().replace(
      /^Bearer\s+/i,
      '',
    );
    const flowId = Number(process.env.ZEEV_ID);
    if (!token || !Number.isInteger(flowId) || flowId <= 0)
      throw new ServiceUnavailableException(
        'A integração com o Zeev está indisponível. Solicite à equipe responsável a verificação da credencial e do processo configurado.',
      );
    return { token, flowId };
  }
  private async requisitar(path: string, token: string, body?: unknown) {
    let response: Response;
    try {
      response = await fetch(this.base + path, {
        method: body === undefined ? 'GET' : 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new ErroZeev(
        body === undefined
          ? 'Não foi possível consultar o Zeev. Tente novamente.'
          : 'O envio ficou sem confirmação. Confira o protocolo no Zeev antes de qualquer nova tentativa.',
        body !== undefined,
      );
    }
    if (!response.ok) {
      // Nunca propagar corpo/headers de erro: podem conter tokens ou dados salariais.
      const mensagem =
        response.status === 401
          ? 'Credencial Zeev inválida ou expirada.'
          : response.status === 403
            ? 'O usuário não tem permissão para esta operação no Zeev.'
            : response.status === 404
              ? 'Processo ou cadastro não encontrado no Zeev.'
              : response.status === 429
                ? 'Limite de consultas do Zeev atingido. Tente novamente mais tarde.'
                : 'O Zeev recusou a operação. Confira os campos, a publicação e as permissões do processo.';
      throw new ErroZeev(
        mensagem,
        body !== undefined && response.status >= 500,
        response.status,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new ErroZeev(
        'Resposta do Zeev sem confirmação válida.',
        body !== undefined,
      );
    }
  }
  async campos() {
    const { token, flowId } = this.configuracao();
    if (this.cache?.flowId === flowId && this.cache.expires > Date.now())
      return this.cache.campos;
    const elements = await this.requisitar(
      `/api/2/flows/${flowId}/design/elements`,
      token,
    );
    const start = Array.isArray(elements)
      ? elements.find((e) => e.type === 'Início')
      : null;
    if (!start?.title || !start.buttons?.includes('Enviar requisição'))
      throw new ErroZeev(
        'Evento de início do processo incompatível com a promoção.',
      );
    const form = await this.requisitar(
      `/api/2/flows/${flowId}/design/form`,
      token,
    );
    if (!Array.isArray(form))
      throw new ErroZeev('Definição do formulário indisponível.');
    const inicial = form.filter(
      (f) => Array.isArray(f.tasks) && f.tasks.includes(start.title),
    );
    if (inicial.some((f) => f.required && !CAMPOS_PROMOCAO.includes(f.name)))
      throw new ErroZeev(
        'O formulário inicial do Zeev mudou. Revise o mapeamento da integração.',
      );
    const campos = CAMPOS_PROMOCAO.map((name) => {
      const f = inicial.find((f) => f.name === name);
      if (!f || !Number.isInteger(f.fieldId))
        throw new ErroZeev('O formulário do Zeev mudou. Revise o mapeamento.');
      return {
        name,
        fieldId: f.fieldId,
        label: f.label || name,
        typeName: f.typeName,
        required: !!f.required,
        maxLength: f.maxLength || undefined,
        attributes: Array.isArray(f.attributes)
          ? f.attributes.filter((v) => typeof v === 'string')
          : [],
      } as CampoPromocao;
    });
    this.cache = { flowId, campos, expires: Date.now() + 5 * 60000 };
    return campos;
  }
  async contexto(email: string): Promise<ContextoZeev> {
    const { token, flowId } = this.configuracao();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new ErroZeev(
        'O gestor precisa possuir e-mail corporativo válido no cadastro do AD.',
      );
    const query = new URLSearchParams({
      isActive: 'true',
      $filter: `tolower(email) eq '${email.toLowerCase().replace(/'/g, "''")}'`,
      $select: 'id,name,username,email,isActive,isLocked',
      $top: '2',
    });
    const users = await this.requisitar(`/api/2/users?${query}`, token);
    if (
      !Array.isArray(users) ||
      users.length !== 1 ||
      users[0].email?.toLowerCase() !== email.toLowerCase() ||
      !users[0].isActive ||
      users[0].isLocked ||
      !Number.isInteger(users[0].id)
    )
      throw new ErroZeev(
        'Não foi possível identificar uma única conta ativa do gestor no Zeev pelo e-mail corporativo. Regularize o cadastro.',
      );
    const user = users[0];
    if (
      typeof user.name !== 'string' ||
      !user.name.trim() ||
      typeof user.username !== 'string' ||
      !user.username.trim()
    )
      throw new ErroZeev('O cadastro do gestor no Zeev está incompleto.');
    const delegated = await this.requisitar(
      `/api/2/tokens/impersonate/${user.id}`,
      token,
    );
    const person = delegated?.impersonate;
    if (
      person?.id !== user.id ||
      person?.username?.toLowerCase() !== user.username?.toLowerCase() ||
      typeof person?.temporaryToken !== 'string' ||
      !person.temporaryToken.trim()
    )
      throw new ErroZeev(
        'O Zeev não autorizou a personificação do gestor. Verifique a permissão da credencial de integração.',
      );
    const flows = await this.requisitar(
      '/api/2/requests/flows',
      person.temporaryToken,
    );
    const flow = Array.isArray(flows)
      ? flows.find((f) => f.id === flowId)
      : null;
    if (!flow || flow.deploy === false)
      throw new ErroZeev(
        `O processo ${flowId} não está disponível para abertura pelo gestor no Zeev. Confira a publicação e as permissões.`,
      );
    return {
      token: person.temporaryToken,
      flowId,
      versao: flow.version,
      solicitante: {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
      },
    };
  }
  async criar(contexto: ContextoZeev, body: unknown) {
    const result = await this.requisitar(
      '/api/2/instances',
      contexto.token,
      body,
    );
    if (!Number.isInteger(result?.id) || result.id <= 0)
      throw new ErroZeev(
        'Envio sem protocolo válido. Confira o Zeev antes de reenviar.',
        true,
      );
    return result.id as number;
  }
  consultar(instanciaId: number) {
    const { token } = this.configuracao();
    const query = new URLSearchParams({
      formFieldNames: 'justificativaDaPromocao',
    });
    return this.requisitar(`/api/2/instances/${instanciaId}?${query}`, token);
  }
}
