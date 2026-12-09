import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { podeRepetirEnvio } from '../email/email-retry';
import type {
  Prisma,
  FeriasNotificacaoEmail,
} from '../../generated/prisma/client';
import {
  emailFerias,
  LinhaFeriasEmail,
  mensagemFerias,
  mesFerias,
  STATUS_FERIAS_CONFIRMADAS,
} from './feriasNotificacoes.utils';

@Injectable()
export class FeriasNotificacoesService {
  private readonly logger = new Logger(FeriasNotificacoesService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  // Não é executado no bootstrap: somente pelos agendamentos.
  @Cron('*/5 * * * *', {
    name: 'ferias-notificacoes',
    timeZone: 'America/Sao_Paulo',
    waitForCompletion: true,
  })
  async processar() {
    try {
      const ativacao = await this.prisma.feriasNotificacaoEmail.findUnique({
        where: { chave: 'ATIVACAO' },
      });
      if (!ativacao)
        throw new Error(
          'Marco de ativação ausente. Aplique a migration de notificações de férias.',
        );
      const eventos = await this.prisma.historicoSolicitacaoFerias.findMany({
        where: {
          createdAt: { gte: ativacao.createdAt },
          notificacoesEmail: { none: {} },
          tipoEvento: { in: ['CRIACAO', 'APROVACAO', 'EDICAO'] },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 100,
      });
      for (const evento of eventos) {
        const dados = evento.dadosNovos as Record<string, unknown> | null;
        const edicaoPendente =
          evento.tipoEvento === 'EDICAO' &&
          (evento.statusNovo === 'AGUARDANDO_APROVACAO' ||
            (evento.statusNovo === 'EM_ANDAMENTO' &&
              Array.isArray(dados?.parcelas)));
        const tipos =
          evento.tipoEvento === 'APROVACAO'
            ? ['APROVACAO_GRH']
            : evento.tipoEvento === 'CRIACAO' || edicaoPendente
              ? ['PENDENCIA_GRH', 'PENDENCIA_GESTOR']
              : ['IGNORADO'];
        await this.prisma.feriasNotificacaoEmail.createMany({
          skipDuplicates: true,
          data: tipos.map((tipo) => ({
            chave: `${evento.id}:${tipo}`,
            historicoId: evento.id,
            tipo,
            status: tipo === 'IGNORADO' ? 'IGNORADO' : 'PENDENTE',
          })),
        });
      }
      // Uma queda após DATA é ambígua: nunca repetir automaticamente.
      await this.prisma.feriasNotificacaoEmail.updateMany({
        where: {
          status: 'ENVIANDO',
          updatedAt: { lt: new Date(Date.now() - 15 * 60000) },
        },
        data: {
          status: 'INCERTO',
          erro: 'Execução interrompida. Conferir SMTP antes de repetir.',
        },
      });
      const fila = await this.prisma.feriasNotificacaoEmail.findMany({
        where: {
          status: { in: ['PENDENTE', 'RETENTAR'] },
          tentarApos: { lte: new Date() },
          tentativas: { lt: 12 },
        },
        orderBy: [{ tentarApos: 'asc' }, { id: 'asc' }],
        take: 100,
      });
      for (const item of fila) {
        try {
          await this.enviar(item);
        } catch (error) {
          this.logger.error(
            `Notificação ${item.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : String(error));
    }
  }

  private grh() {
    const email = emailFerias(
      process.env.FERIAS_RH_EMAIL?.trim() || process.env.FERIADOS_EMAIL_GRH,
    );
    if (!email)
      throw new Error(
        'Configure FERIAS_RH_EMAIL ou FERIADOS_EMAIL_GRH com o endereço completo do GRH.',
      );
    return email;
  }

  private async preparar(item: FeriasNotificacaoEmail) {
    if (item.tipo.startsWith('MENSAL_')) {
      if (!item.mensagem) throw new Error('Relatório mensal sem conteúdo.');
      return {
        destinatario:
          item.tipo === 'MENSAL_GRH'
            ? this.grh()
            : await this.emailGestor(item.chave.split(':GESTOR:')[1]),
        mensagem: item.mensagem as unknown as ReturnType<typeof mensagemFerias>,
      };
    }
    const evento = await this.prisma.historicoSolicitacaoFerias.findUnique({
      where: { id: item.historicoId! },
      include: {
        SolicitacaoFerias: {
          include: {
            ParcelaFerias: { orderBy: { ordem: 'asc' } },
            PeriodoAquisitivoFerias: { include: { UsuarioChat: true } },
          },
        },
      },
    });
    if (!evento) return null;
    const s = evento.SolicitacaoFerias,
      u = s.PeriodoAquisitivoFerias.UsuarioChat;
    const dados = evento.dadosNovos as Record<string, unknown> | null;
    const aprovacao = item.tipo === 'APROVACAO_GRH';
    const abono =
      aprovacao && typeof dados?.diasVendidos === 'number' && !dados?.parcelaId;
    let parcelas = s.ParcelaFerias.filter(
      (p) => p.status !== 'CANCELADO' && p.status !== 'REPROVADO',
    );
    if (aprovacao) {
      parcelas = parcelas.filter(
        (p) => !dados?.parcelaId || p.id === dados.parcelaId,
      );
      if (abono) parcelas = [];
      if (['CANCELADO', 'REPROVADO'].includes(s.status)) return null;
    } else {
      if (['CANCELADO', 'REPROVADO', 'CONCLUIDO'].includes(s.status))
        return null;
      parcelas = parcelas.filter((p) => p.status === 'AGUARDANDO_APROVACAO');
      if (!parcelas.length && !s.abonoPendente) return null;
    }
    const destinatario =
      item.tipo === 'PENDENCIA_GESTOR'
        ? await this.emailGestor(s.gestorUsuario, s.gestorEmail)
        : this.grh();
    const linhas: LinhaFeriasEmail[] = parcelas.map((p) => ({
      colaborador: u.nome,
      filial: u.empresa,
      gestor: s.gestorNome,
      inicio: p.dataInicio,
      fim: p.dataFim,
      retorno: p.dataRetorno,
      dias: p.quantidadeDias,
      status: aprovacao ? String(dados?.statusParcela || p.status) : p.status,
    }));
    const titulo = abono
      ? 'Abono de férias aprovado pelo gestor'
      : aprovacao
        ? 'Férias aprovadas pelo gestor'
        : 'Férias pendentes de aprovação';
    const detalhe = aprovacao
      ? `${u.nome}: aprovação registrada por ${evento.responsavelNome || evento.responsavelUsuario || 'gestor'}.${abono ? ` Abono: ${dados?.diasVendidos} dias vendidos.` : ''}${dados?.etapa === 'GESTOR' ? ' Cadastro manual do DP: ainda depende da aprovação do superior do gestor.' : ''}`
      : `${u.nome}: solicitação aguardando análise do gestor.${s.abonoPendente ? ' Inclui abono pendente de aprovação.' : ''}`;
    return { destinatario, mensagem: mensagemFerias(titulo, detalhe, linhas) };
  }

  private async emailGestor(usuario: string | null, fallback?: string | null) {
    // Os avisos de eventos seguem o responsável gravado na solicitação.
    const gestor = usuario
      ? await this.prisma.usuarioChat.findFirst({
          where: {
            usuario: { equals: usuario, mode: 'insensitive' },
            ativo: true,
          },
          select: { email: true },
        })
      : null;
    const email = emailFerias(gestor?.email) || emailFerias(fallback);
    if (!email)
      throw new Error(
        'Gestor sem endereço de e-mail válido. Confira o cadastro.',
      );
    return email;
  }

  private async enviar(item: FeriasNotificacaoEmail) {
    let preparo: Awaited<ReturnType<FeriasNotificacoesService['preparar']>>;
    try {
      preparo = await this.preparar(item);
      if (preparo) this.email.validarConfiguracao();
    } catch (error) {
      await this.prisma.feriasNotificacaoEmail.updateMany({
        where: { id: item.id, status: { in: ['PENDENTE', 'RETENTAR'] } },
        data: {
          status: item.tentativas >= 11 ? 'FALHA_FINAL' : 'RETENTAR',
          tentarApos: new Date(Date.now() + 30 * 60000),
          tentativas: { increment: 1 },
          erro: error instanceof Error ? error.message : String(error),
        },
      });
      throw error;
    }
    if (!preparo) {
      await this.prisma.feriasNotificacaoEmail.updateMany({
        where: { id: item.id, status: { in: ['PENDENTE', 'RETENTAR'] } },
        data: {
          status: 'IGNORADO',
          erro: 'Pendência encerrada ou solicitação cancelada.',
        },
      });
      return;
    }
    const reserva = await this.prisma.feriasNotificacaoEmail.updateMany({
      where: { id: item.id, status: { in: ['PENDENTE', 'RETENTAR'] } },
      data: {
        status: 'ENVIANDO',
        tentativas: { increment: 1 },
        destinatario: preparo.destinatario,
        mensagem: preparo.mensagem,
        erro: null,
      },
    });
    if (reserva.count !== 1) return;
    let status = 'INCERTO',
      erro: string | null = null;
    try {
      const resposta = await this.email.enviarEmCopiaOculta(
        [preparo.destinatario],
        preparo.mensagem,
      );
      status = resposta.aceitos.includes(preparo.destinatario)
        ? 'ENVIADO'
        : resposta.rejeitados.includes(preparo.destinatario)
          ? 'RETENTAR'
          : 'INCERTO';
      if (status !== 'ENVIADO')
        erro = 'SMTP não confirmou aceite para este destinatário.';
    } catch (error) {
      status = podeRepetirEnvio(error) ? 'RETENTAR' : 'INCERTO';
      erro = error instanceof Error ? error.message : String(error);
    }
    if (status === 'RETENTAR' && item.tentativas >= 11) status = 'FALHA_FINAL';
    // Falha de persistência após aceite deixa ENVIANDO e não provoca reenvio.
    await this.prisma.feriasNotificacaoEmail.update({
      where: { id: item.id },
      data: {
        status,
        erro,
        tentarApos: new Date(Date.now() + 30 * 60000),
        ...(status === 'ENVIADO' ? { enviadoEm: new Date() } : {}),
      },
    });
    if (status !== 'ENVIADO')
      this.logger.error(`Notificação ${item.id}: ${status}. ${erro}`);
  }

  @Cron('0 8 1 * *', {
    name: 'ferias-relatorio-mensal',
    timeZone: 'America/Sao_Paulo',
    waitForCompletion: true,
  })
  async relatorioMensal(agora = new Date()) {
    const mes = mesFerias(agora);
    // Foto do calendário e de sua hierarquia no momento da emissão.
    const parcelas = await this.prisma.parcelaFerias.findMany({
      where: {
        status: { in: [...STATUS_FERIAS_CONFIRMADAS] },
        dataInicio: { lt: mes.fim },
        dataFim: { gte: mes.inicio },
        SolicitacaoFerias: { status: { notIn: ['CANCELADO', 'REPROVADO'] } },
      },
      orderBy: [{ dataInicio: 'asc' }, { id: 'asc' }],
      include: {
        SolicitacaoFerias: {
          include: {
            PeriodoAquisitivoFerias: { include: { UsuarioChat: true } },
          },
        },
      },
    });
    const grupos = new Map<string, LinhaFeriasEmail[]>(),
      todas: LinhaFeriasEmail[] = [];
    for (const p of parcelas) {
      const u = p.SolicitacaoFerias.PeriodoAquisitivoFerias.UsuarioChat;
      const linha = {
        colaborador: u.nome,
        filial: u.empresa,
        gestor: u.gestorNome,
        inicio: p.dataInicio,
        fim: p.dataFim,
        retorno: p.dataRetorno,
        dias: p.quantidadeDias,
        status: p.status,
      };
      todas.push(linha);
      const sam = u.gestorUsuario?.trim().toLowerCase();
      if (sam) {
        const grupo = grupos.get(sam) || [];
        grupo.push(linha);
        grupos.set(sam, grupo);
      } else
        this.logger.warn(
          `Colaborador ${u.id} sem gestor atual: incluído apenas no relatório do GRH.`,
        );
    }
    const mensagem = (linhas: LinhaFeriasEmail[]) =>
      mensagemFerias(
        `Férias programadas — ${mes.nome}`,
        `Férias aprovadas que coincidem com ${mes.nome}. Inclui períodos iniciados no mês anterior.`,
        linhas,
      );
    const data: Prisma.FeriasNotificacaoEmailCreateManyInput[] = [
      {
        chave: `MENSAL:${mes.chave}:GRH`,
        tipo: 'MENSAL_GRH',
        mensagem: mensagem(todas),
      },
    ];
    for (const [sam, linhas] of grupos) {
      // Armazena a identidade para resolver o e-mail sem perder o relatório se faltar cadastro.
      data.push({
        chave: `MENSAL:${mes.chave}:GESTOR:${sam}`,
        tipo: 'MENSAL_GESTOR',
        mensagem: mensagem(linhas),
        destinatario: sam,
      });
    }
    await this.prisma.feriasNotificacaoEmail.createMany({
      data,
      skipDuplicates: true,
    });
    await this.processar();
  }
}
