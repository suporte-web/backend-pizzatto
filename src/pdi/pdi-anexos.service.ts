import {
  BadRequestException,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { PdiTransacaoService } from './pdi-transacao.service';
import { identidadePdi, texto } from './pdi-regras';

@Injectable()
export class PdiAnexosService {
  private readonly directory = resolve(process.cwd(), '.private', 'pdi');
  constructor(
    private readonly prisma: PrismaService,
    private readonly transacao: PdiTransacaoService,
  ) {}

  async enviar(
    id: string,
    arquivo: Express.Multer.File,
    descricao: unknown,
    user: any,
  ) {
    if (!arquivo?.buffer?.length || arquivo.size > 10 * 1024 * 1024)
      throw new BadRequestException('Envie um arquivo de até 10 MB.');
    const b = arquivo.buffer;
    const ext =
      arquivo.mimetype === 'application/pdf' &&
      b.subarray(0, 5).toString() === '%PDF-'
        ? '.pdf'
        : arquivo.mimetype === 'image/png' &&
            b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
          ? '.png'
          : arquivo.mimetype === 'image/jpeg' &&
              b.subarray(0, 3).toString('hex') === 'ffd8ff'
            ? '.jpg'
            : arquivo.mimetype === 'image/webp' &&
                b.subarray(0, 4).toString() === 'RIFF' &&
                b.subarray(8, 12).toString() === 'WEBP'
              ? '.webp'
              : null;
    if (!ext)
      throw new BadRequestException(
        'Formato inválido. Use PDF, PNG, JPEG ou WebP.',
      );
    const chave = randomUUID() + ext;
    const caminho = join(this.directory, chave);
    let gravado = false;
    try {
      return await this.transacao.executar(
        id,
        user,
        async (tx, plano, actor, gestor) => {
          this.transacao.exigirEtapa(
            plano,
            actor,
            gestor,
            [2, 3, 4, 5, 6, 7, 8, 9],
            'AMBOS',
          );
          await mkdir(this.directory, { recursive: true });
          await writeFile(caminho, b, { flag: 'wx' });
          gravado = true;
          const anexo = await tx.pdiAnexo.create({
            data: {
              pdiId: id,
              nomeOriginal:
                arquivo.originalname
                  .replace(/[\\/\x00-\x1f]/g, '_')
                  .slice(0, 180) || `evidencia${ext}`,
              chaveArmazenamento: chave,
              mimeType: arquivo.mimetype,
              tamanhoBytes: b.length,
              descricao: texto(descricao, 'Descrição', false, 1000) || null,
              enviadoPorUsuario: actor.sam,
            },
            select: { id: true, nomeOriginal: true },
          });
          await this.transacao.historico(
            tx,
            id,
            actor,
            'ANEXO',
            'Evidência anexada ao PDI.',
            { anexoId: anexo.id, nome: anexo.nomeOriginal },
          );
          return anexo;
        },
      );
    } catch (error) {
      if (gravado) {
        // Em erro de confirmação do commit, conserva o arquivo até conferir o metadado.
        const existe = await this.prisma.pdiAnexo
          .findUnique({
            where: { chaveArmazenamento: chave },
            select: { id: true },
          })
          .catch(() => undefined);
        if (existe === null) await unlink(caminho).catch(() => undefined);
      }
      throw error;
    }
  }

  async baixar(pdiId: string, id: string, user: any) {
    const actor = identidadePdi(user);
    const anexo = await this.prisma.pdiAnexo.findFirst({
      where: {
        id,
        pdiId,
        ...(actor.td
          ? {}
          : {
              plano: {
                colaborador: {
                  is: {
                    ativo: true,
                    gestorUsuario: { equals: actor.sam, mode: 'insensitive' },
                    NOT: {
                      adObjectGuid: { equals: actor.guid, mode: 'insensitive' },
                    },
                  },
                },
              },
            }),
      },
    });
    if (
      !anexo ||
      !/^[a-f0-9-]{36}\.(pdf|png|jpg|webp)$/.test(anexo.chaveArmazenamento)
    )
      throw new NotFoundException('Anexo não encontrado.');
    const caminho = join(this.directory, anexo.chaveArmazenamento);
    const info = await stat(caminho).catch(() => null);
    if (!info?.isFile()) throw new NotFoundException('Arquivo não disponível.');
    return new StreamableFile(createReadStream(caminho), {
      type: 'application/octet-stream',
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(anexo.nomeOriginal)}`,
      length: info.size,
    });
  }
}
