import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class RelatorioDocumentosService {
  constructor(private readonly prisma: PrismaService) {}

  async cadastros(user: any) {
    const roles = Array.isArray(user?.roles)
      ? user.roles
      : [user?.role].filter(Boolean);
    const usuario = String(
      user?.sam ||
        user?.usuario ||
        user?.objectGUID ||
        user?.adObjectGuid ||
        user?.sub ||
        '',
    ).trim();
    if (
      !usuario ||
      !roles.some((role: unknown) =>
        ['DESENVOLVIMENTO', 'QUALIDADE'].includes(
          String(role).trim().toUpperCase(),
        ),
      )
    ) {
      throw new ForbiddenException(
        'O relatório completo de documentos é restrito à Qualidade e Desenvolvimento.',
      );
    }
    const resultado = await this.prisma.$transaction(
      async (tx) => {
        const totalDocumentos = await tx.documento.count();
        const totalVersoes = await tx.documentoVersao.count();
        const totalAcessos = await tx.documentoAcesso.count();
        if (
          totalDocumentos > 10000 ||
          totalVersoes > 100000 ||
          totalAcessos > 100000
        ) {
          throw new BadRequestException(
            'O relatório excede o volume suportado: até 10.000 documentos e 100.000 registros de versões ou acessos. Solicite a geração em lotes ao Desenvolvimento.',
          );
        }
        const documentos = await tx.documento.findMany({
          orderBy: [
            { setorResponsavel: 'asc' },
            { codigo: 'asc' },
            { id: 'asc' },
          ],
          include: {
            DocumentoCategoria: true,
            DocumentoVersao: {
              orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            },
            DocumentoAcesso: {
              orderBy: [{ tipo: 'asc' }, { valor: 'asc' }, { id: 'asc' }],
            },
          },
        });
        return { documentos, totalDocumentos, totalVersoes, totalAcessos };
      },
      { isolationLevel: 'RepeatableRead', timeout: 30000 },
    );
    return {
      ...resultado,
      emitidoEm: new Date().toISOString(),
      emitidoPor: { usuario, nome: user?.name || user?.nome || usuario },
    };
  }
}
