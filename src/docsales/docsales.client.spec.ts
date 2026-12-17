import { DocSalesClient, DocSalesError } from './docsales.client';

describe('DocSalesClient', () => {
  let client: DocSalesClient;
  let fetchMock: jest.SpyInstance;
  const originalToken = process.env.DOCSALES_API_TOKEN;
  beforeEach(() => {
    client = new DocSalesClient();
    process.env.DOCSALES_API_TOKEN = 'credencial-ficticia';
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => {
    fetchMock.mockRestore();
    if (originalToken === undefined) delete process.env.DOCSALES_API_TOKEN;
    else process.env.DOCSALES_API_TOKEN = originalToken;
  });
  it('não inicializa conexão sem operação explícita', () => {
    new DocSalesClient();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('bloqueia ID inválido antes da consulta', async () => {
    await expect(client.consultar(-1)).rejects.toThrow('ID');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('não segue redirecionamento na API autenticada', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ id: 1, code: 'TESTE', status: 'sent', signers: [] }),
    );
    await client.consultar(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://web.docsales.com/api/v1/esign/documents/1',
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: 'Bearer credencial-ficticia',
        }),
      }),
    );
  });
  it('não propaga o conteúdo de erros do provedor', async () => {
    fetchMock.mockResolvedValue(
      new Response('token=segredo https://url-privada', { status: 403 }),
    );
    await expect(client.consultar(1)).rejects.toThrow(
      'DocSales retornou HTTP 403.',
    );
  });
  it('marca criação com timeout como incerta sem repetir', async () => {
    fetchMock.mockRejectedValue(new Error('timeout com dados privados'));
    await expect(
      client.criar('criador@example.com', {} as any),
    ).rejects.toMatchObject({ incerto: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('marca criação com JSON inválido como incerta', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>inválido</html>', { status: 201 }),
    );
    await expect(
      client.criar('criador@example.com', {} as any),
    ).rejects.toMatchObject({ incerto: true });
  });
  it('rejeita documento diferente do solicitado', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ id: 2, code: 'TESTE', status: 'sent', signers: [] }),
    );
    await expect(client.consultar(1)).rejects.toThrow('não corresponde');
  });
  it('preserva HTTP 500 como envio incerto e não repete a criação', async () => {
    fetchMock.mockResolvedValue(new Response('erro interno', { status: 500 }));
    await expect(client.criar('criador@example.com', {} as any)).rejects.toMatchObject({ status: 500, incerto: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([
    'http://web.docsales.com/a.pdf',
    'https://127.0.0.1/a.pdf',
    'https://web.docsales.com.evil.test/a.pdf',
    'https://user:pass@web.docsales.com/a.pdf',
    'https://web.docsales.com:8443/a.pdf',
  ])('rejeita origem de PDF não autorizada: %s', async (url) => {
    await expect(client.baixarPdf(url)).rejects.toBeInstanceOf(DocSalesError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('bloqueia redirecionamento para origem arbitrária', async () => {
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.test/a.pdf' },
      }),
    );
    await expect(
      client.baixarPdf('https://web.docsales.com/a.pdf'),
    ).rejects.toThrow('não autorizada');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('baixa do armazenamento sem encaminhar Bearer', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location:
              'https://propostas-comerciais-app-production.s3.amazonaws.com/final.pdf',
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response('%PDF-1.7\nTESTE', {
          headers: { 'content-type': 'application/pdf' },
        }),
      );
    expect(
      (await client.baixarPdf('https://web.docsales.com/final.pdf')).toString(),
    ).toContain('%PDF-');
    for (const call of fetchMock.mock.calls)
      expect(call[1].headers).toBeUndefined();
  });
  it('rejeita conteúdo HTML disfarçado de PDF', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>erro</html>', {
        headers: { 'content-type': 'application/pdf' },
      }),
    );
    await expect(
      client.baixarPdf('https://web.docsales.com/a.pdf'),
    ).rejects.toThrow('não é PDF');
  });
});
