import { DocSalesService, DocumentoAssinatura } from './docsales.service';
import { ForbiddenException } from '@nestjs/common';
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('DocSalesService — autorização e bloqueios', () => {
  let service: DocSalesService;
  let prisma: any;
  let client: any;
  const user = { sam: 'colab', adObjectGuid: 'guid', roles: [] };
  const documento = () =>
    ({
      id: 'id',
      modulo: 'FERIAS',
      status: 'AGUARDANDO_ASSINATURA_DP',
      ativo: true,
      signatarios: [
        {
          id: 's1',
          usuarioId: 'dp',
          ordem: 1,
          status: 'waiting',
          nome: 'DP',
          papel: 'DP',
        },
        {
          id: 's2',
          usuarioId: 'colab',
          ordem: 2,
          status: 'waiting',
          nome: 'Colaborador',
          papel: 'COLABORADOR',
        },
      ],
    }) as unknown as DocumentoAssinatura;
  beforeEach(() => {
    prisma = {
      usuarioChat: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'colab', usuario: 'colab', ativo: true }),
      },
      assinaturaDocumento: { findUnique: jest.fn() },
    };
    client = { consultar: jest.fn(), criar: jest.fn() };
    service = new DocSalesService(prisma, client, {} as any);
    service.registrar('FERIAS', {
      bloquear: jest.fn(),
      validar: jest.fn(),
      concluir: jest.fn(),
      gerenciar: (u) => u.roles?.includes('DEPARTAMENTO_PESSOAL'),
    });
  });
  it('não oferece assinatura ao colaborador antes do DP', () => {
    expect(service.resumo(documento(), 'colab').podeAssinar).toBe(false);
    expect(service.resumo(documento(), 'dp').podeAssinar).toBe(true);
  });
  it('retira o botão após bloqueio, cancelamento, rejeição ou assinatura concluída', () => {
    const doc = documento();
    doc.signatarios[0].status = 'approved';
    expect(service.resumo(doc, 'colab').podeAssinar).toBe(false);
    doc.signatarios[0].assinadoEm = new Date();
    expect(service.resumo(doc, 'colab').podeAssinar).toBe(true);
    expect(service.resumo({ ...doc, ativo: false }, 'colab').podeAssinar).toBe(
      false,
    );
    expect(
      service.resumo({ ...doc, cancelamentoEm: new Date() }, 'colab')
        .podeAssinar,
    ).toBe(false);
    for (const status of [
      'ASSINADO',
      'REJEITADO',
      'EXPIRADO',
      'CANCELADO',
      'CANCELAMENTO_PENDENTE',
    ])
      expect(service.resumo({ ...doc, status }, 'colab').podeAssinar).toBe(
        false,
      );
  });
  it('DP ou administrador não pode obter o link de outro signatário', async () => {
    prisma.assinaturaDocumento.findUnique.mockResolvedValue(documento());
    prisma.usuarioChat.findUnique.mockResolvedValue({
      id: 'terceiro',
      usuario: 'colab',
      ativo: true,
    });
    await expect(
      service.acesso('id', {
        ...user,
        roles: ['DEPARTAMENTO_PESSOAL', 'ADMIN'],
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(client.consultar).not.toHaveBeenCalled();
  });
  it('recusa usuário desativado ou login diferente do GUID', async () => {
    prisma.usuarioChat.findUnique.mockResolvedValue({
      usuario: 'colab',
      ativo: false,
    });
    await expect(service.ator(user)).rejects.toThrow(ForbiddenException);
    prisma.usuarioChat.findUnique.mockResolvedValue({
      usuario: 'outro',
      ativo: true,
    });
    await expect(service.ator(user)).rejects.toThrow(ForbiddenException);
  });
  it('não retorna identificadores AD, e-mails nem URLs no resumo', () => {
    const doc = documento();
    (doc.signatarios[0] as any).email = 'privado@example.com';
    expect(JSON.stringify(service.resumo(doc, 'colab'))).not.toContain(
      'privado@example.com',
    );
  });
  it('webhook não autenticado não altera o documento', async () => {
    prisma.assinaturaConfiguracao = {
      findUnique: jest
        .fn()
        .mockResolvedValue({ webhookSegredo: 'segredo-correto' }),
    };
    prisma.assinaturaDocumento.updateMany = jest.fn();
    await expect(
      service.webhook('segredo-incorreto', { data: { document: { id: 1 } } }),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.assinaturaDocumento.updateMany).not.toHaveBeenCalled();
  });
});
