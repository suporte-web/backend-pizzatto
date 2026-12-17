import { Injectable } from '@nestjs/common';
import type { DocSalesCreate, DocSalesDocument } from './docsales.types';

export class DocSalesError extends Error {
  constructor(
    message: string,
    public readonly incerto = false,
    public readonly status?: number,
    public readonly validacao?: string,
  ) {
    super(message);
  }
}

@Injectable()
export class DocSalesClient {
  private readonly base = 'https://web.docsales.com/api/v1';

  private async request(
    path: string,
    body?: unknown,
    method?: 'PUT',
  ): Promise<any> {
    const token = process.env.DOCSALES_API_TOKEN?.trim().replace(
      /^Bearer\s+/i,
      '',
    );
    if (!token) throw new DocSalesError('Credencial DocSales não configurada.');
    const mutacao = body !== undefined || !!method;
    let response: Response;
    try {
      response = await fetch(this.base + path, {
        method: method || (mutacao ? 'POST' : 'GET'),
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(mutacao ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(mutacao ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new DocSalesError(
        mutacao
          ? 'Envio sem confirmação. Conferir na DocSales antes de repetir.'
          : 'Não foi possível consultar a DocSales.',
        mutacao,
      );
    }
    if (!response.ok) {
      let validacao: string | undefined;
      if (response.status === 422) {
        try {
          const body = await response.json();
          // Diagnóstico restrito da validação, sem URL, e-mail ou credenciais.
          validacao = JSON.stringify({
            code: body.code,
            error: body.error,
            errors: body.errors,
            message: body.message,
          })
            .replace(/https?:[^\s"<>]+/gi, '[URL]')
            .replace(/[^\s"<>@]+@[^\s"<>@]+/g, '[EMAIL]')
            .replace(/(?:Bearer\s+|token["\s:=]+)[^\s",}]+/gi, '[CREDENCIAL]')
            .slice(0, 2000);
        } catch {
          /* Sem diagnóstico quando o corpo não é JSON. */
        }
      } else await response.body?.cancel();
      throw new DocSalesError(
        `DocSales retornou HTTP ${response.status}.`,
        mutacao && response.status >= 500,
        response.status,
        validacao,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new DocSalesError('Resposta DocSales inválida.', mutacao);
    }
  }

  async usuarios(): Promise<
    Array<{ id: number; name: string; email: string; active?: boolean }>
  > {
    const result = await this.request('/users');
    if (!Array.isArray(result))
      throw new DocSalesError('Lista de usuários DocSales inválida.');
    return result;
  }

  async criar(
    creatorEmail: string,
    document: DocSalesCreate,
  ): Promise<DocSalesDocument> {
    const result = await this.request(
      `/esign/documents?user_email=${encodeURIComponent(creatorEmail)}`,
      { esign_document: document },
    );
    return this.documentoValido(result, true);
  }

  async consultar(id: number): Promise<DocSalesDocument> {
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new DocSalesError('ID DocSales inválido.');
    const result = this.documentoValido(
      await this.request(`/esign/documents/${id}`),
    );
    if (result.id !== id)
      throw new DocSalesError(
        'Documento retornado não corresponde ao solicitado.',
      );
    return result;
  }

  async cancelar(id: number, criador: string) {
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new DocSalesError('ID DocSales inválido.');
    await this.request(
      `/esign/documents/${id}/cancel?user_email=${encodeURIComponent(criador)}`,
      undefined,
      'PUT',
    );
  }

  async reenviar(id: number, criador: string) {
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new DocSalesError('ID DocSales inválido.');
    await this.request(
      `/esign/documents/${id}/resend?user_email=${encodeURIComponent(criador)}`,
      {},
    );
  }

  private documentoValido(result: any, incerto = false): DocSalesDocument {
    if (
      !result ||
      !Number.isSafeInteger(result.id) ||
      result.id <= 0 ||
      typeof result.code !== 'string' ||
      typeof result.status !== 'string' ||
      !Array.isArray(result.signers)
    )
      throw new DocSalesError('Documento DocSales inválido.', incerto);
    return result;
  }

  async baixarPdf(url: string): Promise<Buffer> {
    // Sem Bearer no download: o provedor redireciona para seu armazenamento.
    const hosts = new Set([
      'web.docsales.com',
      'propostas-comerciais-app-production.s3.amazonaws.com',
    ]);
    let current: URL;
    try {
      current = new URL(url);
    } catch {
      throw new DocSalesError('URL de PDF inválida.');
    }
    for (let step = 0; step < 6; step++) {
      if (
        current.protocol !== 'https:' ||
        current.username ||
        current.password ||
        (current.port && current.port !== '443') ||
        !hosts.has(current.hostname)
      )
        throw new DocSalesError('Origem de download não autorizada.');
      let response: Response;
      try {
        response = await fetch(current, {
          redirect: 'manual',
          signal: AbortSignal.timeout(60000),
        });
      } catch {
        throw new DocSalesError('Não foi possível recuperar o PDF.');
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location)
          throw new DocSalesError('Redirecionamento de PDF inválido.');
        try {
          current = new URL(location, current);
        } catch {
          throw new DocSalesError('Redirecionamento de PDF inválido.');
        }
        continue;
      }
      if (
        !response.ok ||
        !response.headers
          .get('content-type')
          ?.toLowerCase()
          .startsWith('application/pdf') ||
        !response.body
      ) {
        await response.body?.cancel();
        throw new DocSalesError('PDF ainda indisponível ou resposta inválida.');
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = response.body.getReader();
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.length;
          if (size > 64 * 1024 * 1024) {
            await reader.cancel();
            throw new Error();
          }
          chunks.push(next.value);
        }
      } catch {
        throw new DocSalesError(
          'Download do PDF interrompido ou acima do limite de 64 MB.',
        );
      }
      const pdf = Buffer.concat(chunks);
      if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-')
        throw new DocSalesError('Conteúdo recebido não é PDF.');
      return pdf;
    }
    throw new DocSalesError('Limite de redirecionamentos excedido.');
  }
}
