import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { exigirTd } from './pdi-regras';
import { opcoesPlanoAcao } from './pdi-plano-acao';

@Injectable()
export class PdiRelatorioService {
  constructor(private readonly prisma: PrismaService) {}
  async anual(anoRecebido: unknown, user: any) {
    exigirTd(user);
    if (
      typeof anoRecebido !== 'string' ||
      !/^\d{4}$/.test(anoRecebido) ||
      Number(anoRecebido) < 2000 ||
      Number(anoRecebido) > 9998
    )
      throw new BadRequestException('Informe um ano válido para o relatório.');
    const ano = Number(anoRecebido);
    // Ano civil de Brasília; datas de encerramento são timestamps.
    const inicio = new Date(`${ano}-01-01T00:00:00-03:00`),
      fim = new Date(`${ano + 1}-01-01T00:00:00-03:00`);
    const resultado = await this.prisma.$transaction(
      async (tx) => {
        const where = {
          status: 'CONCLUIDO' as const,
          encerradoEm: { gte: inicio, lt: fim },
        };
        const [abertosNoAno, total] = await Promise.all([
          tx.pdiPlano.count({ where: { createdAt: { gte: inicio, lt: fim } } }),
          tx.pdiPlano.count({ where }),
        ]);
        if (total > 10000)
          throw new BadRequestException(
            'O relatório excede 10.000 PDIs concluídos.',
          );
        if (
          (await tx.pdiAcao.count({
            where: { status: { not: 'CANCELADA' }, plano: where },
          })) > 100000
        )
          throw new BadRequestException('O relatório excede 100.000 ações.');
        const planos = await tx.pdiPlano.findMany({
          where,
          orderBy: [{ encerradoEm: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            colaboradorNomeAbertura: true,
            empresaAbertura: true,
            modalidade: true,
            createdAt: true,
            encerradoEm: true,
            dataPrevistaFinalizacao: true,
            acoes: {
              where: { status: { not: 'CANCELADA' } },
              orderBy: { createdAt: 'asc' },
              select: {
                id: true,
                titulo: true,
                competencia: true,
                principio: true,
                pontoMelhoria: true,
                meta: true,
                descricao: true,
                resultadoEsperado: true,
                prazoInicial: true,
                prazo: true,
                responsavelNome: true,
                alavancaDesenvolvimento: true,
                pontosAtencao: true,
                recursos: true,
                status: true,
              },
            },
          },
        });
        return { abertosNoAno, planos };
      },
      { isolationLevel: 'RepeatableRead', timeout: 30000 },
    );
    const agrupar = (campo: 'competencia' | 'principio', opcoes: string[]) => {
      const grupos = new Map(
        [...opcoes, 'Não informado / legado'].map((nome) => [
          nome,
          { nome, acoes: 0, pdis: new Set<string>() },
        ]),
      );
      for (const p of resultado.planos)
        for (const a of p.acoes) {
          const nome = opcoes.includes(a[campo] || '')
            ? a[campo]!
            : 'Não informado / legado';
          const g = grupos.get(nome)!;
          g.acoes++;
          g.pdis.add(p.id);
        }
      return [...grupos.values()].map((g) => ({
        nome: g.nome,
        quantidadeAcoes: g.acoes,
        quantidadePdis: g.pdis.size,
      }));
    };
    return {
      ano,
      emitidoEm: new Date().toISOString(),
      abertosNoAno: resultado.abertosNoAno,
      concluidosNoAno: resultado.planos.length,
      totalAcoes: resultado.planos.reduce((n, p) => n + p.acoes.length, 0),
      competencias: agrupar('competencia', opcoesPlanoAcao.competencias),
      principios: agrupar('principio', opcoesPlanoAcao.principios),
      planos: resultado.planos,
    };
  }
}
