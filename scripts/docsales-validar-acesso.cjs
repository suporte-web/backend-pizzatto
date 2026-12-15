// Diagnóstico de leitura. Não cria documentos, envia convites ou altera webhooks.
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const root = path.resolve(__dirname, '..');
const origin = 'https://web.docsales.com';

function framePolicy(headers) {
  const csp = headers.get('content-security-policy') || '';
  return {
    xFrameOptions: headers.get('x-frame-options'),
    frameAncestors: csp.match(/(?:^|;)\s*frame-ancestors\s+([^;]+)/i)?.[1] || null,
  };
}

async function probe(url) {
  // Redirecionamentos limitados ao provedor; nunca encaminha credenciais de API.
  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const next = new URL(response.headers.get('location'), url);
      if (next.origin !== origin || next.username || next.password) {
        return { status: response.status, externalRedirect: true, conclusion: 'PENDENTE' };
      }
      url = next;
      continue;
    }
    const policy = framePolicy(response.headers);
    const finalPath = new URL(url).pathname;
    await response.body?.cancel();
    return {
      status: response.status,
      destination: finalPath.startsWith('/approval/') ? 'approval' : finalPath.startsWith('/users/sign_in') ? 'login' : 'other',
      ...policy,
      // A ausência de restrição não demonstra suporte oficial nem assinatura funcional.
      conclusion: 'PENDENTE_CONFIRMACAO_OFICIAL_E_TESTE_NO_NAVEGADOR',
    };
  }
  return { conclusion: 'PENDENTE_LIMITE_DE_REDIRECIONAMENTOS' };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--signer-url-file')) {
    throw new Error('Uso: node scripts/docsales-validar-acesso.cjs [--signer-url-file caminho-local]');
  }
  // Link privado somente em arquivo local ignorado pelo Git; nunca é impresso.
  let signerUrl;
  if (args.length) {
    signerUrl = new URL(fs.readFileSync(path.resolve(args[1]), 'utf8').trim());
    if (signerUrl.origin !== origin || !signerUrl.pathname.startsWith('/approval/') || signerUrl.username || signerUrl.password) {
      throw new Error('O arquivo deve conter um link HTTPS individual de assinatura do DocSales.');
    }
  }
  const response = await fetch(origin + '/api-docs/v1/docsales-swagger.yml?locale=pt', {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('Não foi possível consultar o contrato público: HTTP ' + response.status);
  const schema = yaml.load(await response.text());
  const document = schema.definitions?.EsignDocument?.properties;
  const result = {
    checkedAt: new Date().toISOString(),
    mode: 'LEITURA_SEM_ENVIO',
    contract: {
      createDocument: !!schema.paths?.['/esign/documents']?.post,
      documentDetails: !!schema.paths?.['/esign/documents/{id}']?.get,
      signerUrl: !!document?.signers?.items?.properties?.url_to_sign,
      signedPdf: !!document?.approval?.properties?.pdf_url,
      sessionEndpoints: Object.keys(schema.paths || {}).filter(p => /session|embed/i.test(p)),
    },
    publicDocumentation: await probe(new URL(origin + '/api-docs/index.html')),
    invalidApprovalControl: await probe(new URL(origin + '/approval/00000000-0000-0000-0000-000000000000')),
    signer: signerUrl ? await probe(signerUrl) : { conclusion: 'NAO_TESTADO_SEM_LINK_VALIDO' },
    note: 'Os controles públicos não comprovam a política de um link válido. Acessar um link válido pode registrar leitura no provedor. Nenhum documento foi assinado por este script.',
  };
  const directory = path.join(root, '.temp');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'docsales-validacao-acesso.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

main().catch(() => {
  // Erros de fetch podem incluir a URL individual; não imprimir stack ou mensagem original.
  console.error('A validação não foi concluída. Confira os argumentos, o arquivo local e a conectividade. Nenhuma alteração foi solicitada ao DocSales.');
  process.exitCode = 1;
});
