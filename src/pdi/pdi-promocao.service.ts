import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PdiTransacaoService } from './pdi-transacao.service';
import { identidadePdi } from './pdi-regras';
import { ErroZeev, PdiZeevClient } from './pdi-zeev.client';
import {
  montarPedido,
  referenciaPdi,
  statusProtegido,
  validarProposta,
} from './pdi-promocao-regras';

@Injectable()
export class PdiPromocaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transacao: PdiTransacaoService,
    private readonly zeev: PdiZeevClient,
  ) {}

  private async ler(id: string, user: any, escrita = false) {
    const actor = identidadePdi(user);
    return this.prisma.$transaction(async (tx) => {
      const ref = await tx.pdiPlano.findUnique({
        where: { id },
        select: { colaboradorId: true },
      });
      if (!ref) throw new NotFoundException('PDI não encontrado.');
      await tx.$queryRaw`SELECT id FROM public."UsuarioChat" WHERE id=${ref.colaboradorId}::uuid FOR SHARE`;
      const plano = await tx.pdiPlano.findUniqueOrThrow({
        where: { id },
        include: { colaborador: true, etapas: true, promocaoZeev: true },
      });
      const gestor =
        plano.colaborador.ativo &&
        plano.colaborador.gestorUsuario?.trim().toLowerCase() === actor.sam &&
        plano.colaborador.adObjectGuid.toLowerCase() !==
          actor.guid.toLowerCase();
      if (!gestor && !actor.td)
        throw new ForbiddenException(
          'Somente o gestor atual e T&D podem consultar a proposta.',
        );
      if (escrita) {
        if (!gestor)
          throw new ForbiddenException(
            'A proposta é de responsabilidade do gestor atual.',
          );
        if (
          plano.status !== 'ABERTO' ||
          !plano.etapas.some(
            (e) => e.numero === 9 && e.status === 'EM_ANDAMENTO',
          )
        )
          throw new ConflictException(
            'A proposta pertence à decisão final do gestor, após a aprovação de T&D.',
          );
      }
      const cadastro = escrita
        ? await tx.usuarioChat.findMany({
            where: {
              ativo: true,
              usuario: { equals: actor.sam, mode: 'insensitive' },
              adObjectGuid: { equals: actor.guid, mode: 'insensitive' },
            },
            take: 2,
          })
        : [];
      if (escrita && (cadastro.length !== 1 || !cadastro[0].email))
        throw new BadRequestException(
          'Regularize o e-mail corporativo do gestor no cadastro da Intranet/AD.',
        );
      return {
        plano,
        actor,
        email: cadastro[0]?.email?.trim().toLowerCase() || '',
      };
    });
  }

  async obter(id: string, user: any) {
    return (await this.ler(id, user)).plano.promocaoZeev;
  }

  async formulario(id: string, user: any) {
    const { plano, email } = await this.ler(id, user, true);
    if (statusProtegido(plano.promocaoZeev?.status))
      throw new ConflictException(
        'Consulte a proposta já enviada ou em confirmação.',
      );
    try {
      const contexto = await this.zeev.contexto(email);
      const campos = await this.zeev.campos();
      await this.ler(id, user, true);
      const normal = (v: string) =>
        v
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .trim()
          .toLowerCase();
      const casar = (name: string, v?: string | null) =>
        campos
          .find((c) => c.name === name)
          ?.attributes.find((a) => normal(a) === normal(v || '')) || '';
      const defaults = {
        empresa: casar('empresa', plano.empresaAbertura),
        cargo: casar('cargo', plano.cargoAbertura),
        setor: casar('setor', plano.departamentoAbertura),
        localDeTrabalho: casar('localDeTrabalho', plano.regional),
        cargoProposta: casar('cargoProposta', plano.cargoPretendido),
        seraNecessarioNovosAcessosSistemicos: 'Não',
        seraoNecessariosNovosEquipamentos: 'Não',
        justificativaDaPromocao: plano.justificativa,
        ...((plano.promocaoZeev?.dados as object) || {}),
        nomeDoColaborador: plano.colaborador.nome,
        tipoDeSolicitacao: 'Promoção',
      };
      return {
        campos,
        defaults,
        versao: plano.promocaoZeev?.versao || 0,
        solicitante: { nome: contexto.solicitante.name, email },
        processoId: contexto.flowId,
      };
    } catch (e) {
      this.erroSeguro(e);
    }
  }

  async salvar(id: string, body: any, user: any) {
    const before = await this.ler(id, user, true);
    try {
      const contexto = await this.zeev.contexto(before.email);
      const campos = await this.zeev.campos();
      return await this.transacao.executar(
        id,
        user,
        async (tx, plano, actor, gestor) => {
          this.transacao.exigirEtapa(plano, actor, gestor, [9], 'GESTOR');
          const atual = await tx.pdiPromocaoZeev.findUnique({
            where: { pdiId: id },
          });
          if (statusProtegido(atual?.status))
            throw new ConflictException(
              'Proposta enviada ou em confirmação. Não é permitido substituir ou reenviar.',
            );
          if (
            !Number.isInteger(body?.versao) ||
            body.versao !== (atual?.versao || 0)
          )
            throw new ConflictException(
              'A proposta foi atualizada. Feche e abra novamente o formulário.',
            );
          const cadastro = await tx.usuarioChat.findFirst({
            where: {
              ativo: true,
              usuario: { equals: actor.sam, mode: 'insensitive' },
              adObjectGuid: { equals: actor.guid, mode: 'insensitive' },
            },
          });
          if (cadastro?.email?.trim().toLowerCase() !== before.email)
            throw new ConflictException(
              'O cadastro do gestor mudou. Atualize o formulário.',
            );
          const dados = validarProposta(
            body?.dados,
            campos,
            plano.colaborador.nome,
          );
          const data = {
            processoId: contexto.flowId,
            dados,
            gestorUsuario: actor.sam,
            gestorEmail: before.email,
            gestorNome: contexto.solicitante.name,
            gestorZeevId: contexto.solicitante.id,
            status: 'RASCUNHO',
            erro: null,
          };
          const registro = atual
            ? await tx.pdiPromocaoZeev.update({
                where: { pdiId: id },
                data: { ...data, versao: { increment: 1 } },
              })
            : await tx.pdiPromocaoZeev.create({ data: { pdiId: id, ...data } });
          await this.transacao.historico(
            tx,
            id,
            actor,
            'PROMOCAO_PROPOSTA_SALVA',
            'Gestor preparou a proposta de promoção.',
            { propostaId: registro.id, versao: registro.versao },
          );
          return registro;
        },
      );
    } catch (e) {
      this.erroSeguro(e);
    }
  }

  async enviar(id: string, body: any, user: any) {
    const before = await this.ler(id, user, true);
    const registro = await this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(plano, actor, gestor, [9], 'GESTOR');
        const r = await tx.pdiPromocaoZeev.findUnique({ where: { pdiId: id } });
        if (!r)
          throw new BadRequestException(
            'Prepare e salve a proposta antes de enviar.',
          );
        if (statusProtegido(r.status))
          throw new ConflictException(
            'Esta proposta já foi enviada ou aguarda confirmação. Consulte o protocolo.',
          );
        if (
          r.versao !== body?.versao ||
          r.gestorUsuario !== actor.sam ||
          r.gestorEmail !== before.email
        )
          throw new ConflictException(
            'Atualize e salve a proposta com o gestor atual antes do envio.',
          );
        const tentativaId = randomUUID();
        const reservado = await tx.pdiPromocaoZeev.update({
          where: { id: r.id },
          data: {
            status: 'ENVIANDO',
            tentativaId,
            envioIniciadoEm: new Date(),
            erro: null,
            versao: { increment: 1 },
          },
        });
        await this.transacao.historico(
          tx,
          id,
          actor,
          'PROMOCAO_ZEEV_ENVIO_INICIADO',
          'Gestor confirmou o envio da proposta ao Zeev.',
          { propostaId: r.id, tentativaId },
        );
        return reservado;
      },
    );
    let protocolo: number | undefined;
    try {
      const contexto = await this.zeev.contexto(registro.gestorEmail);
      if (
        contexto.flowId !== registro.processoId ||
        contexto.solicitante.id !== registro.gestorZeevId
      )
        throw new ErroZeev(
          'A configuração ou o cadastro do solicitante mudou. Revise a proposta.',
        );
      const campos = await this.zeev.campos();
      const dados = validarProposta(
        registro.dados,
        campos,
        (registro.dados as any).nomeDoColaborador,
      );
      protocolo = await this.zeev.criar(
        contexto,
        montarPedido(id, contexto.flowId, dados, campos, registro.gestorNome),
      );
      return await this.confirmar(
        registro.id,
        registro.tentativaId!,
        protocolo,
      );
    } catch (e) {
      const incerto =
        protocolo !== undefined || (e instanceof ErroZeev && e.incerto);
      const mensagem = protocolo
        ? `O Zeev retornou o protocolo ${protocolo}, mas o registro local aguarda confirmação. Confirme esse protocolo antes de reenviar.`
        : e instanceof ErroZeev
          ? e.message
          : 'Não foi possível concluir o envio. Confira o estado da proposta antes de tentar novamente.';
      try {
        await this.prisma.$transaction(async (tx) => {
          const changed = await tx.pdiPromocaoZeev.updateMany({
            where: {
              id: registro.id,
              tentativaId: registro.tentativaId,
              status: 'ENVIANDO',
            },
            data: {
              status: incerto ? 'INCERTO' : 'FALHA',
              erro: mensagem,
              versao: { increment: 1 },
            },
          });
          if (changed.count)
            await this.transacao.historico(
              tx,
              id,
              before.actor,
              incerto
                ? 'PROMOCAO_ZEEV_SEM_CONFIRMACAO'
                : 'PROMOCAO_ZEEV_RECUSADA',
              mensagem,
              { tentativaId: registro.tentativaId },
            );
        });
      } catch {
        /* ENVIANDO permanece bloqueado se o banco estiver indisponível. */
      }
      throw new ServiceUnavailableException(mensagem);
    }
  }

  private async confirmar(
    propostaId: string,
    tentativaId: string,
    instanciaId: number,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const ref = await tx.pdiPromocaoZeev.findUniqueOrThrow({
        where: { id: propostaId },
        include: { plano: { select: { colaboradorId: true } } },
      });
      await tx.$queryRaw`SELECT id FROM public."UsuarioChat" WHERE id=${ref.plano.colaboradorId}::uuid FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM pdi."PdiPlano" WHERE id=${ref.pdiId}::uuid FOR UPDATE`;
      const r = await tx.pdiPromocaoZeev.findUniqueOrThrow({
        where: { id: propostaId },
      });
      if (r.status === 'ENVIADO' && r.instanciaId === instanciaId) return r;
      if (
        r.tentativaId !== tentativaId ||
        !['ENVIANDO', 'INCERTO'].includes(r.status)
      )
        throw new ConflictException(
          'Esta tentativa de envio não está mais vigente.',
        );
      const plano = await tx.pdiPlano.findUniqueOrThrow({
        where: { id: r.pdiId },
        include: { colaborador: true, etapas: true },
      });
      if (
        plano.status !== 'ABERTO' ||
        !plano.etapas.some((e) => e.numero === 9 && e.status === 'EM_ANDAMENTO')
      )
        throw new ConflictException(
          'O PDI não está aguardando a confirmação da promoção.',
        );
      const registro = await tx.pdiPromocaoZeev.update({
        where: { id: propostaId },
        data: {
          status: 'ENVIADO',
          instanciaId,
          enviadoEm: new Date(),
          erro: null,
          versao: { increment: 1 },
        },
      });
      // A autorização/decisão já foi registrada na reserva. Uma troca AD durante a chamada
      // não pode apagar o protocolo de uma solicitação efetivamente criada.
      const actor = { sam: r.gestorUsuario, guid: '', td: false };
      await this.transacao.avancar(tx, plano, 9, actor, {
        decisaoPromocao: 'SOLICITAR',
        justificativa: (r.dados as any).justificativaDaPromocao,
        integracaoZeev: 'ENVIADO',
        instanciaId,
      });
      await tx.pdiPlano.update({
        where: { id: plano.id },
        data: {
          status: 'CONCLUIDO',
          encerradoEm: new Date(),
          motivoEncerramento: (r.dados as any).justificativaDaPromocao,
          decisaoPromocao: 'SOLICITAR',
          decisaoPromocaoEm: new Date(),
          decisaoPromocaoPorUsuario: r.gestorUsuario,
        },
      });
      await this.transacao.historico(
        tx,
        plano.id,
        actor,
        'PROMOCAO_ZEEV_ENVIADA',
        'Proposta registrada no Zeev em nome do gestor; ciclo do PDI concluído.',
        { instanciaId, propostaId },
      );
      return registro;
    });
  }

  async consultar(id: string, body: any, user: any) {
    const { plano } = await this.ler(id, user);
    const r = plano.promocaoZeev;
    if (!r) throw new NotFoundException('Proposta não encontrada.');
    const protocolo = r.instanciaId || body?.instanciaId;
    if (!Number.isInteger(protocolo) || protocolo <= 0)
      throw new BadRequestException('Informe o protocolo exibido no Zeev.');
    if (r.status !== 'ENVIADO' && !['ENVIANDO', 'INCERTO'].includes(r.status))
      throw new ConflictException('Esta proposta ainda não foi enviada.');
    try {
      const data = await this.zeev.consultar(protocolo);
      await this.ler(id, user);
      if (r.status !== 'ENVIADO') {
        if (
          data?.flow?.id !== r.processoId ||
          data?.requester?.id !== r.gestorZeevId ||
          !Array.isArray(data?.formFields) ||
          !data.formFields.some(
            (f) =>
              f.name === 'justificativaDaPromocao' &&
              typeof f.value === 'string' &&
              f.value.includes(referenciaPdi(id)),
          )
        )
          throw new BadRequestException(
            'O protocolo não corresponde ao processo, ao gestor e à referência deste PDI.',
          );
        await this.confirmar(r.id, r.tentativaId!, protocolo);
      }
      const situacaoZeev = {
        ativa: typeof data.active === 'boolean' ? data.active : null,
        resultado:
          typeof data.flowResult === 'string'
            ? data.flowResult.slice(0, 500)
            : null,
      };
      return this.prisma.pdiPromocaoZeev.update({
        where: { id: r.id },
        data: { situacaoZeev, consultadoEm: new Date() },
      });
    } catch (e) {
      this.erroSeguro(e);
    }
  }

  private erroSeguro(error: unknown): never {
    if (error instanceof ErroZeev)
      throw new ServiceUnavailableException(error.message);
    if (
      error instanceof BadRequestException ||
      error instanceof ConflictException ||
      error instanceof ForbiddenException ||
      error instanceof ServiceUnavailableException
    )
      throw error;
    throw new ServiceUnavailableException(
      'Não foi possível concluir a operação da proposta. Atualize o PDI e tente novamente.',
    );
  }
}
