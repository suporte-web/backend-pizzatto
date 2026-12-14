jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { GestaoDocumentosService } from './gestaoDocumentos.service';
import { BadRequestException } from '@nestjs/common';

describe('Documentos com setores e usuarios simultaneos', () => {
  let prisma: any, service: GestaoDocumentosService;
  const acessos = [
    { tipo: 'SETOR', valor: 'Qualidade', nome: 'Qualidade' },
    { tipo: 'USUARIO', valor: 'pessoa-id', nome: 'Pessoa' },
  ];
  const body = {
    nome: 'Teste',
    codigo: 'DOC',
    setorResponsavel: 'Qualidade',
    categoriaId: 'cat',
    responsavelId: 'resp',
    visibilidade: 'RESTRITO',
    tipoRestricao: 'SETOR_USUARIO',
    acessos: JSON.stringify(acessos),
    diasParaRevisao: 365,
  };
  const file = {
    originalname: 'teste.pdf',
    filename: 'teste.pdf',
    path: 'teste.pdf',
    mimetype: 'application/pdf',
    size: 10,
  } as Express.Multer.File;
  beforeEach(() => {
    prisma = {
      audit_logs: { create: jest.fn() },
      documento: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'doc' }),
        update: jest.fn().mockResolvedValue({ id: 'doc' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      documentoVersao: {
        create: jest.fn().mockResolvedValue({ id: 'versao' }),
      },
      documentoAcesso: { createMany: jest.fn(), deleteMany: jest.fn() },
      documentoLeitura: { findUnique: jest.fn() },
    };
    prisma.$transaction = jest.fn(async (callback) => callback(prisma));
    service = new GestaoDocumentosService(prisma);
  });
  it('cadastra mantendo o tipo de cada acesso', async () => {
    await service.create(body, file, '127.0.0.1', {});
    expect(prisma.documento.create.mock.calls[0][0].data.tipoRestricao).toBe(
      'SETOR_USUARIO',
    );
    expect(prisma.documentoAcesso.createMany.mock.calls[0][0].data).toEqual(
      acessos.map((a) => ({
        documentoId: 'doc',
        tipo: a.tipo,
        valor: a.valor,
        nomeExibicao: a.nome,
      })),
    );
  });
  it('edita sem perder os setores nem os usuarios', async () => {
    prisma.documento.findUnique.mockResolvedValue({
      id: 'doc',
      versaoAtual: '1.0',
      DocumentoVersao: [{ id: 'v', vigente: true }],
    });
    await service.updateDocumento(
      { ...body, id: 'doc' },
      undefined,
      '127.0.0.1',
      {},
    );
    expect(
      prisma.documentoAcesso.createMany.mock.calls[0][0].data.map(
        (a) => a.tipo,
      ),
    ).toEqual(['SETOR', 'USUARIO']);
  });
  it.each(['TODOS', 'GRUPO', 'SETOR_USUARIO', ''])(
    'recusa tipo indevido %s no modo combinado antes de gravar',
    async (tipo) => {
      await expect(
        service.create(
          { ...body, acessos: [{ tipo, valor: 'x' }] },
          file,
          '',
          {},
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it('mantem compatibilidade com o cadastro legado de um unico tipo', async () => {
    await service.create(
      { ...body, tipoRestricao: 'SETOR', acessos: [{ valor: 'Qualidade' }] },
      file,
      '',
      {},
    );
    expect(
      prisma.documentoAcesso.createMany.mock.calls[0][0].data[0].tipo,
    ).toBe('SETOR');
  });
  it('nao permite trocar um acesso individual por TODOS em um modo simples', async () => {
    await expect(
      service.create(
        {
          ...body,
          tipoRestricao: 'USUARIO',
          acessos: [{ tipo: 'TODOS', valor: 'TODOS' }],
        },
        file,
        '',
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('deduplica acessos sem confundir setor e usuario com o mesmo identificador', async () => {
    await service.create(
      {
        ...body,
        acessos: [
          { tipo: 'SETOR', valor: 'x' },
          { tipo: 'SETOR', valor: 'X' },
          { tipo: 'USUARIO', valor: 'x' },
        ],
      },
      file,
      '',
      {},
    );
    expect(
      prisma.documentoAcesso.createMany.mock.calls[0][0].data,
    ).toHaveLength(2);
  });
  it.each([
    ['Qualidade', 'outro', true],
    ['Outro', 'pessoa-id', true],
    ['Outro', 'outro', false],
    ['Qualidade', 'pessoa-id', true],
  ])(
    'autoriza por setor OU pessoa: %s / %s',
    (setorColaborador, colaboradorId, esperado) => {
      expect(
        (service as any).verificarAcessoDocumento({
          documento: {
            visibilidade: 'RESTRITO',
            tipoRestricao: 'SETOR_USUARIO',
            DocumentoAcesso: acessos,
          },
          colaboradorId,
          setorColaborador,
        }),
      ).toBe(esperado);
    },
  );
  it('inclui ambos os caminhos na consulta de leituras pendentes', async () => {
    await service.findPendentesLeitura({
      objectGUID: 'pessoa-id',
      departamento: 'Qualidade',
    });
    const or = prisma.documento.findMany.mock.calls[0][0].where.OR;
    expect(
      or.find((item) => item.DocumentoAcesso?.some.tipo === 'SETOR')
        .tipoRestricao.in,
    ).toContain('SETOR_USUARIO');
    expect(
      or.find((item) => item.DocumentoAcesso?.some.tipo === 'USUARIO')
        .tipoRestricao.in,
    ).toContain('SETOR_USUARIO');
  });
});
