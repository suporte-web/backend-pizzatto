jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { RelatorioDocumentosService } from './relatorioDocumentos.service';

describe('Relatório completo dos cadastros de documentos', () => {
  let prisma: any, service: RelatorioDocumentosService;
  beforeEach(() => {
    prisma = {
      documento: {
        count: jest.fn().mockResolvedValue(2),
        findMany: jest.fn().mockResolvedValue([
          { id: 'ativo', ativo: true },
          { id: 'inativo', ativo: false },
        ]),
      },
      documentoVersao: { count: jest.fn().mockResolvedValue(3) },
      documentoAcesso: { count: jest.fn().mockResolvedValue(4) },
    };
    prisma.$transaction = jest.fn(async (callback) => callback(prisma));
    service = new RelatorioDocumentosService(prisma);
  });
  it.each(['QUALIDADE', 'DESENVOLVIMENTO'])(
    'permite ao perfil %s exportar todos os cadastros, incluindo inativos e versões históricas',
    async (role) => {
      const result = await service.cadastros({
        sam: 'usuario.teste',
        name: 'Usuário Teste',
        roles: [role],
      });
      expect(result).toMatchObject({
        totalDocumentos: 2,
        totalVersoes: 3,
        totalAcessos: 4,
        emitidoPor: { usuario: 'usuario.teste', nome: 'Usuário Teste' },
      });
      expect(result.documentos).toEqual(
        expect.arrayContaining([expect.objectContaining({ ativo: false })]),
      );
      const query = prisma.documento.findMany.mock.calls[0][0];
      expect(query).not.toHaveProperty('skip');
      expect(query).not.toHaveProperty('take');
      expect(query).not.toHaveProperty('where');
      expect(query.include.DocumentoVersao).not.toHaveProperty('where');
      expect(query.include.DocumentoAcesso).not.toHaveProperty('where');
      expect(query.include.DocumentoCategoria).toBe(true);
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'RepeatableRead',
        timeout: 30000,
      });
    },
  );
  it.each(
    [[], ['ADMIN'], ['DEPARTAMENTO_PESSOAL']].map((roles) => ({ roles })),
  )('recusa perfis fora do escopo %j', async ({ roles }) => {
    await expect(service.cadastros({ sam: 'usuario', roles })).rejects.toThrow(
      'restrito',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('exige identidade autenticada, mesmo com o perfil de Qualidade', async () => {
    await expect(service.cadastros({ roles: ['QUALIDADE'] })).rejects.toThrow(
      'restrito',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('aceita o formato legado de perfil e objectGUID da sessão', async () => {
    await expect(
      service.cadastros({ objectGUID: 'id-teste', role: ' qualidade ' }),
    ).resolves.toMatchObject({ emitidoPor: { usuario: 'id-teste' } });
  });
  it('retorna relatório vazio quando não há cadastros', async () => {
    prisma.documento.count.mockResolvedValue(0);
    prisma.documentoVersao.count.mockResolvedValue(0);
    prisma.documentoAcesso.count.mockResolvedValue(0);
    prisma.documento.findMany.mockResolvedValue([]);
    await expect(
      service.cadastros({ sam: 'usuario', roles: ['QUALIDADE'] }),
    ).resolves.toMatchObject({
      documentos: [],
      totalDocumentos: 0,
      totalVersoes: 0,
      totalAcessos: 0,
    });
  });
  it.each(['documento', 'documentoVersao', 'documentoAcesso'])(
    'recusa volume excessivo sem gerar relatório parcial: %s',
    async (tabela) => {
      prisma[tabela].count.mockResolvedValue(100001);
      await expect(
        service.cadastros({ sam: 'usuario', roles: ['QUALIDADE'] }),
      ).rejects.toThrow('volume suportado');
      expect(prisma.documento.findMany).not.toHaveBeenCalled();
    },
  );
});
