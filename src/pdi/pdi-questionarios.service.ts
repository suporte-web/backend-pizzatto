import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { APL_CONFIG, APL_METODO, validarModeloApl } from './pdi-apl';
import {
  escolha,
  exigirTd,
  texto,
  tiposPergunta,
  tiposQuestionario,
} from './pdi-regras';

@Injectable()
export class PdiQuestionariosService {
  constructor(private readonly prisma: PrismaService) {}

  private definicao(body: any, publicar = false) {
    const tipo = escolha(body?.tipo, tiposQuestionario, 'Tipo do questionário');
    const titulo = texto(body?.titulo, 'Título', true, 250);
    const descricao = texto(body?.descricao, 'Descrição', false) || null;
    const pontuacaoApl =
      tipo === 'APL' &&
      (body?.pontuacaoApl === true ||
        body?.configuracao?.pontuacao?.metodo === APL_METODO);
    if (
      !Array.isArray(body?.perguntas) ||
      !body.perguntas.length ||
      body.perguntas.length > 100
    )
      throw new BadRequestException('Cadastre entre 1 e 100 perguntas.');
    const perguntas = body.perguntas.map((p: any, index: number) => {
      const tipoPergunta = escolha(p?.tipo, tiposPergunta, 'Tipo da pergunta');
      const enunciado = texto(p?.enunciado, 'Enunciado', true, 2000);
      if (p.obrigatoria !== undefined && typeof p.obrigatoria !== 'boolean')
        throw new BadRequestException('Obrigatoriedade inválida.');
      const configuracao: {
        min?: number;
        max?: number;
        numero?: number;
        eixo?: string;
      } = {};
      if (pontuacaoApl) {
        configuracao.numero = p.configuracao?.numero;
        configuracao.eixo = p.configuracao?.eixo;
      }
      for (const campo of ['min', 'max'] as const) {
        const value = p.configuracao?.[campo];
        if (value !== undefined && value !== null && value !== '') {
          if (typeof value !== 'number' || !Number.isFinite(value))
            throw new BadRequestException('Limites numéricos inválidos.');
          configuracao[campo] = value;
        }
      }
      if (
        configuracao.min !== undefined &&
        configuracao.max !== undefined &&
        configuracao.min > configuracao.max
      )
        throw new BadRequestException(
          'Mínimo deve ser menor ou igual ao máximo.',
        );
      if (
        tipoPergunta === 'ESCALA' &&
        (!Number.isInteger(configuracao.min) ||
          !Number.isInteger(configuracao.max))
      )
        throw new BadRequestException('Defina os limites inteiros da escala.');
      let alternativas: {
        ordem: number;
        rotulo: string;
        valor?: { codigo: string; pontos: number };
      }[] = [];
      if (['SELECAO_UNICA', 'SELECAO_MULTIPLA'].includes(tipoPergunta)) {
        if (
          !Array.isArray(p.alternativas) ||
          p.alternativas.length < 2 ||
          p.alternativas.length > 100
        )
          throw new BadRequestException(
            'Perguntas de seleção exigem entre 2 e 100 alternativas.',
          );
        alternativas = p.alternativas.map((a: any, ordem: number) => ({
          ordem: ordem + 1,
          rotulo: texto(
            typeof a === 'string' ? a : a?.rotulo,
            'Alternativa',
            true,
            300,
          ),
          ...(pontuacaoApl
            ? { valor: { codigo: a?.valor?.codigo, pontos: a?.valor?.pontos } }
            : {}),
        }));
        if (
          new Set(alternativas.map((a) => a.rotulo.toLowerCase())).size !==
          alternativas.length
        )
          throw new BadRequestException(
            'Não repita alternativas na mesma pergunta.',
          );
      }
      return {
        ordem: index + 1,
        enunciado,
        tipo: tipoPergunta,
        obrigatoria: p.obrigatoria !== false,
        configuracao,
        alternativas,
      };
    });
    if (pontuacaoApl) validarModeloApl(perguntas, publicar);
    return { tipo, titulo, descricao, perguntas, pontuacaoApl };
  }

  listar(user: any) {
    exigirTd(user);
    return this.prisma.pdiQuestionario.findMany({
      include: {
        perguntas: {
          include: { alternativas: { orderBy: { ordem: 'asc' } } },
          orderBy: { ordem: 'asc' },
        },
      },
      orderBy: [{ tipo: 'asc' }, { versao: 'desc' }],
    });
  }

  configuracaoApl(user: any) {
    exigirTd(user);
    return APL_CONFIG;
  }

  async salvar(id: string | undefined, body: any, user: any) {
    const actor = exigirTd(user);
    const data = this.definicao(body);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`pdi-questionario:${data.tipo}`}))::text AS lock`;
      let configuracaoAnterior: any = {};
      if (id) {
        await tx.$queryRaw`SELECT id FROM pdi."PdiQuestionario" WHERE id=${id}::uuid FOR UPDATE`;
        const anterior = await tx.pdiQuestionario.findUnique({ where: { id } });
        if (!anterior)
          throw new NotFoundException('Questionário não encontrado.');
        if (anterior.publicadoEm)
          throw new ConflictException(
            'Versão publicada é preservada. Crie uma nova versão.',
          );
        if (anterior.tipo !== data.tipo)
          throw new BadRequestException(
            'O tipo do questionário não pode ser substituído.',
          );
        configuracaoAnterior = anterior.configuracao || {};
        await tx.pdiAlternativa.deleteMany({
          where: { pergunta: { questionarioId: id } },
        });
        await tx.pdiPergunta.deleteMany({ where: { questionarioId: id } });
      }
      const last = id
        ? null
        : await tx.pdiQuestionario.aggregate({
            where: { tipo: data.tipo },
            _max: { versao: true },
          });
      const perguntas = {
        create: data.perguntas.map(({ alternativas, ...p }) => ({
          ...p,
          alternativas: { create: alternativas },
        })),
      };
      const campos = {
        titulo: data.titulo,
        descricao: data.descricao,
        perguntas,
        configuracao: {
          ...configuracaoAnterior,
          pontuacao: data.pontuacaoApl ? { ...APL_CONFIG } : null,
        },
      };
      return id
        ? tx.pdiQuestionario.update({ where: { id }, data: campos })
        : tx.pdiQuestionario.create({
            data: {
              ...campos,
              tipo: data.tipo,
              versao: (last?._max.versao || 0) + 1,
              criadoPorUsuario: actor.sam,
            },
          });
    });
  }

  async publicar(id: string, user: any) {
    exigirTd(user);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pdi."PdiQuestionario" WHERE id=${id}::uuid FOR UPDATE`;
      const questionario = await tx.pdiQuestionario.findUnique({
        where: { id },
        include: { perguntas: { include: { alternativas: true } } },
      });
      if (!questionario)
        throw new NotFoundException('Questionário não encontrado.');
      if (questionario.publicadoEm)
        throw new ConflictException('Esta versão já foi publicada.');
      this.definicao(questionario, true);
      return tx.pdiQuestionario.update({
        where: { id },
        data: { publicadoEm: new Date() },
      });
    });
  }
}
