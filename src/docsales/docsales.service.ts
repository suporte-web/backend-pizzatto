import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { DocSalesClient, DocSalesError } from './docsales.client';
import {
  AssinaturasArquivosService,
  hashPdf,
} from './assinaturas-arquivos.service';
import { conferirSequencia } from './docsales-sequencia';
import {
  exigirDesenvolvimento,
  hojeBrasilia,
  identidadeAssinatura,
  motivoAssinatura,
  STATUS_FINAIS,
} from './assinaturas-regras';
import type { DocSalesDocument } from './docsales.types';

export const includeAssinatura = {
  signatarios: {
    include: { usuario: true },
    orderBy: { ordem: 'asc' as const },
  },
};
export type DocumentoAssinatura = Prisma.AssinaturaDocumentoGetPayload<{
  include: typeof includeAssinatura;
}>;
export type AdaptadorAssinatura = {
  // O adaptador trava a entidade de negócio ANTES do registro de assinatura.
  bloquear(
    tx: Prisma.TransactionClient,
    doc: DocumentoAssinatura,
  ): Promise<void>;
  validar(
    tx: Prisma.TransactionClient,
    doc: DocumentoAssinatura,
  ): Promise<boolean>;
  concluir(
    tx: Prisma.TransactionClient,
    doc: DocumentoAssinatura,
    data: Date,
  ): Promise<string>;
  gerenciar(user: any): boolean;
  prontoEnvio?(
    tx: Prisma.TransactionClient,
    doc: DocumentoAssinatura,
  ): Promise<boolean>;
};
class AguardarCancelamento extends Error {}
@Injectable()
export class DocSalesService {
  private readonly logger = new Logger(DocSalesService.name);
  private readonly adaptadores = new Map<string, AdaptadorAssinatura>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: DocSalesClient,
    private readonly arquivos: AssinaturasArquivosService,
  ) {}
  registrar(modulo: string, adaptador: AdaptadorAssinatura) {
    this.adaptadores.set(modulo, adaptador);
  }
  private adaptador(doc: DocumentoAssinatura) {
    const result = this.adaptadores.get(doc.modulo);
    if (!result)
      throw new BadRequestException('Módulo de assinatura indisponível.');
    return result;
  }
  async ator(user: any) {
    const actor = identidadeAssinatura(user);
    const usuario = await this.prisma.usuarioChat.findUnique({
      where: { adObjectGuid: actor.guid },
    });
    if (
      !usuario ||
      !usuario.ativo ||
      usuario.usuario.toLowerCase() !== actor.sam ||
      (usuario.dataDemissao && usuario.dataDemissao <= new Date())
    )
      throw new ForbiddenException('Usuário sem vínculo ativo na Intranet.');
    return usuario;
  }
  async carregar(id: string) {
    const doc = await this.prisma.assinaturaDocumento.findUnique({
      where: { id },
      include: includeAssinatura,
    });
    if (!doc) throw new NotFoundException('Documento não encontrado.');
    return doc;
  }
  async evento(
    tx: Prisma.TransactionClient,
    id: string,
    tipo: string,
    descricao: string,
    user?: string,
    chave = `${id}:${tipo}:${randomBytes(12).toString('hex')}`,
  ) {
    await tx.assinaturaEvento.createMany({
      data: [
        { documentoId: id, chave, tipo, descricao, responsavelUsuario: user },
      ],
      skipDuplicates: true,
    });
  }
  async solicitarCancelamento(
    tx: Prisma.TransactionClient,
    id: string,
    motivo: string,
    user?: string,
  ) {
    const doc = await tx.assinaturaDocumento.findUniqueOrThrow({
      where: { id },
    });
    if (doc.cancelamentoEm) return;
    await tx.assinaturaDocumento.update({
      where: { id },
      data: {
        ativo: false,
        cancelamentoEm: new Date(),
        motivoCancelamento: motivo,
        ...(doc.status === 'ASSINADO'
          ? {}
          : { status: 'CANCELAMENTO_PENDENTE' }),
      },
    });
    await tx.assinaturaOperacao.updateMany({
      where: { documentoId: id, tipo: 'ENVIAR', status: 'PENDENTE' },
      data: { status: 'CANCELADO' },
    });
    if (doc.status !== 'ASSINADO')
      await tx.assinaturaOperacao.createMany({
        data: [{ documentoId: id, tipo: 'CANCELAR', chave: `${id}:CANCELAR` }],
        skipDuplicates: true,
      });
    await this.evento(tx, id, 'CANCELAMENTO_SOLICITADO', motivo, user);
  }
  private async contexto(doc: DocumentoAssinatura, iniciarEnvio = false) {
    return this.prisma.$transaction(async (tx) => {
      await this.adaptador(doc).bloquear(tx, doc);
      await tx.$queryRaw`SELECT id FROM assinaturas."AssinaturaDocumento" WHERE id = ${doc.id}::uuid FOR UPDATE`;
      const atual = await tx.assinaturaDocumento.findUniqueOrThrow({
        where: { id: doc.id },
        include: includeAssinatura,
      });
      if (!atual.ativo || atual.cancelamentoEm) return false;
      const participantesAtivos = atual.signatarios.every(
        (s) =>
          s.usuario.ativo &&
          (!s.usuario.dataDemissao || s.usuario.dataDemissao > new Date()),
      );
      if (
        !participantesAtivos ||
        !(await this.adaptador(atual).validar(tx, atual))
      ) {
        await this.solicitarCancelamento(
          tx,
          atual.id,
          'Contexto de negócio alterado ou participante sem vínculo ativo.',
        );
        return false;
      }
      if (iniciarEnvio) {
        const adapter = this.adaptador(atual);
        if (adapter.prontoEnvio && !(await adapter.prontoEnvio(tx, atual)))
          throw new AguardarCancelamento();
        await tx.assinaturaDocumento.update({
          where: { id: atual.id },
          data: { status: 'ENVIANDO' },
        });
      }
      return true;
    });
  }
  resumo(doc: DocumentoAssinatura, userId?: string) {
    const signer = doc.signatarios.find((s) => s.usuarioId === userId);
    const dp = doc.signatarios.find((s) => s.ordem === 1);
    const dpAssinou = dp?.status === 'approved' && !!dp.assinadoEm && Number.isFinite(+dp.assinadoEm);
    return {
      id: doc.id,
      descricao: doc.descricao,
      status: doc.status,
      ativo: doc.ativo,
      criadoEm: doc.createdAt,
      enviadoEm: doc.enviadoEm,
      prazoAssinatura: doc.prazoAssinatura,
      enviadoForaPrazo: doc.enviadoForaPrazo,
      diasAtrasoEnvio: doc.diasAtrasoEnvio,
      justificativaAtraso: doc.justificativaAtraso,
      concluidoForaPrazo: doc.concluidoForaPrazo,
      concluidoEm: doc.concluidoEm,
      cancelamentoEm: doc.cancelamentoEm,
      erro: doc.erro,
      temFinal: !!doc.finalHash,
      documentoFeriasId: doc.documentoFeriasId,
      podeAssinar:
        !!signer &&
        signer.status !== 'approved' &&
        doc.ativo &&
        !doc.cancelamentoEm &&
        [
          'AGUARDANDO_ASSINATURA_DP',
          'AGUARDANDO_ASSINATURA_COLABORADOR',
        ].includes(doc.status) &&
        (signer.ordem === 1 || dpAssinou),
      signatarios: doc.signatarios.map((s) => ({
        nome: s.nome,
        papel: s.papel,
        ordem: s.ordem,
        status: s.status,
        assinadoEm: s.assinadoEm,
      })),
    };
  }
  async minhas(user: any) {
    const actor = await this.ator(user);
    const docs = await this.prisma.assinaturaDocumento.findMany({
      where: { signatarios: { some: { usuarioId: actor.id } } },
      include: includeAssinatura,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const result: ReturnType<typeof this.resumo>[] = [];
    for (const doc of docs) {
      if (doc.ativo && !STATUS_FINAIS.includes(doc.status))
        await this.contexto(doc);
      result.push(this.resumo(await this.carregar(doc.id), actor.id));
    }
    return result;
  }
  async acesso(id: string, user: any) {
    const actor = await this.ator(user);
    let doc = await this.carregar(id);
    // Administradores também precisam ser o signatário selecionado: sem personificação.
    if (!doc.signatarios.some((s) => s.usuarioId === actor.id))
      throw new ForbiddenException('Você não é signatário deste documento.');
    if (!(await this.contexto(doc)))
      throw new ConflictException(
        'Assinatura indisponível para este documento.',
      );
    if (!doc.externoId)
      throw new ConflictException('Documento ainda não enviado.');
    const remote = await this.client.consultar(doc.externoId);
    await this.aplicar(doc, remote);
    doc = await this.carregar(id);
    if (!this.resumo(doc, actor.id).podeAssinar)
      throw new ConflictException(
        'Assinatura bloqueada, concluída ou aguardando o primeiro signatário.',
      );
    const match = remote.signers.find(
      (s) =>
        s.email?.toLowerCase() ===
        doc.signatarios.find((s) => s.usuarioId === actor.id)!.email,
    );
    let url: URL;
    try {
      url = new URL(match?.url_to_sign || '');
    } catch {
      throw new ConflictException('Link de assinatura indisponível.');
    }
    if (
      url.origin !== 'https://web.docsales.com' ||
      !url.pathname.startsWith('/approval/') ||
      url.username ||
      url.password
    )
      throw new ConflictException('Link de assinatura inválido.');
    // Revalida após a consulta externa para não liberar um documento cancelado nesse intervalo.
    if (!(await this.contexto(doc)))
      throw new ConflictException('Assinatura indisponível.');
    return { url: url.toString() };
  }
  async autorizarArquivo(doc: DocumentoAssinatura, user: any) {
    const actor = await this.ator(user);
    if (
      !this.adaptador(doc).gerenciar(user) &&
      !doc.signatarios.some((s) => s.usuarioId === actor.id)
    )
      throw new ForbiddenException('Sem permissão para este documento.');
  }
  async cancelar(id: string, motivo: unknown, user: any) {
    await this.ator(user);
    const doc = await this.carregar(id);
    if (!this.adaptador(doc).gerenciar(user))
      throw new ForbiddenException(
        'Operação restrita ao responsável do módulo.',
      );
    const texto = motivoAssinatura(motivo);
    await this.prisma.$transaction(async (tx) => {
      await this.adaptador(doc).bloquear(tx, doc);
      await this.solicitarCancelamento(
        tx,
        id,
        texto,
        identidadeAssinatura(user).sam,
      );
    });
    return {
      message:
        'Assinatura bloqueada. Cancelamento externo registrado para processamento.',
    };
  }
  async detalhes(id: string, user: any) {
    const doc = await this.carregar(id);
    await this.autorizarArquivo(doc, user);
    const actor = await this.ator(user);
    return {
      ...this.resumo(doc, actor.id),
      podeGerenciar: this.adaptador(doc).gerenciar(user),
      ...(identidadeAssinatura(user).roles.includes('DESENVOLVIMENTO')
        ? { externoId: doc.externoId, codigo: doc.codigo }
        : {}),
      eventos: await this.prisma.assinaturaEvento.findMany({
        where: { documentoId: id },
        select: {
          id: true,
          tipo: true,
          descricao: true,
          createdAt: true,
          responsavelUsuario: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    };
  }
  async atualizar(id: string, user: any) {
    const doc = await this.carregar(id);
    await this.autorizarArquivo(doc, user);
    if (!STATUS_FINAIS.includes(doc.status) && doc.externoId) {
      await this.contexto(doc);
      await this.aplicar(doc, await this.client.consultar(doc.externoId));
    }
    return this.detalhes(id, user);
  }
  async reenviar(id: string, user: any) {
    const doc = await this.carregar(id);
    await this.ator(user);
    if (!this.adaptador(doc).gerenciar(user))
      throw new ForbiddenException(
        'Reenvio restrito ao responsável do módulo.',
      );
    if (
      !(await this.contexto(doc)) ||
      !doc.externoId ||
      ![
        'AGUARDANDO_ASSINATURA_DP',
        'AGUARDANDO_ASSINATURA_COLABORADOR',
      ].includes(doc.status)
    )
      throw new ConflictException('Documento não permite reenvio.');
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.assinaturaOperacao.createMany({
        data: [
          {
            documentoId: id,
            tipo: 'REENVIAR',
            chave: `${id}:REENVIAR:${Math.floor(Date.now() / 300000)}`,
          },
        ],
        skipDuplicates: true,
      });
      if (!result.count)
        throw new ConflictException(
          'Reenvio já registrado. Aguarde cinco minutos antes de outro pedido.',
        );
      await this.evento(
        tx,
        id,
        'REENVIO_SOLICITADO',
        'Reenvio do convite solicitado.',
        identidadeAssinatura(user).sam,
      );
    });
    return { message: 'Reenvio registrado para processamento.' };
  }
  private conferir(doc: DocumentoAssinatura, remote: DocSalesDocument) {
    if (remote.id !== doc.externoId || remote.code !== doc.codigo)
      throw new Error('Documento externo não corresponde ao vínculo local.');
    const progress = conferirSequencia(
      remote,
      doc.signatarios.map((s) => s.email) as [string, string],
    );
    doc.signatarios.forEach((s, i) => {
      const r = remote.signers.find((r) => r.email?.toLowerCase() === s.email);
      if (!r || (s.externoId && String(r.id) !== s.externoId))
        throw new Error('Signatário externo divergente.');
    });
    return progress;
  }
  private async aplicar(doc: DocumentoAssinatura, remote: DocSalesDocument) {
    const progress = this.conferir(doc, remote);
    // O arquivo é salvo antes de concluir o estado local. Uma falha permite nova recuperação.
    let finalHash = doc.finalHash;
    if (progress.prontoParaDownload && !finalHash) {
      await this.prisma.assinaturaDocumento.updateMany({
        where: {
          id: doc.id,
          ativo: true,
          cancelamentoEm: null,
          status: { notIn: STATUS_FINAIS },
        },
        data: { status: 'PROCESSANDO_DOCUMENTO_ASSINADO' },
      });
      const pdf = await this.client.baixarPdf(remote.approval!.pdf_url!);
      await this.arquivos.salvar(doc.id, 'assinado', pdf);
      finalHash = hashPdf(pdf);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.adaptador(doc).bloquear(tx, doc);
      await tx.$queryRaw`SELECT id FROM assinaturas."AssinaturaDocumento" WHERE id = ${doc.id}::uuid FOR UPDATE`;
      const atual = await tx.assinaturaDocumento.findUniqueOrThrow({
        where: { id: doc.id },
        include: includeAssinatura,
      });
      for (const s of atual.signatarios) {
        const r = remote.signers.find(
          (r) => r.email?.toLowerCase() === s.email,
        )!;
        // Uma consulta antiga nunca desfaz uma assinatura confirmada.
        if (s.status === 'approved') continue;
        await tx.assinaturaSignatario.update({
          where: { id: s.id },
          data: {
              externoId: String(r.id),
            status: r.status || 'waiting',
            assinadoEm: r.approved_at ? new Date(r.approved_at) : null,
          },
        });
      }
      const contextoValido =
        atual.ativo &&
        !atual.cancelamentoEm &&
        atual.signatarios.every(
          (s) =>
            s.usuario.ativo &&
            (!s.usuario.dataDemissao || s.usuario.dataDemissao > new Date()),
        ) &&
        (await this.adaptador(atual).validar(tx, atual));
      if (!contextoValido && atual.ativo)
        await this.solicitarCancelamento(
          tx,
          atual.id,
          'Documento substituído, férias alteradas ou participante inativo.',
        );
      let status = atual.status;
      const cancelado = !contextoValido;
      const terminal = STATUS_FINAIS.includes(atual.status);
      const rejeitado =
        remote.status === 'rejected' ||
        remote.signers.some((s) => s.status === 'rejected');
      if (!terminal && !cancelado) {
        status = rejeitado
          ? 'REJEITADO'
          : ['cancelled', 'canceled'].includes(remote.status)
            ? 'CANCELADO'
            : remote.status === 'expired'
              ? 'EXPIRADO'
              : progress.prontoParaDownload
                ? 'ASSINADO'
                : progress.dpAssinou && progress.colaboradorAssinou
                  ? 'PROCESSANDO_DOCUMENTO_ASSINADO'
                  : progress.dpAssinou
                    ? 'AGUARDANDO_ASSINATURA_COLABORADOR'
                    : 'AGUARDANDO_ASSINATURA_DP';
      }
      const concluido =
        status === 'ASSINADO' && !atual.concluidoEm && !cancelado;
      const data = progress.colaboradorAssinou
        ? new Date(
            remote.signers.find((s) => s.signing_order === 2)!.approved_at!,
          )
        : null;
      let finalId = atual.documentoFinalId;
      if (concluido && finalHash && data)
        finalId = await this.adaptador(atual).concluir(tx, atual, data);
      await tx.assinaturaDocumento.update({
        where: { id: atual.id },
        data: {
          ...(cancelado && !terminal ? {} : { status }),
          finalHash,
          documentoFinalId: finalId,
          ultimaSincronizacao: new Date(),
          sincronizarApos: new Date(Date.now() + 120000),
          erro: null,
          ...(concluido && data
            ? {
                concluidoEm: data,
                concluidoForaPrazo:
                  this.diaBrasilia(data) >
                  atual.prazoAssinatura.toISOString().slice(0, 10),
              }
            : {}),
        },
      });
      const chave = createHash('sha256')
        .update(
          JSON.stringify([
            doc.id,
            remote.status,
            remote.signers.map((s) => [s.id, s.status, s.approved_at]),
          ]),
        )
        .digest('hex');
      await this.evento(
        tx,
        doc.id,
        'SINCRONIZACAO',
        `Estado confirmado no provedor: ${remote.status}.`,
        undefined,
        chave,
      );
    });
  }
  private diaBrasilia(date: Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
  private async enviar(doc: DocumentoAssinatura) {
    if (!(await this.contexto(doc, true))) return;
    const prepared = await this.arquivos.ler(doc.id, 'preparado');
    if (hashPdf(prepared) !== doc.preparadoHash)
      throw new Error('Integridade do PDF preparado divergente.');
    const iniciadoEm = new Date();
    const remote = await this.client.criar(doc.criadorEmail, {
      pdf: prepared.toString('base64'),
      code: doc.codigo,
      description: doc.descricao,
      expiration_date: doc.expiraEm.toISOString().slice(0, 10),
      language: 'pt-BR',
      legislation: 'bra',
      signature_method: 'signature_upload',
      sign_initial: false,
      signing_order: true,
      signers: doc.signatarios.map((s) => ({
        role: 'part',
        name: s.nome,
        email: s.email,
        signing_order: s.ordem,
        delivery_method: { email: true, whatsapp: false },
        signature_positions: {
          [String(doc.paginaAssinaturas)]: [
            {
              x_percentage: 12,
              y_percentage: s.ordem === 1 ? 45 : 70,
              signature_size: 'medium',
            },
          ],
        },
      })),
    });
    // Persistir o ID mesmo se o contexto mudou enquanto a API criava o documento.
    const atraso = Math.max(
      0,
      Math.round((+hojeBrasilia(iniciadoEm) - +doc.prazoAssinatura) / 86400000),
    );
    await this.prisma.assinaturaDocumento.update({
      where: { id: doc.id },
      data: {
        externoId: remote.id,
        enviadoEm: iniciadoEm,
        status: 'AGUARDANDO_ASSINATURA_DP',
        enviadoForaPrazo: atraso > 0,
        diasAtrasoEnvio: atraso,
        ...(atraso && !doc.justificativaAtraso
          ? {
              justificativaAtraso:
                'Documento registrado dentro do prazo; processamento do envio ocorreu após a data limite.',
            }
          : {}),
      },
    });
    doc = await this.carregar(doc.id);
    await this.aplicar(doc, remote);
  }
  private async cancelarExterno(doc: DocumentoAssinatura) {
    if (!doc.externoId) {
      const envio = await this.prisma.assinaturaOperacao.findUnique({
        where: { chave: `${doc.id}:ENVIAR` },
      });
      if (envio && ['EXECUTANDO', 'INCERTO'].includes(envio.status))
        throw new Error(
          'Envio pendente de conciliação antes do cancelamento externo.',
        );
    } else {
      const remote = await this.client.consultar(doc.externoId);
      this.conferir(doc, remote);
      if (remote.status === 'approved') {
        await this.aplicar(doc, remote); // Preserva o arquivo histórico, sem concluir Férias canceladas.
      } else if (
        !['cancelled', 'canceled', 'rejected', 'expired'].includes(
          remote.status,
        )
      ) {
        await this.client.cancelar(doc.externoId, doc.criadorEmail);
        const after = await this.client.consultar(doc.externoId);
        this.conferir(doc, after);
        if (
          ![
            'cancelled',
            'canceled',
            'rejected',
            'expired',
            'approved',
          ].includes(after.status)
        )
          throw new Error('Cancelamento ainda sem confirmação.');
      }
    }
    await this.prisma.assinaturaDocumento.update({
      where: { id: doc.id },
      data: { status: 'CANCELADO', ativo: false, erro: null },
    });
  }
  @Cron('*/1 * * * *', {
    name: 'docsales-assinaturas',
    timeZone: 'America/Sao_Paulo',
    waitForCompletion: true,
  })
  async processar() {
    try {
      const interrompidas = await this.prisma.assinaturaOperacao.findMany({
        where: {
          status: 'EXECUTANDO',
          iniciadaEm: { lt: new Date(Date.now() - 10 * 60000) },
        },
      });
      for (const op of interrompidas)
        await this.prisma.$transaction(async (tx) => {
          const claimed = await tx.assinaturaOperacao.updateMany({
            where: { id: op.id, status: 'EXECUTANDO' },
            data: {
              status: op.tipo === 'CANCELAR' ? 'PENDENTE' : 'INCERTO',
              erro: 'Execução interrompida. Conferir o provedor.',
            },
          });
          if (claimed.count && op.tipo === 'ENVIAR')
            await tx.assinaturaDocumento.update({
              where: { id: op.documentoId },
              data: {
                status: 'INCERTO',
                erro: 'Envio sem confirmação. Conciliação necessária por DESENVOLVIMENTO.',
              },
            });
        });
      const fila = await this.prisma.assinaturaOperacao.findMany({
        where: { status: 'PENDENTE', tentarApos: { lte: new Date() } },
        orderBy: { createdAt: 'asc' },
        take: 20,
      });
      for (const op of fila) {
        const claim = await this.prisma.assinaturaOperacao.updateMany({
          where: { id: op.id, status: 'PENDENTE' },
          data: {
            status: 'EXECUTANDO',
            iniciadaEm: new Date(),
            tentativas: { increment: 1 },
          },
        });
        if (!claim.count) continue;
        try {
          const doc = await this.carregar(op.documentoId);
          if (op.tipo === 'ENVIAR') await this.enviar(doc);
          else if (op.tipo === 'CANCELAR') await this.cancelarExterno(doc);
          else if (
            op.tipo === 'REENVIAR' &&
            doc.externoId &&
            (await this.contexto(doc)) &&
            !STATUS_FINAIS.includes(doc.status)
          )
            await this.client.reenviar(doc.externoId, doc.criadorEmail);
          await this.prisma.assinaturaOperacao.update({
            where: { id: op.id },
            data: { status: 'CONCLUIDO', erro: null },
          });
        } catch (error) {
          if (error instanceof AguardarCancelamento) {
            await this.prisma.assinaturaOperacao.update({
              where: { id: op.id },
              data: {
                status: 'PENDENTE',
                tentarApos: new Date(Date.now() + 60000),
                erro: 'Aguardando confirmação de cancelamento do documento anterior.',
              },
            });
            continue;
          }
          const doc = await this.carregar(op.documentoId);
          const incerto =
            op.tipo === 'ENVIAR' &&
            (!(error instanceof DocSalesError) ||
              error.incerto ||
              !!doc.externoId);
          const http = error instanceof DocSalesError && error.status
            ? ` A DocSales retornou HTTP ${error.status}.`
            : '';
          const mensagem =
            op.tipo === 'ENVIAR'
              ? incerto
                ? `Envio sem confirmação integral.${http} Conferir no provedor antes de repetir; não haverá reenvio automático.`
                : `Envio recusado.${http} Confira a configuração e substitua o documento para uma nova tentativa.`
              : op.tipo === 'CANCELAR'
                ? 'Cancelamento pendente de confirmação no provedor.'
                : 'Reenvio sem confirmação. Conferir o provedor antes de novo pedido.';
          await this.prisma.assinaturaOperacao.update({
            where: { id: op.id },
            data: {
              status:
                op.tipo === 'ENVIAR'
                  ? incerto
                    ? 'INCERTO'
                    : 'ERRO'
                  : op.tipo === 'CANCELAR'
                    ? 'PENDENTE'
                    : 'INCERTO',
              erro: mensagem,
              tentarApos: new Date(Date.now() + 300000),
            },
          });
          await this.prisma.assinaturaDocumento.update({
            where: { id: doc.id },
            data: {
              ...(op.tipo === 'ENVIAR'
                ? { status: incerto ? 'INCERTO' : 'ERRO' }
                : {}),
              erro: mensagem,
            },
          });
          this.logger.error(
            `Operação ${op.tipo} pendente no documento ${doc.id}.${http}`,
          );
        }
      }
      const docs = await this.prisma.assinaturaDocumento.findMany({
        where: {
          externoId: { not: null },
          status: { notIn: [...STATUS_FINAIS, 'CANCELAMENTO_PENDENTE'] },
          sincronizarApos: { lte: new Date() },
        },
        include: includeAssinatura,
        take: 50,
        orderBy: { sincronizarApos: 'asc' },
      });
      for (const doc of docs) {
        try {
          await this.contexto(doc);
          await this.aplicar(doc, await this.client.consultar(doc.externoId!));
        } catch {
          await this.prisma.assinaturaDocumento.update({
            where: { id: doc.id },
            data: {
              erro: 'Não foi possível confirmar o estado ou recuperar o PDF. Nova consulta será realizada.',
              sincronizarApos: new Date(Date.now() + 300000),
            },
          });
        }
      }
    } catch {
      this.logger.error(
        'Rotina DocSales indisponível. Conferir conexão, configuração e migrations.',
      );
    }
  }
  async conciliar(id: string, externoId: number, user: any) {
    exigirDesenvolvimento(user);
    await this.ator(user);
    const doc = await this.carregar(id);
    if (!['INCERTO', 'ERRO'].includes(doc.status))
      throw new ConflictException('Documento não necessita de conciliação.');
    const remote = await this.client.consultar(externoId);
    this.conferir({ ...doc, externoId }, remote);
    await this.prisma.$transaction(async (tx) => {
      await tx.assinaturaDocumento.update({
        where: { id },
        data: { externoId, enviadoEm: doc.enviadoEm || new Date(), erro: null },
      });
      await tx.assinaturaOperacao.updateMany({
        where: { documentoId: id, tipo: 'ENVIAR' },
        data: { status: 'CONCLUIDO', erro: null },
      });
      await this.evento(
        tx,
        id,
        'CONCILIACAO',
        'Vínculo externo conferido por DESENVOLVIMENTO.',
        identidadeAssinatura(user).sam,
      );
    });
    await this.aplicar(await this.carregar(id), remote);
    return { message: 'Documento conciliado sem novo envio.' };
  }
  async webhook(segredo: string, body: any) {
    const config = await this.prisma.assinaturaConfiguracao.findUnique({
      where: { chave: 'DOCSALES' },
    });
    const expected = Buffer.from(config?.webhookSegredo || '');
    const received = Buffer.from(segredo || '');
    if (
      !expected.length ||
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    )
      throw new ForbiddenException();
    const id = body?.data?.document?.id;
    if (Number.isSafeInteger(id) && id > 0)
      await this.prisma.assinaturaDocumento.updateMany({
        where: { externoId: id, status: { notIn: STATUS_FINAIS } },
        data: { sincronizarApos: new Date() },
      });
    return { received: true }; // O payload é apenas um aviso; a API autenticada confirma o estado.
  }
}
