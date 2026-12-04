import { ErroZeev, PdiZeevClient } from './pdi-zeev.client';

describe('Cliente Zeev e identidade do solicitante', () => {
  const originalFetch = global.fetch;
  const envToken = process.env.TOKEN_ZEEV_PROMOTION,
    envId = process.env.ZEEV_ID;
  let mock: jest.Mock;
  const response = (body: unknown, status = 200) =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }) as Response;
  beforeEach(() => {
    process.env.TOKEN_ZEEV_PROMOTION = 'credencial-ficticia-integracao';
    process.env.ZEEV_ID = '268';
    mock = jest.fn();
    global.fetch = mock;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    if (envToken === undefined) delete process.env.TOKEN_ZEEV_PROMOTION;
    else process.env.TOKEN_ZEEV_PROMOTION = envToken;
    if (envId === undefined) delete process.env.ZEEV_ID;
    else process.env.ZEEV_ID = envId;
  });
  const pessoa = {
    id: 123,
    username: 'gestor',
    name: 'Gestor de teste',
    email: 'gestor@example.invalid',
    isActive: true,
    isLocked: false,
  };
  it('resolve por e-mail confiável e usa o token personificado, sem substituir o gestor pela integração', async () => {
    mock
      .mockResolvedValueOnce(response([pessoa]))
      .mockResolvedValueOnce(
        response({
          current: { temporaryToken: 'NAO_USAR_ADMIN' },
          impersonate: {
            id: 123,
            username: 'gestor',
            temporaryToken: 'GESTOR_PERSONIFICADO',
          },
        }),
      )
      .mockResolvedValueOnce(response([{ id: 268, deploy: true, version: 1 }]))
      .mockResolvedValueOnce(response({ id: 900 }));
    const client = new PdiZeevClient();
    const contexto = await client.contexto(pessoa.email);
    expect(contexto.solicitante.id).toBe(123);
    expect(mock.mock.calls[1][0]).toBe(
      'https://pizzattolog.zeev.it/api/2/tokens/impersonate/123',
    );
    expect(await client.criar(contexto, { flowId: 268 })).toBe(900);
    const options = mock.mock.calls[3][1];
    expect(options.headers.Authorization).toBe('Bearer GESTOR_PERSONIFICADO');
    expect(options.redirect).toBe('error');
    expect(options.method).toBe('POST');
  });
  it('bloqueia cadastro ambíguo, inativo, bloqueado ou sem correspondência de e-mail', async () => {
    for (const users of [
      [],
      [pessoa, pessoa],
      [{ ...pessoa, isActive: false }],
      [{ ...pessoa, isLocked: true }],
      [{ ...pessoa, email: 'outra@example.invalid' }],
    ]) {
      mock.mockReset().mockResolvedValueOnce(response(users));
      await expect(
        new PdiZeevClient().contexto(pessoa.email),
      ).rejects.toBeInstanceOf(ErroZeev);
      expect(mock).toHaveBeenCalledTimes(1);
    }
  });
  it('recusa personificação de outra pessoa e falta de permissão para iniciar o processo', async () => {
    mock
      .mockResolvedValueOnce(response([pessoa]))
      .mockResolvedValueOnce(
        response({
          impersonate: {
            id: 999,
            username: 'outro',
            temporaryToken: 'NAO_USAR',
          },
        }),
      );
    await expect(new PdiZeevClient().contexto(pessoa.email)).rejects.toThrow(
      'personificação',
    );
    mock
      .mockReset()
      .mockResolvedValueOnce(response([pessoa]))
      .mockResolvedValueOnce(
        response({
          impersonate: {
            id: 123,
            username: 'gestor',
            temporaryToken: 'FICTICIO',
          },
        }),
      )
      .mockResolvedValueOnce(response([{ id: 100 }]));
    await expect(new PdiZeevClient().contexto(pessoa.email)).rejects.toThrow(
      'não está disponível',
    );
  });
  it.each([400, 401, 403, 404, 429, 500, 503])(
    'não repete a criação e não expõe o corpo de erro HTTP %s',
    async (status) => {
      mock.mockResolvedValueOnce(
        response({ message: 'TOKEN_SECRETO_SALARIO_E_CPF' }, status),
      );
      let error: any;
      try {
        await new PdiZeevClient().criar(
          { token: 'delegado', flowId: 268, solicitante: pessoa },
          {},
        );
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ErroZeev);
      expect(error.incerto).toBe(status >= 500);
      expect(error.message).not.toContain('TOKEN_SECRETO');
      expect(mock).toHaveBeenCalledTimes(1);
    },
  );
  it('resultado de rede ou resposta sem protocolo é incerto e não permite repetição automática', async () => {
    const ctx = { token: 'delegado', flowId: 268, solicitante: pessoa };
    mock.mockRejectedValueOnce(new Error('timeout'));
    await expect(new PdiZeevClient().criar(ctx, {})).rejects.toMatchObject({
      incerto: true,
    });
    expect(mock).toHaveBeenCalledTimes(1);
    mock.mockReset().mockResolvedValueOnce(response({}));
    await expect(new PdiZeevClient().criar(ctx, {})).rejects.toMatchObject({
      incerto: true,
    });
  });
});
