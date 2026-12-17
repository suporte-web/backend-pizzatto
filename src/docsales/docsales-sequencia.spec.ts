import { conferirSequencia } from './docsales-sequencia';
import type { DocSalesDocument } from './docsales.types';

describe('conferirSequencia', () => {
  const emails: [string, string] = [
    'dp@example.com',
    'colaborador@example.com',
  ];
  const documento = (): DocSalesDocument => ({
    id: 1,
    code: 'TESTE',
    status: 'sent',
    signing_order: true,
    approval: { pdf_url: 'https://web.docsales.com/teste.pdf' },
    signers: emails.map((email, i) => ({
      id: i + 1,
      name: 'Teste',
      email,
      signing_order: i + 1,
      status: 'waiting',
      approved_at: null,
    })),
  });
  it('URL de PDF não comprova conclusão', () => {
    expect(conferirSequencia(documento(), emails).prontoParaDownload).toBe(
      false,
    );
  });
  it('exige confirmação de assinatura sequencial', () => {
    const d = documento();
    d.signing_order = false;
    expect(() => conferirSequencia(d, emails)).toThrow('não confirmou');
  });
  it('exige exatamente os dois participantes e sua ordem', () => {
    const d = documento();
    d.signers[0].email = 'outro@example.com';
    expect(() => conferirSequencia(d, emails)).toThrow('Identidade');
    d.signers[0].email = emails[0];
    d.signers[1].signing_order = 1;
    expect(() => conferirSequencia(d, emails)).toThrow('ordem');
  });
  it('não conclui documento com assinatura parcial', () => {
    const d = documento();
    d.signers[0].status = 'approved';
    d.signers[0].approved_at = '2026-12-16T13:00:00Z';
    expect(conferirSequencia(d, emails)).toMatchObject({
      dpAssinou: true,
      colaboradorAssinou: false,
      prontoParaDownload: false,
    });
  });
  it('rejeita assinatura do colaborador antes do DP', () => {
    const d = documento();
    d.signers[1].status = 'approved';
    d.signers[1].approved_at = '2026-12-16T13:00:00Z';
    expect(() => conferirSequencia(d, emails)).toThrow('fora da sequência');
  });
  it('exige datas válidas e arquivo disponível após ambas as assinaturas', () => {
    const d = documento();
    d.status = 'approved';
    d.signers.forEach((s, i) => {
      s.status = 'approved';
      s.approved_at = `2026-12-16T13:0${i}:00Z`;
    });
    expect(conferirSequencia(d, emails).prontoParaDownload).toBe(true);
    d.approval!.storage = { status: 'archived' };
    expect(conferirSequencia(d, emails).prontoParaDownload).toBe(false);
    d.signers[0].approved_at = 'inválido';
    expect(() => conferirSequencia(d, emails)).toThrow('fora da sequência');
  });
});
