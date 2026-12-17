import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  exigirDesenvolvimento,
  motivoAssinatura,
  prazoAssinatura,
} from './assinaturas-regras';
import { documentoFeriasPublico } from './assinaturas-publico';
import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import { AssinaturasArquivosService } from './assinaturas-arquivos.service';
import { mesmoContextoParcela } from '../ferias/feriasAssinaturas.service';
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('Assinaturas de Férias — regras e arquivos', () => {
  it('permite concluir no sétimo dia anterior sem classificar como atraso', () => {
    const value = prazoAssinatura(
      new Date('2027-01-10T00:00:00Z'),
      new Date('2027-01-04T02:59:59Z'),
    );
    expect(value.prazo.toISOString()).toBe('2027-01-03T00:00:00.000Z');
    expect(value.foraPrazo).toBe(false);
  });
  it('conta atraso a partir do dia seguinte, considerando Brasília', () => {
    const value = prazoAssinatura(
      new Date('2027-01-10T00:00:00Z'),
      new Date('2027-01-04T03:00:00Z'),
    );
    expect(value).toMatchObject({ foraPrazo: true, diasAtraso: 1 });
  });
  it('não permite selecionar signatários apenas com role DP', () => {
    expect(() =>
      exigirDesenvolvimento({
        sam: 'dp',
        adObjectGuid: 'guid',
        roles: ['DEPARTAMENTO_PESSOAL'],
      }),
    ).toThrow(ForbiddenException);
  });
  it('exige justificativa utilizável', () => {
    expect(() => motivoAssinatura('  ')).toThrow(BadRequestException);
    expect(motivoAssinatura('  Entrega tardia do arquivo  ')).toBe(
      'Entrega tardia do arquivo',
    );
  });
  it.each([
    '/downloads/ferias/documentos/a.pdf',
    '/DOWNLOADS/FERIAS/DOCUMENTOS/a.pdf',
    '/downloads/%66erias/%64ocumentos/a.pdf',
    '/downloads/outra/../ferias/documentos/a.pdf',
    '/downloads/ferias%2Fdocumentos/a.pdf',
    '/downloads/ferias%5Cdocumentos/a.pdf',
  ])(
    'bloqueia publicação estática inclusive caminhos codificados: %s',
    (value) => {
      expect(documentoFeriasPublico(value)).toBe(true);
    },
  );
  it('preserva outros downloads e a rota autenticada', () => {
    expect(documentoFeriasPublico('/downloads/ferias/outro.pdf')).toBe(false);
    expect(documentoFeriasPublico('/ferias/documentos/id/arquivo')).toBe(false);
  });
  it('compara contexto JSONB sem depender da ordem das chaves', () => {
    const p = {
      dataInicio: new Date('2027-01-10'),
      dataFim: new Date('2027-01-29'),
      quantidadeDias: 20,
    };
    expect(
      mesmoContextoParcela(p, {
        dias: 20,
        fim: p.dataFim.toISOString(),
        inicio: p.dataInicio.toISOString(),
      }),
    ).toBe(true);
    expect(
      mesmoContextoParcela(p, {
        dias: 10,
        fim: p.dataFim.toISOString(),
        inicio: p.dataInicio.toISOString(),
      }),
    ).toBe(false);
  });
  it('acrescenta a página de assinatura sem reduzir o conteúdo original', async () => {
    const original = await PDFDocument.create();
    original.addPage([1200, 1600]);
    original.addPage([400, 600]);
    const input = Buffer.from(await original.save());
    const service = new AssinaturasArquivosService();
    const result = await service.preparar(input, [
      'Responsável DP',
      'Colaborador',
    ]);
    const output = await PDFDocument.load(result.bytes);
    expect(result.pagina).toBe(2);
    expect(output.getPageCount()).toBe(3);
    expect(output.getPage(0).getSize()).toEqual({ width: 1200, height: 1600 });
    expect(output.getPage(1).getSize()).toEqual({ width: 400, height: 600 });
    expect((await PDFDocument.load(input)).getPageCount()).toBe(2);
  });
  it('rejeita conteúdo que não é um PDF e path traversal', async () => {
    const service = new AssinaturasArquivosService();
    await expect(
      service.preparar(Buffer.from('HTML'), ['DP', 'Colab']),
    ).rejects.toThrow(BadRequestException);
    expect(() => service.caminho('../../outro', 'original')).toThrow(
      BadRequestException,
    );
  });
  it('normaliza a cópia com manifesto C2PA e preserva o original', async () => {
    const original = await PDFDocument.create();
    original.addPage([900, 1200]);
    await original.attach(new Uint8Array([1, 2, 3]), 'Content Credentials', {
      mimeType: 'application/c2pa',
    });
    const comAnexo = await PDFDocument.load(await original.save());
    const specs = comAnexo.context
      .enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter(
        (o): o is PDFDict =>
          o instanceof PDFDict &&
          o.get(PDFName.of('Type'))?.toString() === '/Filespec',
      );
    specs[0].set(PDFName.of('AFRelationship'), PDFName.of('C2PA_Manifest'));
    const input = Buffer.from(await comAnexo.save());
    const result = await new AssinaturasArquivosService().preparar(input, [
      'DP',
      'Colaborador',
    ]);
    const output = await PDFDocument.load(result.bytes);
    expect(result.normalizado).toBe(true);
    expect(output.getPageCount()).toBe(2);
    expect(output.getPage(0).getSize()).toEqual({ width: 900, height: 1200 });
    expect(output.catalog.has(PDFName.of('AF'))).toBe(false);
    expect(
      (await PDFDocument.load(input)).catalog.has(PDFName.of('Names')),
    ).toBe(true);
  });
  it('não elimina anexos de negócio junto com os metadados de credenciais', async () => {
    const original = await PDFDocument.create();
    original.addPage();
    await original.attach(new Uint8Array([1]), 'Content Credentials');
    await original.attach(new Uint8Array([2]), 'adendo.pdf');
    const input = await PDFDocument.load(await original.save());
    const specs = input.context
      .enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter(
        (o): o is PDFDict =>
          o instanceof PDFDict &&
          o.get(PDFName.of('Type'))?.toString() === '/Filespec',
      );
    specs[0].set(PDFName.of('AFRelationship'), PDFName.of('C2PA_Manifest'));
    await expect(
      new AssinaturasArquivosService().preparar(
        Buffer.from(await input.save()),
        ['DP', 'Colaborador'],
      ),
    ).rejects.toThrow('anexos');
  });
});
