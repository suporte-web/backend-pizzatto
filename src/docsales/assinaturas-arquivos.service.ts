import { BadRequestException, Injectable } from '@nestjs/common';
import { PDFDocument, PDFDict, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  unlink,
  rmdir,
} from 'node:fs/promises';
import { join } from 'node:path';

export const hashPdf = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
@Injectable()
export class AssinaturasArquivosService {
  caminho(id: string, tipo: 'original' | 'preparado' | 'assinado') {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        id,
      )
    )
      throw new BadRequestException('Identificador de arquivo inválido.');
    if (!['original', 'preparado', 'assinado'].includes(tipo))
      throw new BadRequestException('Tipo de arquivo inválido.');
    return join(process.cwd(), '.private', 'assinaturas', id, `${tipo}.pdf`);
  }
  async salvar(
    id: string,
    tipo: 'original' | 'preparado' | 'assinado',
    bytes: Uint8Array,
  ) {
    const target = this.caminho(id, tipo);
    await mkdir(join(target, '..'), { recursive: true, mode: 0o700 });
    const temp = target + '.' + randomUUID() + '.tmp';
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temp, target);
  }
  ler(id: string, tipo: 'original' | 'preparado' | 'assinado') {
    return readFile(this.caminho(id, tipo));
  }
  async descartarNaoRegistrado(id: string) {
    for (const tipo of ['original', 'preparado'] as const) {
      try {
        await unlink(this.caminho(id, tipo));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    try {
      await rmdir(join(this.caminho(id, 'original'), '..'));
    } catch (e) {
      if (
        !['ENOENT', 'ENOTEMPTY'].includes(
          (e as NodeJS.ErrnoException).code || '',
        )
      )
        throw e;
    }
  }
  async preparar(original: Buffer, nomes: [string, string]) {
    if (
      original.length > 10 * 1024 * 1024 ||
      original.subarray(0, 5).toString('ascii') !== '%PDF-'
    )
      throw new BadRequestException('Selecione um PDF válido com até 10 MB.');
    let pdf: PDFDocument;
    try {
      pdf = await PDFDocument.load(original, { updateMetadata: false });
    } catch {
      throw new BadRequestException(
        'O PDF está inválido, protegido por senha ou não pode ser processado.',
      );
    }
    if (pdf.getPageCount() < 1 || pdf.getPageCount() > 300)
      throw new BadRequestException('O PDF deve ter entre 1 e 300 páginas.');
    const anexos = pdf.context
      .enumerateIndirectObjects()
      .map(([, obj]) => obj)
      .filter(
        (obj): obj is PDFDict =>
          obj instanceof PDFDict &&
          obj.get(PDFName.of('Type'))?.toString() === '/Filespec',
      );
    const credencial = (obj: PDFDict) =>
      obj.get(PDFName.of('AFRelationship'))?.toString() === '/C2PA_Manifest';
    const normalizado = anexos.some(credencial);
    if (normalizado) {
      // A DocSales rejeitou o PDF com o manifesto C2PA. O original fica intacto
      // no arquivo privado; somente a cópia enviada recebe páginas normalizadas.
      if (
        anexos.some((obj) => !credencial(obj)) ||
        (pdf.catalog.has(PDFName.of('AcroForm')) &&
          pdf.getForm().getFields().length > 0)
      )
        throw new BadRequestException(
          'O PDF contém anexos ou campos editáveis que não podem ser removidos automaticamente. Exporte uma versão do documento principal em PDF antes de enviar.',
        );
      const copia = await PDFDocument.create();
      const paginas = await copia.copyPages(pdf, pdf.getPageIndices());
      paginas.forEach((pagina) => copia.addPage(pagina));
      pdf = copia;
    }
    // Não modifica/reduz as páginas originais: acrescenta uma página A4.
    const pagina = pdf.getPageCount();
    const page = pdf.addPage([595.28, 841.89]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const textoSeguro = (s: string) =>
      [...s]
        .map((c) => {
          try {
            font.encodeText(c);
            return c;
          } catch {
            return '?';
          }
        })
        .join('');
    page.drawText('PIZZATTOLOG', { x: 50, y: 785, size: 12, font: bold });
    page.drawLine({
      start: { x: 50, y: 769 },
      end: { x: 545, y: 769 },
      thickness: 3,
      color: rgb(0.94, 0.46, 0.14),
    });
    page.drawText('Assinaturas eletrônicas', {
      x: 50,
      y: 720,
      size: 24,
      font: bold,
    });
    page.drawText(
      'Esta página integra o documento apresentado nas páginas anteriores.',
      { x: 50, y: 685, size: 10, font },
    );
    nomes.forEach((nome, i) => {
      const y = i === 0 ? 365 : 150;
      page.drawRectangle({
        x: 50,
        y,
        width: 495,
        height: 155,
        borderColor: rgb(0.78, 0.78, 0.78),
        borderWidth: 0.8,
      });
      page.drawText(i === 0 ? '1. Departamento Pessoal' : '2. Colaborador', {
        x: 65,
        y: y + 130,
        size: 12,
        font: bold,
      });
      const name = textoSeguro(nome).slice(0, 140);
      let size = 11;
      while (font.widthOfTextAtSize(name, size) > 460 && size > 7) size--;
      page.drawText(name, { x: 65, y: y + 110, size, font });
    });
    page.drawText('Assinatura coletada pessoalmente pela DocSales.', {
      x: 50,
      y: 60,
      size: 9,
      font,
    });
    return {
      bytes: Buffer.from(await pdf.save({ useObjectStreams: false })),
      pagina,
      normalizado,
    };
  }
}
