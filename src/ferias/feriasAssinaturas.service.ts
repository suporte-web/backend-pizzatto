import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { exigirDocumentoNaoAssinado, exigirParcelaParaDocumento } from './feriasAssinaturas-regras';
import { DocSalesClient } from '../docsales/docsales.client';
import {
  DocSalesService,
  DocumentoAssinatura,
  includeAssinatura,
} from '../docsales/docsales.service';
import {
  AssinaturasArquivosService,
  hashPdf,
} from '../docsales/assinaturas-arquivos.service';
import {
  exigirDesenvolvimento,
  hojeBrasilia,
  identidadeAssinatura,
  motivoAssinatura,
  podeGerenciarAssinaturas,
  prazoAssinatura,
  validarEmailAssinatura,
} from '../docsales/assinaturas-regras';

const contextoParcela = (p: {
  dataInicio: Date;
  dataFim: Date;
  quantidadeDias: number;
}) => ({
  inicio: p.dataInicio.toISOString(),
  fim: p.dataFim.toISOString(),
  dias: p.quantidadeDias,
});
export const mesmoContextoParcela = (
  p: { dataInicio: Date; dataFim: Date; quantidadeDias: number },
  context: any,
) => {
  const value = contextoParcela(p);
  return (
    value.inicio === context?.inicio &&
    value.fim === context?.fim &&
    value.dias === context?.dias
  );
};
@Injectable()
export class FeriasAssinaturasService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docsales: DocSalesService,
    private readonly client: DocSalesClient,
    private readonly arquivos: AssinaturasArquivosService,
  ) {}
  onModuleInit() {
    this.docsales.registrar('FERIAS', {
      bloquear: async (tx, doc) => {
        await tx.$queryRaw`SELECT id FROM public."ParcelaFerias" WHERE id = ${doc.referenciaId}::uuid FOR UPDATE`;
      },
      validar: (tx, doc) => this.contextoValido(tx, doc),
      concluir: (tx, doc, data) => this.concluir(tx, doc, data),
      gerenciar: podeGerenciarAssinaturas,
      prontoEnvio: async (tx, doc) =>
        !(await tx.assinaturaDocumento.count({
          where: {
            modulo: 'FERIAS',
            referenciaId: doc.referenciaId,
            id: { not: doc.id },
            status: { in: ['CANCELAMENTO_PENDENTE', 'INCERTO'] },
          },
        })),
    });
  }
  private exigirDP(user: any) {
    if (!podeGerenciarAssinaturas(user))
      throw new ForbiddenException(
        'Operação exclusiva do DP ou DESENVOLVIMENTO.',
      );
  }
  async configuracao(user: any) {
    this.exigirDP(user);
    await this.docsales.ator(user);
    const config = await this.prisma.assinaturaConfiguracao.findUnique({
      where: { chave: 'DOCSALES' },
      include: {
        signatarioDP: {
          select: { id: true, nome: true, email: true, ativo: true },
        },
      },
    });
    return config
      ? {
          criadorEmail: config.criadorEmail,
          signatarioDP: config.signatarioDP,
          ...(identidadeAssinatura(user).roles.includes('DESENVOLVIMENTO')
            ? {
                webhookPath: `/integracoes/docsales/webhook/${config.webhookSegredo}`,
              }
            : {}),
        }
      : null;
  }
  async usuarios(pesquisa: string, user: any) {
    exigirDesenvolvimento(user);
    await this.docsales.ator(user);
    const termo = String(pesquisa || '')
      .trim()
      .slice(0, 100);
    return this.prisma.usuarioChat.findMany({
      where: {
        ativo: true,
        email: { not: null },
        AND: [
          {
            OR: [{ dataDemissao: null }, { dataDemissao: { gt: new Date() } }],
          },
          ...(termo
            ? [
                {
                  OR: ['nome', 'email', 'usuario'].map((field) => ({
                    [field]: { contains: termo, mode: 'insensitive' },
                  })),
                },
              ]
            : []),
        ],
      },
      select: { id: true, nome: true, email: true, usuario: true },
      orderBy: { nome: 'asc' },
      take: 30,
    });
  }
  async criadores(user: any) {
    exigirDesenvolvimento(user);
    await this.docsales.ator(user);
    return (await this.client.usuarios())
      .filter((u) => u.active !== false)
      .map((u) => ({ nome: u.name, email: u.email }));
  }
  async salvarConfiguracao(
    body: { signatarioDPId: string; criadorEmail: string },
    user: any,
  ) {
    const actor = exigirDesenvolvimento(user);
    await this.docsales.ator(user);
    const dp = await this.participante(body.signatarioDPId);
    const creator = validarEmailAssinatura(body.criadorEmail);
    const users = await this.client.usuarios();
    if (
      users.filter(
        (u) => u.email?.toLowerCase() === creator && u.active !== false,
      ).length !== 1
    )
      throw new BadRequestException(
        'Selecione um criador ativo da conta DocSales.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.assinaturaConfiguracao.upsert({
        where: { chave: 'DOCSALES' },
        create: {
          chave: 'DOCSALES',
          criadorEmail: creator,
          signatarioDPId: dp.id,
          webhookSegredo: randomBytes(32).toString('hex'),
          atualizadoPor: actor.sam,
        },
        update: {
          criadorEmail: creator,
          signatarioDPId: dp.id,
          atualizadoPor: actor.sam,
        },
      });
      await tx.audit_logs.create({
        data: {
          acao: `Configurou assinatura DocSales de Férias. Signatário DP: ${dp.usuario}. Responsável: ${actor.sam}.`,
          entidade: 'FERIAS - ASSINATURAS',
          ipAddress: 'SISTEMA',
        },
      });
    });
    return this.configuracao(user);
  }
  private async participante(id: string) {
    const user = await this.prisma.usuarioChat.findUnique({ where: { id } });
    if (
      !user ||
      !user.ativo ||
      !user.adObjectGuid ||
      (user.dataDemissao && user.dataDemissao <= new Date())
    )
      throw new BadRequestException(
        'Selecione um participante com vínculo ativo na Intranet/AD.',
      );
    validarEmailAssinatura(user.email);
    return user;
  }
  async disponibilizar(
    body: {
      parcelaId: string;
      signatarioDPId?: string;
      justificativaAtraso?: string;
      substituir?: boolean;
      motivoSubstituicao?: string;
    },
    arquivo: Express.Multer.File,
    user: any,
    ip: string,
  ) {
    this.exigirDP(user);
    const actor = await this.docsales.ator(user);
    if (
      !arquivo ||
      arquivo.mimetype !== 'application/pdf' ||
      !arquivo.originalname.toLowerCase().endsWith('.pdf')
    )
      throw new BadRequestException('Selecione um PDF válido.');
    const config = await this.prisma.assinaturaConfiguracao.findUnique({
      where: { chave: 'DOCSALES' },
    });
    if (!config)
      throw new ConflictException(
        'DESENVOLVIMENTO precisa configurar o criador DocSales e o signatário do DP antes do primeiro envio.',
      );
    const dev = identidadeAssinatura(user).roles.includes('DESENVOLVIMENTO');
    if (
      body.signatarioDPId &&
      body.signatarioDPId !== config.signatarioDPId &&
      !dev
    )
      throw new ForbiddenException(
        'Somente DESENVOLVIMENTO pode selecionar outro signatário do DP.',
      );
    const dp = await this.participante(
      body.signatarioDPId || config.signatarioDPId,
    );
    const p = await this.parcela(this.prisma, body.parcelaId);
    exigirParcelaParaDocumento(p);
    const titular = await this.participante(
      p.SolicitacaoFerias.PeriodoAquisitivoFerias.usuarioId,
    );
    if (
      dp.id === titular.id ||
      validarEmailAssinatura(dp.email) === validarEmailAssinatura(titular.email)
    )
      throw new BadRequestException(
        'DP e colaborador precisam ser participantes distintos, com e-mails diferentes.',
      );
    const prazo = prazoAssinatura(p.dataInicio);
    const justificativa = prazo.foraPrazo
      ? motivoAssinatura(body.justificativaAtraso)
      : null;
    const motivo = body.substituir
      ? motivoAssinatura(body.motivoSubstituicao)
      : null;
    const id = randomUUID();
    const originalId = randomUUID();
    const prepared = await this.arquivos.preparar(arquivo.buffer, [
      dp.nome,
      titular.nome,
    ]);
    try {
      await this.arquivos.salvar(id, 'original', arquivo.buffer);
      await this.arquivos.salvar(id, 'preparado', prepared.bytes);
      const expiraEm = hojeBrasilia();
      expiraEm.setUTCDate(expiraEm.getUTCDate() + 90);
      // Validade técnica do provedor, separada do prazo operacional e das exceções.
      if (expiraEm < p.dataInicio) {
        expiraEm.setTime(+p.dataInicio);
        expiraEm.setUTCDate(expiraEm.getUTCDate() + 30);
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM public."ParcelaFerias" WHERE id = ${p.id}::uuid FOR UPDATE`;
        const atual = await this.parcela(tx, p.id);
        exigirParcelaParaDocumento(atual);
        if (
          JSON.stringify(contextoParcela(atual)) !==
          JSON.stringify(contextoParcela(p))
        )
          throw new ConflictException(
            'As datas foram alteradas. Reabra o envio.',
          );
        const ativos = await tx.assinaturaDocumento.findMany({
          where: { modulo: 'FERIAS', referenciaId: p.id, ativo: true },
          include: { signatarios: true },
        });
        exigirDocumentoNaoAssinado(ativos);
        const envioIncerto = await tx.assinaturaDocumento.count({
          where: {
            modulo: 'FERIAS',
            referenciaId: p.id,
            externoId: null,
            operacoes: {
              some: {
                tipo: 'ENVIAR',
                status: { in: ['INCERTO', 'EXECUTANDO'] },
              },
            },
          },
        });
        const legado = await tx.documentoFerias.count({
          where: { parcelaId: p.id, tipoDocumento: 'AVISO_FERIAS' },
        });
        if ((ativos.length || legado) && !body.substituir)
          throw new ConflictException(
            'Já existe um documento. Use a substituição com justificativa.',
          );
        if (
          envioIncerto ||
          ativos.some((d) => ['ENVIANDO', 'INCERTO'].includes(d.status))
        )
          throw new ConflictException(
            'Concilie o envio em andamento ou incerto antes de substituir o documento.',
          );
        for (const old of ativos)
          await this.docsales.solicitarCancelamento(
            tx,
            old.id,
            `Documento substituído: ${motivo}`,
            actor.usuario,
          );
        await tx.documentoFerias.create({
          data: {
            id: originalId,
            parcelaId: p.id,
            tipoDocumento: 'AVISO_FERIAS',
            nomeArquivo: arquivo.originalname.slice(0, 180),
            arquivoUrl: `/ferias/documentos/${originalId}/arquivo`,
            mimeType: 'application/pdf',
            tamanho: arquivo.buffer.length,
            disponibilizadoEm: new Date(),
            uploadedPorUsuario: actor.usuario,
            uploadedPorNome: actor.nome,
          },
        });
        await tx.assinaturaDocumento.create({
          data: {
            id,
            modulo: 'FERIAS',
            referenciaId: p.id,
            documentoFeriasId: originalId,
            codigo: `FERIAS-${id}`,
            descricao: `Aviso de férias — ${titular.nome} — ${p.dataInicio.toISOString().slice(0, 10)}`,
            criadorEmail: config.criadorEmail,
            originalNome: arquivo.originalname.slice(0, 180),
            originalHash: hashPdf(arquivo.buffer),
            preparadoHash: hashPdf(prepared.bytes),
            paginaAssinaturas: prepared.pagina,
            contexto: contextoParcela(p),
            prazoAssinatura: prazo.prazo,
            enviadoForaPrazo: prazo.foraPrazo,
            diasAtrasoEnvio: prazo.diasAtraso,
            justificativaAtraso: justificativa,
            criadoPorUsuario: actor.usuario,
            criadoPorNome: actor.nome,
            expiraEm,
            signatarios: {
              create: [dp, titular].map((s, i) => ({
                usuarioId: s.id,
                adObjectGuid: s.adObjectGuid,
                nome: s.nome,
                email: validarEmailAssinatura(s.email),
                papel: i === 0 ? 'DP' : 'COLABORADOR',
                ordem: i + 1,
              })),
            },
            operacoes: { create: { chave: `${id}:ENVIAR`, tipo: 'ENVIAR' } },
          },
        });
        await tx.parcelaFerias.update({
          where: { id: p.id },
          data: { status: 'DOCUMENTO_DISPONIVEL' },
        });
        await this.docsales.evento(
          tx,
          id,
          'CRIACAO',
          prazo.foraPrazo
            ? `Envio excepcional registrado ${prazo.diasAtraso} dia(s) após o prazo. Justificativa: ${justificativa}`
            : 'Documento registrado para assinatura sequencial.',
          actor.usuario,
        );
        if (prepared.normalizado) await this.docsales.evento(tx, id, 'NORMALIZACAO_PDF', 'Cópia para assinatura normalizada para compatibilidade. O PDF original foi preservado sem alterações.', actor.usuario);
        await tx.historicoSolicitacaoFerias.create({
          data: {
            solicitacaoId: p.solicitacaoId,
            tipoEvento: 'DOCUMENTO_DISPONIBILIZADO',
            descricao: body.substituir
              ? `Documento substituído para assinatura eletrônica. ${motivo}`
              : 'Documento registrado para assinatura eletrônica do DP e colaborador.',
            responsavelUsuario: actor.usuario,
            responsavelNome: actor.nome,
            responsavelEmail: actor.email,
            ipAddress: ip,
            dadosNovos: {
              assinaturaId: id,
              enviadoForaPrazo: prazo.foraPrazo,
              diasAtraso: prazo.diasAtraso,
              justificativa,
            },
          },
        });
      });
    } catch (error) {
      // Só descarta arquivos quando o banco confirma que o registro não existe.
      // Em falha de confirmação do commit, preserva os arquivos para conciliação.
      try {
        if (
          !(await this.prisma.assinaturaDocumento.findUnique({
            where: { id },
            select: { id: true },
          }))
        )
          await this.arquivos.descartarNaoRegistrado(id);
      } catch {
        /* Preservar em caso de dúvida. */
      }
      throw error;
    }
    return {
      message:
        'Documento registrado. O envio pela DocSales será processado automaticamente.',
      assinaturaId: id,
    };
  }
  private parcela(tx: Prisma.TransactionClient | PrismaService, id: string) {
    return tx.parcelaFerias.findUniqueOrThrow({
      where: { id },
      include: {
        SolicitacaoFerias: { include: { PeriodoAquisitivoFerias: true } },
      },
    });
  }
  private async contextoValido(
    tx: Prisma.TransactionClient,
    doc: DocumentoAssinatura,
  ) {
    const p = await tx.parcelaFerias.findUnique({
      where: { id: doc.referenciaId },
      include: { SolicitacaoFerias: true },
    });
    return (
      !!p &&
      !['CANCELADO', 'REPROVADO', 'CONCLUIDO'].includes(
        p.SolicitacaoFerias.status,
      ) &&
      [
        'DOCUMENTO_DISPONIVEL',
        'DOCUMENTO_ASSINADO',
        'EM_FERIAS',
        'FERIAS_RETIRADAS',
      ].includes(p.status) &&
      mesmoContextoParcela(p, doc.contexto)
    );
  }
  private async concluir(
    tx: Prisma.TransactionClient,
    doc: DocumentoAssinatura,
    assinadoEm: Date,
  ) {
    if (doc.documentoFinalId) return doc.documentoFinalId;
    const p = await this.parcela(tx, doc.referenciaId);
    if (p.status !== 'DOCUMENTO_DISPONIVEL')
      throw new ConflictException('Parcela não permite concluir a assinatura.');
    const bytes = await this.arquivos.ler(doc.id, 'assinado');
    const id = randomUUID();
    await tx.documentoFerias.create({
      data: {
        id,
        parcelaId: p.id,
        tipoDocumento: 'AVISO_FERIAS_ASSINADO',
        nomeArquivo: 'aviso-ferias-assinado.pdf',
        arquivoUrl: `/ferias/documentos/${id}/arquivo`,
        mimeType: 'application/pdf',
        tamanho: bytes.length,
        assinadoEm,
        geradoAutomaticamente: true,
      },
    });
    await tx.parcelaFerias.update({
      where: { id: p.id },
      data: { status: 'DOCUMENTO_ASSINADO' },
    });
    await tx.historicoSolicitacaoFerias.create({
      data: {
        solicitacaoId: p.solicitacaoId,
        tipoEvento: 'DOCUMENTO_ASSINADO',
        descricao:
          'Assinaturas do DP e colaborador confirmadas pela DocSales. PDF definitivo armazenado.',
        statusAnterior: p.status,
        statusNovo: 'DOCUMENTO_ASSINADO',
        dadosNovos: { assinaturaId: doc.id, externoId: doc.externoId },
      },
    });
    return id;
  }
  async consultarParcela(id: string, user: any) {
    const actor = await this.docsales.ator(user);
    const p = await this.parcela(this.prisma, id);
    const docs = await this.prisma.assinaturaDocumento.findMany({
      where: { modulo: 'FERIAS', referenciaId: id },
      include: includeAssinatura,
      orderBy: { createdAt: 'desc' },
    });
    const permitido =
      podeGerenciarAssinaturas(user) ||
      p.SolicitacaoFerias.PeriodoAquisitivoFerias.usuarioId === actor.id ||
      docs.some((d) => d.signatarios.some((s) => s.usuarioId === actor.id)) ||
      [
        p.SolicitacaoFerias.gestorUsuario,
        p.SolicitacaoFerias.gerenteUsuario,
      ].some((s) => s?.toLowerCase() === actor.usuario.toLowerCase());
    if (!permitido)
      throw new ForbiddenException('Sem acesso aos documentos desta parcela.');
    return {
      documentos: docs.map((d) => this.docsales.resumo(d, actor.id)),
      podeGerenciar: podeGerenciarAssinaturas(user),
      podeBaixar:
        podeGerenciarAssinaturas(user) ||
        p.SolicitacaoFerias.PeriodoAquisitivoFerias.usuarioId === actor.id ||
        docs.some((d) => d.signatarios.some((s) => s.usuarioId === actor.id)),
      legados: await this.prisma.documentoFerias.findMany({
        where: {
          parcelaId: id,
          assinaturaOriginal: null,
          assinaturaFinal: null,
        },
        select: { id: true, nomeArquivo: true, tipoDocumento: true },
      }),
    };
  }
  async arquivo(id: string, user: any) {
    const doc = await this.prisma.documentoFerias.findUnique({
      where: { id },
      include: {
        assinaturaOriginal: { include: includeAssinatura },
        assinaturaFinal: { include: includeAssinatura },
        ParcelaFerias: {
          include: {
            SolicitacaoFerias: { include: { PeriodoAquisitivoFerias: true } },
          },
        },
      },
    });
    if (!doc) throw new NotFoundException('Documento não encontrado.');
    const assinatura = doc.assinaturaOriginal || doc.assinaturaFinal;
    if (assinatura) {
      await this.docsales.autorizarArquivo(assinatura, user);
      const bytes = await this.arquivos.ler(
        assinatura.id,
        doc.assinaturaFinal ? 'assinado' : 'original',
      );
      if (
        hashPdf(bytes) !==
        (doc.assinaturaFinal ? assinatura.finalHash : assinatura.originalHash)
      )
        throw new ConflictException(
          'Falha na verificação de integridade do arquivo.',
        );
      return { bytes, nome: doc.nomeArquivo };
    }
    const actor = await this.docsales.ator(user);
    if (
      !podeGerenciarAssinaturas(user) &&
      doc.ParcelaFerias.SolicitacaoFerias.PeriodoAquisitivoFerias.usuarioId !==
        actor.id
    )
      throw new ForbiddenException('Sem acesso a este documento.');
    const filename = basename(doc.arquivoUrl);
    if (
      !/^\/downloads\/ferias\/documentos\/[0-9a-f-]+\.pdf$/i.test(
        doc.arquivoUrl,
      ) ||
      filename !== doc.arquivoUrl.split('/').pop()
    )
      throw new NotFoundException('Arquivo legado indisponível.');
    return {
      bytes: await readFile(
        join(process.cwd(), 'downloads', 'ferias', 'documentos', filename),
      ),
      nome: doc.nomeArquivo,
    };
  }
}
