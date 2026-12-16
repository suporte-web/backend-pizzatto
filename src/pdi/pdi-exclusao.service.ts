import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { exigirTd, texto } from './pdi-regras';

@Injectable()
export class PdiExclusaoService {
  private readonly logger = new Logger(PdiExclusaoService.name);
  constructor(private readonly prisma: PrismaService) {}

  async excluir(id: string, body: any, user: any) {
    const actor = exigirTd(user);
    if (body?.confirmacao !== 'EXCLUIR')
      throw new BadRequestException(
        'Digite EXCLUIR para confirmar a exclusão definitiva.',
      );
    const motivo = texto(body?.motivo, 'Motivo da exclusão', true, 1000);
    const anexos = await this.prisma.$transaction(
      async (tx) => {
        const ref = await tx.pdiPlano.findUnique({
          where: { id },
          select: { colaboradorId: true },
        });
        if (!ref) throw new NotFoundException('PDI não encontrado.');
        // Mesma ordem das demais operações; bloqueia novos ciclos e alterações concorrentes.
        await tx.$queryRaw`SELECT id FROM public."UsuarioChat" WHERE id = ${ref.colaboradorId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM pdi."PdiPlano" WHERE id = ${id}::uuid FOR UPDATE`;
        const plano = await tx.pdiPlano.findUnique({
          where: { id },
          include: { anexos: true, promocaoZeev: true },
        });
        if (!plano) throw new NotFoundException('PDI não encontrado.');
        // Flag LOCAL: triggers liberam DELETE apenas de registros deste PDI.
        await tx.$queryRaw`SELECT set_config('pdi.exclusao_plano', ${id}, true)`;
        await tx.audit_logs.create({
          data: {
            acao: JSON.stringify({
              operacao: 'PDI_EXCLUIDO',
              pdiId: id,
              colaboradorId: plano.colaboradorId,
              colaboradorNome: plano.colaboradorNomeAbertura,
              status: plano.status,
              motivo,
              instanciaZeevId: plano.promocaoZeev?.instanciaId ?? null,
              statusPromocao: plano.promocaoZeev?.status ?? null,
            }),
            entidade: actor.sam,
            filialEntidade: user?.company || null,
          },
        });
        // Preserva os demais ciclos, retirando somente o vínculo ao ciclo excluído.
        await tx.pdiPlano.updateMany({
          where: { anteriorId: id },
          data: { anteriorId: null },
        });
        await tx.pdiResposta.deleteMany({
          where: { avaliacao: { pdiId: id } },
        });
        await tx.pdiAvaliacao.deleteMany({
          where: { pdiId: id, momento: 'FINAL' },
        });
        await tx.pdiAvaliacao.deleteMany({ where: { pdiId: id } });
        await tx.pdiAcompanhamento.deleteMany({ where: { pdiId: id } });
        await tx.pdiAcao.deleteMany({ where: { pdiId: id } });
        await tx.pdiEtapa.deleteMany({ where: { pdiId: id } });
        await tx.pdiAnexo.deleteMany({ where: { pdiId: id } });
        await tx.pdiParecer.deleteMany({ where: { pdiId: id } });
        await tx.pdiHistorico.deleteMany({ where: { pdiId: id } });
        await tx.pdiPromocaoZeev.deleteMany({ where: { pdiId: id } });
        await tx.pdiPlano.delete({ where: { id } });
        return plano.anexos;
      },
      { maxWait: 5000, timeout: 20000 },
    );
    let pendentes = 0;
    const directory = resolve(process.cwd(), '.private', 'pdi');
    for (const anexo of anexos) {
      if (
        !/^[0-9a-f-]{36}\.(pdf|png|jpg|webp)$/i.test(anexo.chaveArmazenamento)
      ) {
        pendentes++;
        continue;
      }
      try {
        await unlink(join(directory, anexo.chaveArmazenamento));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') pendentes++;
      }
    }
    if (pendentes)
      this.logger.warn(
        `PDI ${id} excluído; ${pendentes} arquivo(s) pendente(s) de limpeza no armazenamento privado.`,
      );
    return {
      message: pendentes
        ? 'PDI excluído. Alguns arquivos precisam de limpeza pela equipe técnica.'
        : 'PDI excluído definitivamente.',
    };
  }
}
