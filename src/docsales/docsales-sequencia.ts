import type { DocSalesDocument } from './docsales.types';

export function conferirSequencia(
  documento: DocSalesDocument,
  emails: [string, string],
) {
  if (documento.signing_order !== true || documento.signers.length !== 2)
    throw new Error(
      'A DocSales não confirmou a assinatura sequencial com dois signatários.',
    );
  const signers = emails.map((email, index) => {
    const matches = documento.signers.filter(
      (s) => s.email?.trim().toLowerCase() === email.trim().toLowerCase(),
    );
    if (matches.length !== 1 || matches[0].signing_order !== index + 1)
      throw new Error(
        'Identidade ou ordem dos signatários não corresponde ao envio.',
      );
    return matches[0];
  });
  const aprovado = (s: (typeof signers)[number]) =>
    s.status === 'approved' &&
    !!s.approved_at &&
    Number.isFinite(Date.parse(s.approved_at));
  const dpAssinou = aprovado(signers[0]);
  const colaboradorAssinou = aprovado(signers[1]);
  if (
    colaboradorAssinou &&
    (!dpAssinou ||
      Date.parse(signers[1].approved_at!) < Date.parse(signers[0].approved_at!))
  )
    throw new Error('Assinaturas recebidas fora da sequência esperada.');
  return {
    dpAssinou,
    colaboradorAssinou,
    prontoParaDownload:
      dpAssinou &&
      colaboradorAssinou &&
      documento.status === 'approved' &&
      !!documento.approval?.pdf_url &&
      (!documento.approval.storage ||
        documento.approval.storage.status === 'available'),
  };
}
