import { bloquearAssinaturasFerias } from './feriasAssinaturas-bloqueio';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { FeriasRegrasService } from './feriasRegras.service';
import type { Prisma } from '../../generated/prisma/client';
import { validarInicioAposAquisicao } from './programacaoFerias.utils';

const MODALIDADES = [
  'DIAS_30',
  'DIAS_25_5',
  'DIAS_20_10',
  'DIAS_15_15',
  'DIAS_20_10_VENDIDOS',
  'DIAS_15_10_5',
  'DIAS_20_5_5',
];
const RELACOES = {
  PeriodoAquisitivoFerias: {
    include: {
      UsuarioChat: {
        select: {
          id: true,
          usuario: true,
          nome: true,
          ativo: true,
          empresa: true,
          cargo: true,
        },
      },
      SolicitacaoFerias: {
        orderBy: { id: 'asc' },
        where: { status: { notIn: ['CANCELADO', 'REPROVADO'] } },
        select: {
          id: true,
          status: true,
          quantidadeDiasVendidos: true,
          abonoPendente: true,
          ParcelaFerias: {
            where: { status: 'FERIAS_RETIRADAS' },
            select: { quantidadeDias: true },
          },
        },
      },
    },
  },
  ParcelaFerias: {
    orderBy: { ordem: 'asc' },
    include: {
      DocumentoFerias: {
        orderBy: { id: 'asc' },
        select: {
          id: true,
          nomeArquivo: true,
          tipoDocumento: true,
          updatedAt: true,
        },
      },
    },
  },
} satisfies Prisma.SolicitacaoFeriasInclude;
type Solicitacao = Prisma.SolicitacaoFeriasGetPayload<{
  include: typeof RELACOES;
}>;

@Injectable()
export class ReplanejamentoFeriasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly regras: FeriasRegrasService,
  ) {}

  private autorizarDP(user: any) {
    if (
      !user?.sam ||
      !Array.isArray(user.roles) ||
      !user.roles.includes('DEPARTAMENTO_PESSOAL')
    )
      throw new ForbiddenException(
        'A alteração de modalidade após férias retiradas é exclusiva do Departamento Pessoal.',
      );
  }
  private async carregar(db: Prisma.TransactionClient, id: string) {
    if (!id) throw new BadRequestException('Solicitação é obrigatória.');
    const s = await db.solicitacaoFerias.findUnique({
      where: { id },
      include: RELACOES,
    });
    if (!s) throw new BadRequestException('Solicitação não encontrada.');
    return s;
  }
  private versao(s: Solicitacao) {
    return createHash('sha256').update(JSON.stringify(s)).digest('hex');
  }
  private contexto(s: Solicitacao) {
    if (['CANCELADO', 'REPROVADO', 'CONCLUIDO'].includes(s.status))
      throw new BadRequestException(
        'Esta solicitação não permite replanejamento.',
      );
    const p = s.PeriodoAquisitivoFerias;
    if (
      !p.UsuarioChat.ativo ||
      [
        'AFASTADO',
        'PERDIDO_AFASTAMENTO',
        'SUBSTITUIDO',
        'CONCLUIDO',
        'VENCIDO',
      ].includes(p.status)
    )
      throw new BadRequestException(
        'O colaborador ou o período não permite replanejamento.',
      );
    const ativas = s.ParcelaFerias.filter(
      (parcela) => parcela.status !== 'CANCELADO',
    );
    const retiradas = ativas.filter(
      (parcela) => parcela.status === 'FERIAS_RETIRADAS',
    );
    if (!retiradas.length)
      throw new BadRequestException(
        'Este fluxo exige pelo menos uma parcela já retirada.',
      );
    if (ativas.some((parcela) => parcela.status === 'EM_FERIAS'))
      throw new BadRequestException(
        'Aguarde o encerramento da parcela em férias antes de trocar a modalidade.',
      );
    if (
      ativas
        .slice(0, retiradas.length)
        .some((parcela) => parcela.status !== 'FERIAS_RETIRADAS')
    )
      throw new BadRequestException(
        'Regularize a ordem das parcelas retiradas antes de replanejar.',
      );
    const usados = Math.max(
      p.diasUtilizados,
      p.SolicitacaoFerias.reduce(
        (n, item) =>
          n +
          item.ParcelaFerias.reduce(
            (dias, parcela) => dias + parcela.quantidadeDias,
            0,
          ),
        0,
      ),
    );
    const vendidos = Math.max(
      p.diasVendidos,
      p.SolicitacaoFerias.filter(
        (item) => item.status === 'CONCLUIDO' && !item.abonoPendente,
      ).reduce((total, item) => total + item.quantidadeDiasVendidos, 0),
      (!s.replanejamentoDP || s.abonoAprovadoEm) && !s.abonoPendente
        ? s.quantidadeDiasVendidos
        : 0,
    );
    const saldo = p.quantidadeDiasDireito - usados - vendidos;
    const opcoes = MODALIDADES.filter(
      (modalidade) => modalidade !== s.modalidade,
    ).flatMap((modalidade) => {
      const config = this.regras.obterConfiguracaoModalidade(modalidade);
      if (
        retiradas.some(
          (parcela, index) => config.parcelas[index] !== parcela.quantidadeDias,
        )
      )
        return [];
      const restantes = config.parcelas.slice(retiradas.length);
      const novaVenda = config.diasVendidos - vendidos;
      if (
        novaVenda < 0 ||
        restantes.reduce((n, dias) => n + dias, 0) + novaVenda > saldo ||
        restantes.reduce((n, dias) => n + dias, 0) + novaVenda <= 0
      )
        return [];
      if (
        config.parcelas.reduce((n, dias) => n + dias, 0) +
          config.diasVendidos !==
        p.quantidadeDiasDireito
      )
        return [];
      return [
        {
          modalidade,
          diasRestantes: restantes,
          diasVendidos: config.diasVendidos,
          novaVenda,
        },
      ];
    });
    return {
      p,
      retiradas,
      abertas: ativas.filter(
        (parcela) => parcela.status !== 'FERIAS_RETIRADAS',
      ),
      usados,
      vendidos,
      saldo,
      opcoes,
    };
  }
  private registro(s: Solicitacao) {
    return JSON.parse(
      JSON.stringify({
        modalidade: s.modalidade,
        status: s.status,
        quantidadeDiasFerias: s.quantidadeDiasFerias,
        quantidadeDiasVendidos: s.quantidadeDiasVendidos,
        abonoPendente: s.abonoPendente,
        parcelas: s.ParcelaFerias,
        diasUtilizados: s.PeriodoAquisitivoFerias.diasUtilizados,
        diasVendidos: s.PeriodoAquisitivoFerias.diasVendidos,
      }),
    );
  }
  async previa(id: string, user: any) {
    this.autorizarDP(user);
    const s = await this.carregar(this.prisma, id),
      c = this.contexto(s);
    await this.regras.validarColaboradorNaoAfastado(c.p.usuarioId);
    return {
      versao: this.versao(s),
      modalidadeAtual: s.modalidade,
      colaborador: {
        nome: c.p.UsuarioChat.nome,
        usuario: c.p.UsuarioChat.usuario,
      },
      retiradas: c.retiradas.map((p) => ({
        id: p.id,
        ordem: p.ordem,
        quantidadeDias: p.quantidadeDias,
        dataInicio: p.dataInicio,
        dataFim: p.dataFim,
      })),
      saldoReplanejavel: c.saldo,
      dataFimAquisitivo: c.p.dataFimAquisitivo,
      dataLimiteConcessivo: c.p.dataLimiteConcessivo,
      opcoes: c.opcoes,
    };
  }
  async alterar(body: any, ip: string, user: any) {
    this.autorizarDP(user);
    const motivo = String(body?.motivo ?? '').trim();
    if (!motivo || motivo.length > 2000)
      throw new BadRequestException(
        'Informe uma justificativa de até 2.000 caracteres.',
      );
    const inicial = await this.carregar(this.prisma, body?.solicitacaoId);
    await this.prisma.$transaction(
      async (tx) => {
        await this.regras.validarColaboradorNaoAfastado(
          inicial.PeriodoAquisitivoFerias.usuarioId,
          tx,
        );
        await tx.$queryRaw`SELECT "id" FROM "public"."SolicitacaoFerias" WHERE "id" = ${inicial.id}::uuid FOR UPDATE`;
        const s = await this.carregar(tx, inicial.id),
          c = this.contexto(s);
        if (body.versao !== this.versao(s))
          throw new ConflictException(
            'A solicitação foi alterada. Reabra o replanejamento para conferir os dados.',
          );
        const opcao = c.opcoes.find(
          (item) => item.modalidade === body.modalidade,
        );
        if (!opcao)
          throw new BadRequestException(
            'A modalidade não é compatível com as parcelas retiradas e o saldo disponível.',
          );
        if (
          !Array.isArray(body.datasRestantes) ||
          body.datasRestantes.length !== opcao.diasRestantes.length
        )
          throw new BadRequestException(
            'Informe as datas somente das novas parcelas.',
          );
        const ordemInicial = Math.max(...s.ParcelaFerias.map((p) => p.ordem));
        const novas: Array<{
          ordem: number;
          quantidadeDias: number;
          dataInicio: Date;
          dataFim: Date;
          dataRetorno: Date;
        }> = [];
        for (let index = 0; index < opcao.diasRestantes.length; index++) {
          const valor = body.datasRestantes[index];
          if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor))
            throw new BadRequestException('Data inválida para a nova parcela.');
          const inicio = new Date(valor + 'T00:00:00Z');
          if (
            !Number.isFinite(+inicio) ||
            inicio.toISOString().slice(0, 10) !== valor
          )
            throw new BadRequestException('Data inválida para a nova parcela.');
          validarInicioAposAquisicao(inicio, c.p.dataFimAquisitivo);
          this.regras.validarAntecedenciaMinima(inicio);
          this.regras.validarDiaSemana(inicio);
          await this.regras.validarFeriados(inicio, c.p.UsuarioChat.empresa);
          const fim = this.regras.calcularDataFim(
            inicio,
            opcao.diasRestantes[index],
          );
          if (fim > c.p.dataLimiteConcessivo)
            throw new BadRequestException(
              'A nova parcela deve terminar dentro do limite concessivo.',
            );
          novas.push({
            ordem: ordemInicial + index + 1,
            quantidadeDias: opcao.diasRestantes[index],
            dataInicio: inicio,
            dataFim: fim,
            dataRetorno: this.regras.calcularDataRetorno(fim),
          });
        }
        this.regras.validarOrdemCronologicaParcelas([...c.retiradas, ...novas]);
        this.regras.validarSobreposicaoParcelas([...c.retiradas, ...novas]);
        if (c.abertas.length) {
          const result = await tx.parcelaFerias.updateMany({
            where: {
              id: { in: c.abertas.map((p) => p.id) },
              status: { notIn: ['FERIAS_RETIRADAS', 'EM_FERIAS', 'CANCELADO'] },
            },
            data: { status: 'CANCELADO' },
          });
          if (result.count !== c.abertas.length)
            throw new ConflictException(
              'Uma parcela foi alterada durante o replanejamento.',
            );
          await bloquearAssinaturasFerias(tx, c.abertas.map(p => p.id), 'Parcela substituída pelo replanejamento de férias.', user?.sam);
        }
        if (novas.length)
          await tx.parcelaFerias.createMany({
            data: novas.map((parcela) => ({
              ...parcela,
              solicitacaoId: s.id,
              status: 'AGUARDANDO_APROVACAO',
            })),
          });
        await tx.solicitacaoFerias.update({
          where: { id: s.id },
          data: {
            modalidade: body.modalidade,
            quantidadeDiasFerias:
              c.retiradas.reduce((n, p) => n + p.quantidadeDias, 0) +
              opcao.diasRestantes.reduce((n, dias) => n + dias, 0),
            quantidadeDiasVendidos: opcao.diasVendidos,
            status: 'EM_ANDAMENTO',
            replanejamentoDP: true,
            abonoPendente: opcao.novaVenda > 0,
            abonoAprovadoEm: opcao.novaVenda > 0 ? null : s.abonoAprovadoEm,
            aprovadoPorUsuario: null,
            aprovadoPorNome: null,
            aprovadoPorEmail: null,
            aprovadoEm: null,
          },
        });
        await tx.periodoAquisitivoFerias.update({
          where: { id: c.p.id },
          data: {
            status: 'EM_ANDAMENTO',
            diasUtilizados: c.usados,
            diasVendidos: c.vendidos,
          },
        });
        const depois = await this.carregar(tx, s.id);
        await tx.historicoSolicitacaoFerias.create({
          data: {
            solicitacaoId: s.id,
            tipoEvento: 'EDICAO',
            descricao: `Modalidade replanejada pelo DP. Somente novas parcelas e eventual abono aguardam o gestor. Justificativa: ${motivo}`,
            statusAnterior: s.status,
            statusNovo: 'EM_ANDAMENTO',
            responsavelUsuario: user.sam,
            responsavelNome: user.name ?? user.sam,
            responsavelEmail: user.mail ?? null,
            ipAddress: ip,
            dadosAnteriores: this.registro(s),
            dadosNovos: this.registro(depois),
          },
        });
      },
      { isolationLevel: 'Serializable', maxWait: 5000, timeout: 30000 },
    );
    return {
      message:
        'Modalidade replanejada. As parcelas retiradas foram preservadas; o novo saldo aguarda aprovação do gestor.',
    };
  }
  async aprovarAbono(id: string, ip: string, user: any) {
    const inicial = await this.carregar(this.prisma, id);
    await this.prisma.$transaction(
      async (tx) => {
        await this.regras.validarColaboradorNaoAfastado(
          inicial.PeriodoAquisitivoFerias.usuarioId,
          tx,
        );
        await tx.$queryRaw`SELECT "id" FROM "public"."SolicitacaoFerias" WHERE "id" = ${inicial.id}::uuid FOR UPDATE`;
        const s = await this.carregar(tx, inicial.id);
        if (
          !user?.sam ||
          String(s.gestorUsuario ?? '')
            .trim()
            .toLowerCase() !== String(user.sam).trim().toLowerCase() ||
          String(user.sam).trim().toLowerCase() ===
            s.PeriodoAquisitivoFerias.UsuarioChat.usuario.trim().toLowerCase()
        )
          throw new ForbiddenException(
            'Somente o gestor responsável pode aprovar o abono replanejado.',
          );
        if (
          !s.replanejamentoDP ||
          !s.abonoPendente ||
          ![
            'EM_ANDAMENTO',
            'AGUARDANDO_APROVACAO',
            'APROVADO_PARCIALMENTE',
          ].includes(s.status)
        )
          throw new BadRequestException(
            'Não há abono replanejado pendente de aprovação.',
          );
        const p = s.PeriodoAquisitivoFerias;
        if (
          [
            'AFASTADO',
            'PERDIDO_AFASTAMENTO',
            'SUBSTITUIDO',
            'CONCLUIDO',
            'VENCIDO',
          ].includes(p.status)
        )
          throw new BadRequestException(
            'O período não permite efetivar o abono replanejado.',
          );
        const delta = Math.max(0, s.quantidadeDiasVendidos - p.diasVendidos);
        if (p.diasUtilizados + p.diasVendidos + delta > p.quantidadeDiasDireito)
          throw new BadRequestException(
            'O saldo do período não comporta o abono.',
          );
        const aprovadoEm = new Date();
        const ativas = s.ParcelaFerias.filter(
          (parcela) => parcela.status !== 'CANCELADO',
        );
        const concluido =
          ativas.length > 0 &&
          ativas.every((parcela) => parcela.status === 'FERIAS_RETIRADAS');
        const result = await tx.solicitacaoFerias.updateMany({
          where: { id: s.id, abonoPendente: true },
          data: {
            abonoPendente: false,
            abonoAprovadoEm: aprovadoEm,
            ...(concluido ? { status: 'CONCLUIDO' } : {}),
            aprovadoPorUsuario: user.sam,
            aprovadoPorNome: user.name ?? user.sam,
            aprovadoPorEmail: user.mail ?? null,
            aprovadoEm,
          },
        });
        if (result.count !== 1)
          throw new ConflictException('O abono já foi aprovado ou alterado.');
        await tx.periodoAquisitivoFerias.update({
          where: { id: p.id },
          data: {
            diasVendidos: p.diasVendidos + delta,
            ...(concluido ? { status: 'CONCLUIDO' } : {}),
          },
        });
        await tx.historicoSolicitacaoFerias.create({
          data: {
            solicitacaoId: s.id,
            tipoEvento: 'APROVACAO',
            descricao:
              'Abono resultante do replanejamento aprovado pelo gestor.',
            statusAnterior: s.status,
            statusNovo: concluido ? 'CONCLUIDO' : s.status,
            responsavelUsuario: user.sam,
            responsavelNome: user.name ?? user.sam,
            responsavelEmail: user.mail ?? null,
            ipAddress: ip,
            dadosNovos: {
              diasVendidos: s.quantidadeDiasVendidos,
              aprovadoEm: aprovadoEm.toISOString(),
            },
          },
        });
      },
      { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 },
    );
    return { message: 'Abono aprovado pelo gestor.' };
  }
}
