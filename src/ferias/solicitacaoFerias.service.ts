import { PrismaService } from '@/prisma/prisma.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { FeriasRegrasService } from './feriasRegras.service';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { Prisma } from '../../generated/prisma/client';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  statusPeriodoSemProgramacao,
  validarInicioAposAquisicao,
} from './programacaoFerias.utils';

@Injectable()
export class SolicitacaoFeriasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly regras: FeriasRegrasService,
    private readonly httpService: HttpService,
  ) {}

  private async validarGestorSuperior(
    colaboradorSam: string,
    authorization: string,
  ) {
    try {
      const url = `${process.env.AUTH_API_URL}/auth/validar-aprovador-ferias`;

      const response = await firstValueFrom(
        this.httpService.post(
          url,
          {
            colaboradorSam,
          },
          {
            headers: {
              Authorization: authorization,
            },
          },
        ),
      );

      return response.data;
    } catch (error: any) {
      /*
       * O serviço de autenticação respondeu,
       * mas negou a requisição.
       */
      if (error?.response) {
        throw new ForbiddenException(
          error.response?.data?.message ||
            'Não foi possível validar a hierarquia de aprovação.',
        );
      }

      /*
       * Falha de comunicação entre os backends.
       */
      throw new BadRequestException(
        'Não foi possível consultar o serviço de autenticação para validar a hierarquia do gestor.',
      );
    }
  }

  private converterData(valor: string) {
    if (!valor) {
      throw new BadRequestException('Data inválida.');
    }

    const data = new Date(`${valor}T00:00:00.000Z`);

    if (Number.isNaN(data.getTime())) {
      throw new BadRequestException('Data inválida.');
    }

    return data;
  }

  async create(body: any, ip: string, user: any) {
    return this.criarSolicitacao(body, ip, user, false);
  }

  private autorizarCadastroDP(user: any) {
    if (
      !user?.sam ||
      !Array.isArray(user?.roles) ||
      !user.roles.includes('DEPARTAMENTO_PESSOAL')
    ) {
      throw new ForbiddenException(
        'Cadastro manual de férias restrito ao Departamento Pessoal.',
      );
    }
  }

  async periodosCadastroDP(body: any, user: any) {
    this.autorizarCadastroDP(user);
    return this.periodosParaCadastro(body, user, false);
  }

  async periodosCadastroEquipe(body: any, user: any) {
    if (!String(user?.sam ?? '').trim())
      throw new ForbiddenException(
        'Não foi possível identificar o gestor autenticado.',
      );
    return this.periodosParaCadastro(body, user, true);
  }

  private async periodosParaCadastro(
    body: any,
    user: any,
    somenteEquipe: boolean,
  ) {
    const pesquisa = String(body?.pesquisa ?? '').trim();
    if (pesquisa.length < 2) return [];
    return this.prisma.periodoAquisitivoFerias.findMany({
      where: {
        status: somenteEquipe
          ? { in: ['DISPONIVEL', 'EM_AQUISICAO'] }
          : 'DISPONIVEL',
        quantidadeDiasDireito: 30,
        diasUtilizados: 0,
        diasVendidos: 0,
        UsuarioChat: {
          is: {
            ativo: true,
            ...(somenteEquipe
              ? {
                  gestorUsuario: {
                    equals: String(user.sam).trim(),
                    mode: 'insensitive' as const,
                  },
                  usuario: {
                    not: String(user.sam).trim(),
                    mode: 'insensitive' as const,
                  },
                }
              : {}),
            OR: [
              { nome: { contains: pesquisa, mode: 'insensitive' } },
              { usuario: { contains: pesquisa, mode: 'insensitive' } },
            ],
            afastamentosFerias: { none: { dataRetorno: null } },
            PeriodoAquisitivoFerias: { none: { status: 'AFASTADO' } },
          },
        },
      },
      select: {
        id: true,
        anoVigencia: true,
        dataInicioAquisitivo: true,
        dataFimAquisitivo: true,
        dataLimiteConcessivo: true,
        quantidadeDiasDireito: true,
        diasUtilizados: true,
        diasVendidos: true,
        status: true,
        UsuarioChat: {
          select: {
            nome: true,
            usuario: true,
            cargo: true,
            empresa: true,
            gestorNome: true,
          },
        },
      },
      orderBy: [
        { UsuarioChat: { nome: 'asc' } },
        { anoVigencia: 'asc' },
        { id: 'asc' },
      ],
      take: 30,
    });
  }

  async createManualDP(body: any, ip: string, user: any) {
    this.autorizarCadastroDP(user);
    if (body?.modalidade !== 'DIAS_20_10_VENDIDOS') {
      throw new BadRequestException(
        'O cadastro manual do DP permite somente 20 dias de férias + 10 dias vendidos.',
      );
    }
    return this.criarSolicitacao(body, ip, user, true);
  }

  private validarVinculoEquipe(colaborador: any, user: any) {
    const sam = String(user?.sam ?? '')
      .trim()
      .toLowerCase();
    if (
      !sam ||
      !colaborador?.ativo ||
      String(colaborador.gestorUsuario ?? '')
        .trim()
        .toLowerCase() !== sam ||
      String(colaborador.usuario ?? '')
        .trim()
        .toLowerCase() === sam
    ) {
      throw new ForbiddenException(
        'Só é permitido solicitar férias para colaboradores ativos da sua própria equipe.',
      );
    }
  }

  async createEquipe(body: any, ip: string, user: any) {
    return this.criarSolicitacao(body, ip, user, false, true);
  }

  private async criarSolicitacao(
    body: any,
    ip: string,
    user: any,
    manualDP: boolean,
    solicitarEquipe = false,
  ) {
    const emNomeColaborador = manualDP || solicitarEquipe;
    if (!body.periodoAquisitivoId) {
      throw new BadRequestException('Período aquisitivo é obrigatório.');
    }

    if (!body.modalidade) {
      throw new BadRequestException('Modalidade de férias é obrigatória.');
    }

    if (!Array.isArray(body.parcelas) || body.parcelas.length === 0) {
      throw new BadRequestException('Informe os períodos de férias.');
    }

    const usuarioAd = user?.sam;

    if (!usuarioAd) {
      throw new BadRequestException(
        'Não foi possível identificar o usuário autenticado.',
      );
    }

    const periodoManual = emNomeColaborador
      ? await this.prisma.periodoAquisitivoFerias.findUnique({
          where: { id: body.periodoAquisitivoId },
          select: { usuarioId: true },
        })
      : null;
    if (emNomeColaborador && !periodoManual)
      throw new BadRequestException('Período aquisitivo não encontrado.');
    const usuarioChat = await this.prisma.usuarioChat.findFirst({
      where: {
        ...(emNomeColaborador
          ? { id: periodoManual!.usuarioId }
          : {
              usuario: {
                equals: String(usuarioAd),
                mode: 'insensitive',
              },
            }),
      },
    });

    if (!usuarioChat) {
      throw new BadRequestException(
        'Usuário não encontrado no cadastro da Intranet.',
      );
    }

    if (solicitarEquipe) this.validarVinculoEquipe(usuarioChat, user);

    if (!usuarioChat.ativo) {
      throw new BadRequestException(
        'Usuário inativo não pode solicitar férias.',
      );
    }

    if (!usuarioChat.dataAdmissao) {
      throw new BadRequestException(
        'A data de admissão do colaborador não está cadastrada.',
      );
    }

    const periodo = await this.regras.validarPeriodoDisponivel(
      body.periodoAquisitivoId,
      usuarioChat.id,
      solicitarEquipe,
    );
    if (
      emNomeColaborador &&
      (periodo.quantidadeDiasDireito !== 30 ||
        periodo.diasUtilizados !== 0 ||
        periodo.diasVendidos !== 0)
    ) {
      throw new BadRequestException(
        'O cadastro para o colaborador exige um período com saldo integral de 30 dias.',
      );
    }

    const configuracao = this.regras.validarParcelas(
      body.modalidade,
      body.parcelas,
    );

    if (!manualDP)
      this.regras.validarModalidadeMotorista(
        body.modalidade,
        usuarioChat.cargo,
      );

    const parcelasCalculadas: {
      ordem: number;
      quantidadeDias: number;
      dataInicio: Date;
      dataFim: Date;
      dataRetorno: Date;
    }[] = [];

    for (let index = 0; index < body.parcelas.length; index++) {
      const parcelaRecebida = body.parcelas[index];

      const quantidadeDias = configuracao.parcelas[index];

      const dataInicio = this.converterData(parcelaRecebida.dataInicio);

      validarInicioAposAquisicao(dataInicio, periodo.dataFimAquisitivo);

      this.regras.validarAntecedenciaMinima(dataInicio);

      this.regras.validarDiaSemana(dataInicio);

      await this.regras.validarFeriados(dataInicio, usuarioChat.empresa);

      const dataFim = this.regras.calcularDataFim(dataInicio, quantidadeDias);

      const dataRetorno = this.regras.calcularDataRetorno(dataFim);

      parcelasCalculadas.push({
        ordem: index + 1,

        quantidadeDias,

        dataInicio,

        dataFim,

        dataRetorno,
      });
    }

    this.regras.validarOrdemCronologicaParcelas(parcelasCalculadas);

    this.regras.validarSobreposicaoParcelas(parcelasCalculadas);

    const solicitacaoExistente = await this.prisma.solicitacaoFerias.findFirst({
      where: {
        periodoAquisitivoId: periodo.id,

        status: {
          notIn: ['REPROVADO', 'CANCELADO', 'CONCLUIDO'],
        },
      },
    });

    if (solicitacaoExistente) {
      throw new BadRequestException(
        'Já existe uma solicitação de férias ativa para este período aquisitivo.',
      );
    }

    const quantidadeDiasFerias = configuracao.parcelas.reduce(
      (total: number, quantidade: number) => total + quantidade,
      0,
    );

    const quantidadeDiasVendidos = configuracao.diasVendidos;

    const totalConsumido = quantidadeDiasFerias + quantidadeDiasVendidos;

    if (totalConsumido !== periodo.quantidadeDiasDireito) {
      throw new BadRequestException(
        `A modalidade informada deve consumir exatamente ${periodo.quantidadeDiasDireito} dias do período aquisitivo.`,
      );
    }

    let manager = user?.manager;
    if (solicitarEquipe)
      manager = {
        sam: String(user.sam).trim(),
        name: user.name ?? usuarioChat.gestorNome,
        mail: user.mail ?? usuarioChat.gestorEmail,
      };
    let gerente: {
      usuario: string;
      nome: string | null;
      email: string | null;
    } | null = null;
    if (manualDP) {
      const gestor = usuarioChat.gestorUsuario
        ? await this.prisma.usuarioChat.findFirst({
            where: {
              ativo: true,
              usuario: {
                equals: usuarioChat.gestorUsuario,
                mode: 'insensitive',
              },
            },
          })
        : null;
      const superior = gestor?.gestorUsuario
        ? await this.prisma.usuarioChat.findFirst({
            where: {
              ativo: true,
              usuario: { equals: gestor.gestorUsuario, mode: 'insensitive' },
            },
          })
        : null;
      const identidades = [
        usuarioChat.usuario,
        gestor?.usuario,
        superior?.usuario,
      ].map((v) =>
        String(v ?? '')
          .trim()
          .toLowerCase(),
      );
      if (
        !gestor ||
        !superior ||
        identidades.some((v) => !v) ||
        new Set(identidades).size !== 3
      ) {
        throw new BadRequestException(
          'Cadastre a hierarquia do colaborador: gestor e superior do gestor ativos e distintos são obrigatórios para as duas aprovações.',
        );
      }
      manager = { sam: gestor.usuario, name: gestor.nome, mail: gestor.email };
      gerente = superior;
    }

    if (!manager?.sam) {
      throw new BadRequestException(
        'Não foi possível identificar o gestor responsável pela aprovação.',
      );
    }

    const gestorUsuario = manager.sam;
    const gestorNome = manager.name ?? null;
    const gestorEmail = manager.mail ?? null;

    const novaSolicitacao = await this.prisma.$transaction(async (tx) => {
      // Mesma trava usada pelo registro de afastamentos: evita aprovar a reserva
      // com uma leitura anterior ao afastamento ou ao reinício do ciclo.
      await this.regras.validarColaboradorNaoAfastado(periodo.usuarioId, tx);
      if (solicitarEquipe) {
        const colaboradorAtual = await tx.usuarioChat.findFirst({
          where: { id: periodo.usuarioId },
        });
        this.validarVinculoEquipe(colaboradorAtual, user);
      }
      const periodoAtual = await tx.periodoAquisitivoFerias.findUnique({
        where: { id: periodo.id },
      });
      if (
        !periodoAtual ||
        !(
          solicitarEquipe ? ['DISPONIVEL', 'EM_AQUISICAO'] : ['DISPONIVEL']
        ).includes(periodoAtual.status) ||
        periodoAtual.quantidadeDiasDireito !== periodo.quantidadeDiasDireito ||
        +periodoAtual.dataFimAquisitivo !== +periodo.dataFimAquisitivo ||
        +periodoAtual.dataLimiteConcessivo !== +periodo.dataLimiteConcessivo ||
        (emNomeColaborador &&
          (periodoAtual.diasUtilizados !== 0 ||
            periodoAtual.diasVendidos !== 0))
      )
        throw new BadRequestException(
          'O período ou o afastamento do colaborador foi alterado. Recarregue antes de solicitar férias.',
        );
      const solicitacao = await tx.solicitacaoFerias.create({
        data: {
          periodoAquisitivoId: periodo.id,

          modalidade: body.modalidade,

          quantidadeDiasFerias,

          quantidadeDiasVendidos,

          status: 'AGUARDANDO_APROVACAO',

          /*
           * Snapshot
           */
          empresa: usuarioChat.empresa,

          cargo: usuarioChat.cargo,

          tipoContratacao: usuarioChat.tipoContratacao,

          /*
           * Gestor
           */
          gestorUsuario,
          gestorNome,
          gestorEmail,
          ...(manualDP
            ? {
                criadoManualmenteDP: true,
                gerenteUsuario: gerente!.usuario,
                gerenteNome: gerente!.nome,
                gerenteEmail: gerente!.email,
              }
            : {}),
        },
      });

      /*
       * Parcelas
       */
      await tx.parcelaFerias.createMany({
        data: parcelasCalculadas.map((parcela) => ({
          solicitacaoId: solicitacao.id,

          ordem: parcela.ordem,

          quantidadeDias: parcela.quantidadeDias,

          dataInicio: parcela.dataInicio,

          dataFim: parcela.dataFim,

          dataRetorno: parcela.dataRetorno,

          status: 'AGUARDANDO_APROVACAO',
        })),
      });

      /*
       * Histórico
       */
      await tx.historicoSolicitacaoFerias.create({
        data: {
          solicitacaoId: solicitacao.id,

          tipoEvento: 'CRIACAO',

          descricao: manualDP
            ? 'Solicitação de 20 dias + 10 vendidos cadastrada manualmente pelo DP. Requer aprovação do gestor e do superior do gestor.'
            : solicitarEquipe
              ? 'Solicitação de férias criada pelo gestor em nome do colaborador. Aguardando aprovação do gestor solicitante.'
              : 'Solicitação de férias criada pelo colaborador.',

          statusAnterior: null,

          statusNovo: 'AGUARDANDO_APROVACAO',

          responsavelUsuario: emNomeColaborador
            ? user.sam
            : usuarioChat.usuario,

          responsavelNome: emNomeColaborador
            ? (user.name ?? user.sam)
            : usuarioChat.nome,

          responsavelEmail: emNomeColaborador
            ? (user.mail ?? null)
            : usuarioChat.email,

          ipAddress: ip,

          dadosNovos: {
            ...(solicitarEquipe
              ? {
                  solicitadoPeloGestor: true,
                  colaboradorUsuario: usuarioChat.usuario,
                  gestorUsuario,
                }
              : {}),
            ...(manualDP
              ? {
                  criadoManualmenteDP: true,
                  colaboradorUsuario: usuarioChat.usuario,
                  gestorUsuario,
                  gerenteUsuario: gerente!.usuario,
                }
              : {}),
            modalidade: body.modalidade,

            quantidadeDiasFerias,

            quantidadeDiasVendidos,

            periodoAquisitivo: {
              id: periodo.id,

              anoVigencia: periodo.anoVigencia,
            },

            parcelas: parcelasCalculadas.map((parcela) => ({
              ordem: parcela.ordem,

              quantidadeDias: parcela.quantidadeDias,

              dataInicio: parcela.dataInicio.toISOString(),

              dataFim: parcela.dataFim.toISOString(),

              dataRetorno: parcela.dataRetorno.toISOString(),
            })),
          },
        },
      });

      await tx.periodoAquisitivoFerias.update({
        where: {
          id: periodo.id,
        },

        data: {
          status: 'PROGRAMADO',
        },
      });

      return solicitacao;
    });

    return await this.prisma.solicitacaoFerias.findUnique({
      where: {
        id: novaSolicitacao.id,
      },

      include: {
        PeriodoAquisitivoFerias: true,

        ParcelaFerias: {
          orderBy: {
            ordem: 'asc',
          },
        },

        HistoricoSolicitacaoFerias: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });
  }

  async findByFilter(body: any, user: any) {
    const page = Number(body.page ?? 1);
    const limit = Number(body.limit ?? 10);

    const skip = (page - 1) * limit;

    const pesquisa = body.pesquisa?.trim();
    const status = body.status?.trim();
    const modalidade = body.modalidade?.trim();

    const anoVigencia = body.anoVigencia ? Number(body.anoVigencia) : undefined;

    const tipoVisualizacao =
      body.tipoVisualizacao?.trim() || 'MINHAS_SOLICITACOES';

    const usuarioAd = user?.sam;

    if (!usuarioAd) {
      throw new BadRequestException(
        'Não foi possível identificar o usuário autenticado.',
      );
    }

    const tiposVisualizacaoPermitidos = [
      'MINHAS_SOLICITACOES',
      'PARA_APROVAR',
      'MINHA_EQUIPE',
      'TODAS',
    ];

    if (!tiposVisualizacaoPermitidos.includes(tipoVisualizacao)) {
      throw new BadRequestException('Tipo de visualização inválido.');
    }

    const where: any = {
      AND: [],
    };

    if (tipoVisualizacao === 'MINHAS_SOLICITACOES') {
      where.AND.push({
        PeriodoAquisitivoFerias: {
          UsuarioChat: {
            usuario: {
              equals: usuarioAd,
              mode: 'insensitive',
            },
          },
        },
      });
    }

    if (tipoVisualizacao === 'MINHA_EQUIPE') {
      where.AND.push({
        gestorUsuario: {
          equals: usuarioAd,
          mode: 'insensitive',
        },
      });
    }

    if (tipoVisualizacao === 'PARA_APROVAR') {
      where.AND.push({
        OR: [
          {
            gestorUsuario: { equals: usuarioAd, mode: 'insensitive' },
            criadoManualmenteDP: false,
            replanejamentoDP: false,
            ParcelaFerias: { some: { status: 'AGUARDANDO_APROVACAO' } },
          },
          {
            gestorUsuario: { equals: usuarioAd, mode: 'insensitive' },
            criadoManualmenteDP: true,
            replanejamentoDP: false,
            ParcelaFerias: {
              some: { status: 'AGUARDANDO_APROVACAO', aprovacaoGestorEm: null },
            },
          },
          {
            gerenteUsuario: { equals: usuarioAd, mode: 'insensitive' },
            criadoManualmenteDP: true,
            replanejamentoDP: false,
            ParcelaFerias: {
              some: {
                status: 'APROVADO_PARCIALMENTE',
                aprovacaoGestorEm: { not: null },
              },
            },
          },
          {
            gestorUsuario: { equals: usuarioAd, mode: 'insensitive' },
            replanejamentoDP: true,
            OR: [
              { ParcelaFerias: { some: { status: 'AGUARDANDO_APROVACAO' } } },
              { abonoPendente: true },
            ],
          },
        ],
      });
      where.AND.push({
        status: {
          in: ['AGUARDANDO_APROVACAO', 'APROVADO_PARCIALMENTE', 'EM_ANDAMENTO'],
        },
      });
    }

    if (tipoVisualizacao === 'TODAS') {
      const roles = Array.isArray(user?.roles) ? user.roles : [];

      const podeVisualizarTodas =
        roles.includes('PESSOAS_E_CULTURA') ||
        roles.includes('ADMIN') ||
        roles.includes('DEPARTAMENTO_PESSOAL');

      if (!podeVisualizarTodas) {
        throw new BadRequestException(
          'Você não possui permissão para visualizar todas as solicitações de férias.',
        );
      }
    }

    if (status && status !== 'TODOS') {
      where.AND.push({
        status,
      });
    }

    if (modalidade && modalidade !== 'TODOS') {
      where.AND.push({
        modalidade,
      });
    }

    if (anoVigencia) {
      where.AND.push({
        PeriodoAquisitivoFerias: {
          anoVigencia,
        },
      });
    }

    if (pesquisa) {
      where.AND.push({
        OR: [
          {
            PeriodoAquisitivoFerias: {
              UsuarioChat: {
                nome: {
                  contains: pesquisa,
                  mode: 'insensitive',
                },
              },
            },
          },

          {
            PeriodoAquisitivoFerias: {
              UsuarioChat: {
                usuario: {
                  contains: pesquisa,
                  mode: 'insensitive',
                },
              },
            },
          },

          {
            PeriodoAquisitivoFerias: {
              UsuarioChat: {
                email: {
                  contains: pesquisa,
                  mode: 'insensitive',
                },
              },
            },
          },

          {
            empresa: {
              contains: pesquisa,
              mode: 'insensitive',
            },
          },

          {
            cargo: {
              contains: pesquisa,
              mode: 'insensitive',
            },
          },

          {
            gestorNome: {
              contains: pesquisa,
              mode: 'insensitive',
            },
          },

          {
            gestorUsuario: {
              contains: pesquisa,
              mode: 'insensitive',
            },
          },

          {
            gestorEmail: {
              contains: pesquisa,
              mode: 'insensitive',
            },
          },
        ],
      });
    }

    const [solicitacoes, total] = await this.prisma.$transaction([
      this.prisma.solicitacaoFerias.findMany({
        where,

        skip,

        take: limit,

        orderBy: {
          createdAt: 'desc',
        },

        include: {
          PeriodoAquisitivoFerias: {
            include: {
              UsuarioChat: {
                select: {
                  id: true,
                  usuario: true,
                  nome: true,
                  email: true,
                  empresa: true,
                  departamento: true,
                  cargo: true,
                  tipoContratacao: true,
                  dataAdmissao: true,
                },
              },
            },
          },

          ParcelaFerias: {
            orderBy: {
              ordem: 'asc',
            },
            include: {
              DocumentoFerias: {
                orderBy: {
                  createdAt: 'desc',
                },
                select: {
                  id: true,
                  parcelaId: true,
                  tipoDocumento: true,
                  nomeArquivo: true,
                  arquivoUrl: true,
                  mimeType: true,
                  tamanho: true,
                  geradoAutomaticamente: true,
                  disponibilizadoEm: true,
                  assinadoEm: true,
                  uploadedPorNome: true,
                  createdAt: true,
                },
              },
            },
          },

          HistoricoSolicitacaoFerias: {
            orderBy: {
              createdAt: 'desc',
            },
          },
        },
      }),

      this.prisma.solicitacaoFerias.count({
        where,
      }),
    ]);

    return {
      data: solicitacoes,

      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  private async aprovarManualDP(
    parcelaId: string,
    ip: string,
    user: any,
    solicitacao: any,
  ) {
    const usuario = String(user?.sam ?? '')
      .trim()
      .toLowerCase();
    const usuarioId = solicitacao.PeriodoAquisitivoFerias.usuarioId;
    const colaborador = String(
      solicitacao.PeriodoAquisitivoFerias.UsuarioChat?.usuario ?? '',
    )
      .trim()
      .toLowerCase();
    if (!usuario || usuario === colaborador)
      throw new ForbiddenException(
        'Não é permitido aprovar as próprias férias.',
      );
    const identidade = {
      usuario: String(user.sam).trim(),
      nome: user.name ?? user.sam,
      email: user.mail ?? null,
    };
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      try {
        await this.prisma.$transaction(
          async (tx) => {
            await this.regras.validarColaboradorNaoAfastado(usuarioId, tx);
            const atual = await tx.solicitacaoFerias.findUnique({
              where: { id: solicitacao.id },
            });
            if (
              !atual?.criadoManualmenteDP ||
              atual.modalidade !== 'DIAS_20_10_VENDIDOS' ||
              !['AGUARDANDO_APROVACAO', 'APROVADO_PARCIALMENTE'].includes(
                atual.status,
              )
            ) {
              throw new BadRequestException(
                'Esta solicitação não está disponível para aprovação.',
              );
            }
            const parcela = await tx.parcelaFerias.findUnique({
              where: { id: parcelaId },
            });
            if (!parcela || parcela.solicitacaoId !== atual.id)
              throw new BadRequestException(
                'Parcela não encontrada nesta solicitação.',
              );
            const primeiraEtapa =
              parcela.status === 'AGUARDANDO_APROVACAO' &&
              !parcela.aprovacaoGestorEm;
            const segundaEtapa =
              parcela.status === 'APROVADO_PARCIALMENTE' &&
              !!parcela.aprovacaoGestorEm;
            const gestor = String(atual.gestorUsuario ?? '')
              .trim()
              .toLowerCase();
            const gerente = String(atual.gerenteUsuario ?? '')
              .trim()
              .toLowerCase();
            if (
              !gestor ||
              !gerente ||
              gestor === gerente ||
              gestor === colaborador ||
              gerente === colaborador
            ) {
              throw new BadRequestException(
                'A hierarquia das duas aprovações está incompleta ou inválida.',
              );
            }
            if (!primeiraEtapa && !segundaEtapa)
              throw new BadRequestException(
                'Esta parcela já foi aprovada ou teve o status alterado.',
              );
            if (
              (primeiraEtapa && usuario !== gestor) ||
              (segundaEtapa && usuario !== gerente)
            ) {
              throw new ForbiddenException(
                primeiraEtapa
                  ? 'A aprovação do gestor deve ocorrer antes da aprovação do gerente.'
                  : 'A aprovação final deve ser feita pelo superior do gestor.',
              );
            }
            if (
              segundaEtapa &&
              String(parcela.aprovacaoGestorUsuario ?? '')
                .trim()
                .toLowerCase() !== gestor
            ) {
              throw new BadRequestException(
                'A primeira aprovação não corresponde ao gestor responsável.',
              );
            }
            const aprovadoEm = new Date();
            const statusNovo = primeiraEtapa
              ? 'APROVADO_PARCIALMENTE'
              : 'APROVADO';
            const resultado = await tx.parcelaFerias.updateMany({
              where: {
                id: parcelaId,
                solicitacaoId: atual.id,
                status: parcela.status,
                aprovacaoGestorEm: parcela.aprovacaoGestorEm,
              },
              data: primeiraEtapa
                ? {
                    status: statusNovo,
                    aprovacaoGestorUsuario: identidade.usuario,
                    aprovacaoGestorNome: identidade.nome,
                    aprovacaoGestorEmail: identidade.email,
                    aprovacaoGestorEm: aprovadoEm,
                  }
                : {
                    status: statusNovo,
                    aprovadoPorUsuario: identidade.usuario,
                    aprovadoPorNome: identidade.nome,
                    aprovadoPorEmail: identidade.email,
                    aprovadoEm,
                  },
            });
            if (resultado.count !== 1)
              throw new BadRequestException(
                'A aprovação foi alterada simultaneamente. Atualize a listagem.',
              );
            await tx.solicitacaoFerias.update({
              where: { id: atual.id },
              data: {
                status: statusNovo,
                ...(primeiraEtapa
                  ? {}
                  : {
                      aprovadoPorUsuario: identidade.usuario,
                      aprovadoPorNome: identidade.nome,
                      aprovadoPorEmail: identidade.email,
                      aprovadoEm,
                    }),
              },
            });
            await tx.historicoSolicitacaoFerias.create({
              data: {
                solicitacaoId: atual.id,
                tipoEvento: 'APROVACAO',
                statusAnterior: atual.status,
                statusNovo,
                descricao: primeiraEtapa
                  ? 'Gestor aprovou o cadastro manual do DP. Aguardando aprovação do superior do gestor.'
                  : 'Superior do gestor aprovou o cadastro manual do DP. Duas aprovações concluídas.',
                responsavelUsuario: identidade.usuario,
                responsavelNome: identidade.nome,
                responsavelEmail: identidade.email,
                ipAddress: ip,
                dadosNovos: {
                  parcelaId,
                  etapa: primeiraEtapa ? 'GESTOR' : 'GERENTE',
                  statusParcela: statusNovo,
                  aprovadoPorUsuario: identidade.usuario,
                  aprovadoEm: aprovadoEm.toISOString(),
                },
              },
            });
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait: 5000,
            timeout: 10000,
          },
        );
        break;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034' &&
          tentativa < 3
        )
          continue;
        throw error;
      }
    }
    return this.prisma.solicitacaoFerias.findUnique({
      where: { id: solicitacao.id },
      include: {
        ParcelaFerias: { orderBy: { ordem: 'asc' } },
        HistoricoSolicitacaoFerias: { orderBy: { createdAt: 'desc' } },
      },
    });
  }

  async aprovarSolicitacao(
    parcelaId: string,
    ip: string,
    user: any,
    authorization: string,
  ) {
    if (!parcelaId?.trim()) {
      throw new BadRequestException('Parcela de férias é obrigatória.');
    }

    const usuarioAd = user?.sam;

    if (!usuarioAd) {
      throw new BadRequestException(
        'Não foi possível identificar o usuário autenticado.',
      );
    }

    // 1. Buscar a parcela e sua solicitação

    const parcela = await this.prisma.parcelaFerias.findUnique({
      where: {
        id: parcelaId,
      },
    });

    if (!parcela) {
      throw new BadRequestException('Parcela de férias não encontrada.');
    }

    const solicitacao = await this.prisma.solicitacaoFerias.findUnique({
      where: {
        id: parcela.solicitacaoId,
      },

      include: {
        PeriodoAquisitivoFerias: {
          include: {
            UsuarioChat: {
              select: {
                id: true,
                usuario: true,
                nome: true,
                email: true,
                empresa: true,
                departamento: true,
                cargo: true,
              },
            },
          },
        },
      },
    });

    if (!solicitacao) {
      throw new BadRequestException(
        'Solicitação vinculada à parcela não encontrada.',
      );
    }

    if (!solicitacao) {
      throw new BadRequestException(
        'Solicitação vinculada à parcela não encontrada.',
      );
    }

    if (solicitacao.criadoManualmenteDP && !solicitacao.replanejamentoDP) {
      return this.aprovarManualDP(parcelaId, ip, user, solicitacao);
    }

    // 2. Validar status da parcela
    if (parcela.status !== 'AGUARDANDO_APROVACAO') {
      throw new BadRequestException(
        `O período ${parcela.ordem} não pode ser aprovado porque está com status ${parcela.status}.`,
      );
    }

    // 3. Validar status da solicitação
    const statusPermitidos = [
      'AGUARDANDO_APROVACAO',
      'APROVADO_PARCIALMENTE',
      ...(solicitacao.replanejamentoDP ? ['EM_ANDAMENTO'] : []),
    ];

    if (!statusPermitidos.includes(solicitacao.status)) {
      throw new BadRequestException(
        `A solicitação não pode receber aprovações porque está com status ${solicitacao.status}.`,
      );
    }

    if (!solicitacao.gestorUsuario) {
      throw new BadRequestException(
        'A solicitação não possui gestor responsável definido.',
      );
    }

    const colaboradorSam =
      solicitacao.PeriodoAquisitivoFerias?.UsuarioChat?.usuario;

    if (!colaboradorSam) {
      throw new BadRequestException(
        'Não foi possível identificar o colaborador da solicitação.',
      );
    }

    // 4. Validar gestor responsável
    const gestorSolicitacao = solicitacao.gestorUsuario.trim().toLowerCase();

    const usuarioAutenticado = String(usuarioAd).trim().toLowerCase();
    if (
      solicitacao.replanejamentoDP &&
      gestorSolicitacao !== usuarioAutenticado
    )
      throw new ForbiddenException(
        'Somente o gestor responsável pode aprovar as novas parcelas replanejadas.',
      );

    let tipoAprovador: 'GESTOR_DIRETO' | 'GESTOR_SUPERIOR';

    if (gestorSolicitacao === usuarioAutenticado) {
      tipoAprovador = 'GESTOR_DIRETO';
    } else {
      if (!authorization) {
        throw new ForbiddenException(
          'Token de autenticação não encontrado para validação da hierarquia.',
        );
      }

      const validacao = await this.validarGestorSuperior(
        colaboradorSam,
        authorization,
      );

      if (!validacao?.autorizado || validacao?.tipo !== 'GESTOR_SUPERIOR') {
        throw new ForbiddenException(
          'Você não possui permissão para aprovar este período de férias.',
        );
      }

      tipoAprovador = 'GESTOR_SUPERIOR';
    }

    // 5. Dados do aprovador
    await this.regras.validarColaboradorNaoAfastado(
      solicitacao.PeriodoAquisitivoFerias.usuarioId,
    );
    const aprovadoPorUsuario = user?.sam ?? null;
    const aprovadoPorNome = user?.name ?? null;
    const aprovadoPorEmail = user?.mail ?? null;

    // 6. Transação com proteção contra concorrência
    const maxTentativas = 3;

    for (let tentativa = 1; tentativa <= maxTentativas; tentativa++) {
      try {
        await this.prisma.$transaction(
          async (tx) => {
            await this.regras.validarColaboradorNaoAfastado(
              solicitacao.PeriodoAquisitivoFerias.usuarioId,
              tx,
            );
            // Consultar novamente a solicitação dentro da transação
            const solicitacaoAtual = await tx.solicitacaoFerias.findUnique({
              where: {
                id: solicitacao.id,
              },

              select: {
                id: true,
                status: true,
                abonoPendente: true,
              },
            });

            if (!solicitacaoAtual) {
              throw new BadRequestException(
                'Solicitação de férias não encontrada.',
              );
            }

            if (!statusPermitidos.includes(solicitacaoAtual.status)) {
              throw new BadRequestException(
                `A solicitação não pode receber aprovações porque está com status ${solicitacaoAtual.status}.`,
              );
            }

            const parcelaAtual = await tx.parcelaFerias.findUnique({
              where: {
                id: parcelaId,
              },

              select: {
                id: true,
                solicitacaoId: true,
                ordem: true,
                status: true,
                aprovadoPorUsuario: true,
                aprovadoPorNome: true,
                aprovadoPorEmail: true,
                aprovadoEm: true,
              },
            });

            if (
              !parcelaAtual ||
              parcelaAtual.solicitacaoId !== solicitacao.id
            ) {
              throw new BadRequestException(
                'Parcela de férias não encontrada nesta solicitação.',
              );
            }

            if (parcelaAtual.status !== 'AGUARDANDO_APROVACAO') {
              throw new BadRequestException(
                `O período ${parcelaAtual.ordem} já foi aprovado ou teve seu status alterado.`,
              );
            }

            const aprovadoEm = new Date();

            // 7. Aprovar somente a parcela selecionada
            const resultado = await tx.parcelaFerias.updateMany({
              where: {
                id: parcelaId,
                solicitacaoId: solicitacao.id,
                status: 'AGUARDANDO_APROVACAO',
              },

              data: {
                status: 'APROVADO',

                aprovadoPorUsuario,
                aprovadoPorNome,
                aprovadoPorEmail,
                aprovadoEm,
              },
            });

            if (resultado.count !== 1) {
              throw new BadRequestException(
                'Este período já foi aprovado ou teve seu status alterado.',
              );
            }

            // 8. Consultar todas as parcelas atualizadas
            const parcelasAtualizadas = await tx.parcelaFerias.findMany({
              where: {
                solicitacaoId: solicitacao.id,
                status: { not: 'CANCELADO' },
              },

              select: {
                id: true,
                ordem: true,
                status: true,
              },

              orderBy: {
                ordem: 'asc',
              },
            });

            if (parcelasAtualizadas.length === 0) {
              throw new BadRequestException(
                'A solicitação não possui períodos de férias.',
              );
            }

            const quantidadeParcelas = parcelasAtualizadas.length;

            const quantidadeAprovadas = parcelasAtualizadas.filter((item) =>
              [
                'APROVADO',
                'DOCUMENTO_DISPONIVEL',
                'DOCUMENTO_ASSINADO',
                'EM_FERIAS',
                'FERIAS_RETIRADAS',
              ].includes(item.status),
            ).length;

            const todasAprovadas =
              quantidadeAprovadas === quantidadeParcelas &&
              !solicitacaoAtual.abonoPendente;

            // 9. Definir o status geral da solicitação
            const iniciouFerias = parcelasAtualizadas.some((item) =>
              ['EM_FERIAS', 'FERIAS_RETIRADAS'].includes(item.status),
            );
            const novoStatusSolicitacao = iniciouFerias
              ? 'EM_ANDAMENTO'
              : todasAprovadas
                ? 'APROVADO'
                : 'APROVADO_PARCIALMENTE';

            // 10. Atualizar a solicitação
            await tx.solicitacaoFerias.update({
              where: {
                id: solicitacao.id,
              },

              data: {
                status: novoStatusSolicitacao,

                // Dados gerais somente quando todas
                // as parcelas estiverem aprovadas
                ...(todasAprovadas
                  ? {
                      aprovadoPorUsuario,
                      aprovadoPorNome,
                      aprovadoPorEmail,
                      aprovadoEm,
                      motivoReprovacao: null,
                    }
                  : {}),
              },
            });

            // 11. Registrar histórico individual
            await tx.historicoSolicitacaoFerias.create({
              data: {
                solicitacaoId: solicitacao.id,

                tipoEvento: 'APROVACAO',

                descricao: `Período ${parcelaAtual.ordem} de férias aprovado por ${aprovadoPorNome ?? aprovadoPorUsuario ?? 'gestor'}.`,

                statusAnterior: solicitacaoAtual.status,
                statusNovo: novoStatusSolicitacao,

                responsavelUsuario: aprovadoPorUsuario,
                responsavelNome: aprovadoPorNome,
                responsavelEmail: aprovadoPorEmail,

                ipAddress: ip,

                dadosAnteriores: {
                  parcelaId: parcelaAtual.id,
                  ordem: parcelaAtual.ordem,

                  statusParcela: parcelaAtual.status,
                  statusSolicitacao: solicitacaoAtual.status,

                  aprovadoPorUsuario: parcelaAtual.aprovadoPorUsuario,

                  aprovadoPorNome: parcelaAtual.aprovadoPorNome,

                  aprovadoPorEmail: parcelaAtual.aprovadoPorEmail,

                  aprovadoEm: parcelaAtual.aprovadoEm?.toISOString() ?? null,
                },

                dadosNovos: {
                  parcelaId: parcelaAtual.id,
                  ordem: parcelaAtual.ordem,

                  statusParcela: 'APROVADO',
                  statusSolicitacao: novoStatusSolicitacao,

                  tipoAprovador,

                  aprovadoPorUsuario,
                  aprovadoPorNome,
                  aprovadoPorEmail,
                  aprovadoEm: aprovadoEm.toISOString(),

                  quantidadeParcelas,
                  quantidadeAprovadas,
                  todasParcelasAprovadas: todasAprovadas,
                },
              },
            });
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,

            maxWait: 5000,
            timeout: 10000,
          },
        );

        // Transação concluída
        break;
      } catch (error) {
        const conflitoConcorrencia =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034';

        if (conflitoConcorrencia && tentativa < maxTentativas) {
          continue;
        }

        if (conflitoConcorrencia) {
          throw new BadRequestException(
            'Não foi possível concluir a aprovação devido a alterações simultâneas. Tente novamente.',
          );
        }

        throw error;
      }
    }

    // 12. Retornar a solicitação completa
    return await this.prisma.solicitacaoFerias.findUnique({
      where: {
        id: solicitacao.id,
      },

      include: {
        PeriodoAquisitivoFerias: {
          include: {
            UsuarioChat: {
              select: {
                id: true,
                usuario: true,
                nome: true,
                email: true,
                empresa: true,
                departamento: true,
                cargo: true,
                tipoContratacao: true,
                dataAdmissao: true,
              },
            },
          },
        },

        ParcelaFerias: {
          orderBy: {
            ordem: 'asc',
          },
        },

        HistoricoSolicitacaoFerias: {
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });
  }

  async updateSolicitacao(body: any, ip: string, user: any) {
    if (!body?.solicitacaoId) {
      throw new BadRequestException('Solicitação de férias é obrigatória.');
    }

    if (!body?.modalidade) {
      throw new BadRequestException('Modalidade de férias é obrigatória.');
    }

    if (!Array.isArray(body.parcelas) || body.parcelas.length === 0) {
      throw new BadRequestException('Informe os períodos de férias.');
    }

    /*
     * ================================
     * Permissão
     * ================================
     */

    const roles = Array.isArray(user?.roles) ? user.roles : [];

    const podeAlterar =
      roles.includes('PESSOAS_E_CULTURA') || roles.includes('ADMIN');

    if (!podeAlterar) {
      throw new ForbiddenException(
        'Você não possui permissão para alterar esta solicitação de férias.',
      );
    }

    /*
     * ================================
     * Solicitação atual
     * ================================
     */

    const solicitacao = await this.prisma.solicitacaoFerias.findUnique({
      where: {
        id: body.solicitacaoId,
      },

      include: {
        PeriodoAquisitivoFerias: {
          include: {
            UsuarioChat: true,
          },
        },

        ParcelaFerias: {
          orderBy: {
            ordem: 'asc',
          },
        },
      },
    });

    if (!solicitacao) {
      throw new BadRequestException('Solicitação de férias não encontrada.');
    }

    /*
     * ================================
     * Status que não podem ser editados
     * ================================
     */

    const statusBloqueados = ['EM_FERIAS', 'FERIAS_RETIRADAS', 'CANCELADO'];
    if (
      solicitacao.ParcelaFerias.some((p) =>
        ['FERIAS_RETIRADAS', 'EM_FERIAS'].includes(p.status),
      )
    )
      throw new BadRequestException(
        'Use o replanejamento de modalidade do DP para preservar as parcelas já retiradas.',
      );

    if (statusBloqueados.includes(String(solicitacao.status))) {
      throw new BadRequestException(
        `A solicitação não pode ser alterada porque está com status ${solicitacao.status}.`,
      );
    }

    const usuarioChat = solicitacao.PeriodoAquisitivoFerias.UsuarioChat;

    if (!usuarioChat) {
      throw new BadRequestException(
        'Colaborador vinculado à solicitação não foi encontrado.',
      );
    }

    await this.regras.validarColaboradorNaoAfastado(usuarioChat.id);

    /*
     * ================================
     * Modalidade
     * ================================
     */

    const configuracao = this.regras.validarParcelas(
      body.modalidade,
      body.parcelas,
    );

    if (solicitacao.criadoManualmenteDP) {
      if (body.modalidade !== 'DIAS_20_10_VENDIDOS')
        throw new BadRequestException(
          'O cadastro manual do DP deve permanecer em 20 dias + 10 vendidos.',
        );
    } else {
      this.regras.validarModalidadeMotorista(
        body.modalidade,
        usuarioChat.cargo,
      );
    }

    /*
     * ================================
     * Recalcula parcelas
     * ================================
     */

    const parcelasCalculadas: {
      ordem: number;
      quantidadeDias: number;
      dataInicio: Date;
      dataFim: Date;
      dataRetorno: Date;
    }[] = [];

    for (let index = 0; index < body.parcelas.length; index++) {
      const parcelaRecebida = body.parcelas[index];

      const quantidadeDias = configuracao.parcelas[index];

      const dataInicio = this.converterData(parcelaRecebida.dataInicio);

      validarInicioAposAquisicao(
        dataInicio,
        solicitacao.PeriodoAquisitivoFerias.dataFimAquisitivo,
      );
      this.regras.validarAntecedenciaMinima(dataInicio);

      this.regras.validarDiaSemana(dataInicio);

      await this.regras.validarFeriados(dataInicio, usuarioChat.empresa);

      const dataFim = this.regras.calcularDataFim(dataInicio, quantidadeDias);

      const dataRetorno = this.regras.calcularDataRetorno(dataFim);

      parcelasCalculadas.push({
        ordem: index + 1,
        quantidadeDias,
        dataInicio,
        dataFim,
        dataRetorno,
      });
    }

    this.regras.validarOrdemCronologicaParcelas(parcelasCalculadas);

    this.regras.validarSobreposicaoParcelas(parcelasCalculadas);

    /*
     * ================================
     * Totais
     * ================================
     */

    const quantidadeDiasFerias = configuracao.parcelas.reduce(
      (total: number, quantidade: number) => total + quantidade,
      0,
    );

    const quantidadeDiasVendidos = configuracao.diasVendidos;

    const totalConsumido = quantidadeDiasFerias + quantidadeDiasVendidos;

    if (
      totalConsumido !==
      solicitacao.PeriodoAquisitivoFerias.quantidadeDiasDireito
    ) {
      throw new BadRequestException(
        `A modalidade informada deve consumir exatamente ${solicitacao.PeriodoAquisitivoFerias.quantidadeDiasDireito} dias do período aquisitivo.`,
      );
    }

    /*
     * ================================
     * Snapshot anterior
     * ================================
     */

    const dadosAnteriores = {
      modalidade: solicitacao.modalidade,

      quantidadeDiasFerias: solicitacao.quantidadeDiasFerias,

      quantidadeDiasVendidos: solicitacao.quantidadeDiasVendidos,

      status: solicitacao.status,

      aprovadoPorUsuario: solicitacao.aprovadoPorUsuario,

      aprovadoPorNome: solicitacao.aprovadoPorNome,

      aprovadoPorEmail: solicitacao.aprovadoPorEmail,

      aprovadoEm: solicitacao.aprovadoEm,

      parcelas: solicitacao.ParcelaFerias.map((parcela) => ({
        ordem: parcela.ordem,

        quantidadeDias: parcela.quantidadeDias,

        dataInicio: parcela.dataInicio,

        dataFim: parcela.dataFim,

        dataRetorno: parcela.dataRetorno,

        status: parcela.status,
      })),
    };

    /*
     * ================================
     * Transaction
     * ================================
     */

    await this.prisma.$transaction(async (tx) => {
      /*
       * Solicitação volta para aprovação
       */
      await this.regras.validarColaboradorNaoAfastado(usuarioChat.id, tx);
      const parcelaProtegida = await tx.parcelaFerias.findFirst({
        where: {
          solicitacaoId: solicitacao.id,
          status: { in: ['FERIAS_RETIRADAS', 'EM_FERIAS'] },
        },
      });
      if (parcelaProtegida)
        throw new BadRequestException(
          'Use o replanejamento do DP para preservar as parcelas já retiradas.',
        );
      await tx.solicitacaoFerias.update({
        where: {
          id: solicitacao.id,
        },

        data: {
          modalidade: body.modalidade,

          quantidadeDiasFerias,

          quantidadeDiasVendidos,

          status: 'AGUARDANDO_APROVACAO',

          aprovadoPorUsuario: null,

          aprovadoPorNome: null,

          aprovadoPorEmail: null,

          aprovadoEm: null,

          motivoReprovacao: null,
        },
      });

      /*
       * Remove parcelas antigas
       */
      const removidas = await tx.parcelaFerias.deleteMany({
        where: {
          solicitacaoId: solicitacao.id,
          status: { notIn: ['FERIAS_RETIRADAS', 'EM_FERIAS'] },
        },
      });
      if (removidas.count !== solicitacao.ParcelaFerias.length)
        throw new BadRequestException(
          'Uma parcela passou a estar em férias ou foi retirada. Reabra a solicitação; o histórico foi preservado.',
        );

      /*
       * Cria novamente as parcelas
       */
      await tx.parcelaFerias.createMany({
        data: parcelasCalculadas.map((parcela) => ({
          solicitacaoId: solicitacao.id,

          ordem: parcela.ordem,

          quantidadeDias: parcela.quantidadeDias,

          dataInicio: parcela.dataInicio,

          dataFim: parcela.dataFim,

          dataRetorno: parcela.dataRetorno,

          status: 'AGUARDANDO_APROVACAO',
        })),
      });

      /*
       * Histórico
       */
      await tx.historicoSolicitacaoFerias.create({
        data: {
          solicitacaoId: solicitacao.id,

          tipoEvento: 'EDICAO',

          descricao:
            'Solicitação de férias alterada pelo RH e encaminhada novamente para aprovação.',

          statusAnterior: solicitacao.status,

          statusNovo: 'AGUARDANDO_APROVACAO',

          responsavelUsuario: user?.sam ?? null,

          responsavelNome: user?.name ?? null,

          responsavelEmail: user?.mail ?? null,

          ipAddress: ip,

          dadosAnteriores,

          dadosNovos: {
            modalidade: body.modalidade,

            quantidadeDiasFerias,

            quantidadeDiasVendidos,

            status: 'AGUARDANDO_APROVACAO',

            parcelas: parcelasCalculadas.map((parcela) => ({
              ordem: parcela.ordem,

              quantidadeDias: parcela.quantidadeDias,

              dataInicio: parcela.dataInicio.toISOString(),

              dataFim: parcela.dataFim.toISOString(),

              dataRetorno: parcela.dataRetorno.toISOString(),

              status: 'AGUARDANDO_APROVACAO',
            })),
          },
        },
      });
    });

    /*
     * ================================
     * Retorno atualizado
     * ================================
     */

    return await this.prisma.solicitacaoFerias.findUnique({
      where: {
        id: solicitacao.id,
      },

      include: {
        PeriodoAquisitivoFerias: {
          include: {
            UsuarioChat: {
              select: {
                id: true,
                usuario: true,
                nome: true,
                email: true,
                empresa: true,
                departamento: true,
                cargo: true,
                tipoContratacao: true,
                dataAdmissao: true,
              },
            },
          },
        },

        ParcelaFerias: {
          orderBy: {
            ordem: 'asc',
          },
        },

        HistoricoSolicitacaoFerias: {
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });
  }

  async editarDataParcela(
    body: { parcelaId: string; dataInicio: string },
    ip: string,
    user: any,
  ) {
    if (!body?.parcelaId) {
      throw new BadRequestException('A parcela de férias é obrigatória.');
    }

    if (!body?.dataInicio) {
      throw new BadRequestException('A nova data de início é obrigatória.');
    }

    // Permissões: ajuste conforme os perfis autorizados pelo RH.
    const roles = Array.isArray(user?.roles) ? user.roles : [];

    const podeAlterar = [
      'ADMIN',
      'PESSOAS_E_CULTURA',
      'DEPARTAMENTO_PESSOAL',
      'DESENVOLVIMENTO',
    ].some((role) => roles.includes(role));

    if (!podeAlterar) {
      throw new ForbiddenException(
        'Você não possui permissão para editar férias.',
      );
    }

    const parcela = await this.prisma.parcelaFerias.findUnique({
      where: { id: body.parcelaId },
      include: {
        DocumentoFerias: true,
        SolicitacaoFerias: {
          include: {
            PeriodoAquisitivoFerias: {
              include: { UsuarioChat: true },
            },
            ParcelaFerias: {
              orderBy: { ordem: 'asc' },
            },
          },
        },
      },
    });

    if (!parcela) {
      throw new BadRequestException('Parcela de férias não encontrada.');
    }

    const solicitacao = parcela.SolicitacaoFerias;
    const usuarioChat = solicitacao.PeriodoAquisitivoFerias.UsuarioChat;

    if (!usuarioChat) {
      throw new BadRequestException(
        'Colaborador vinculado às férias não encontrado.',
      );
    }

    await this.regras.validarColaboradorNaoAfastado(usuarioChat.id);

    // Apenas parcelas ainda não aprovadas.
    if (parcela.status !== 'AGUARDANDO_APROVACAO') {
      throw new BadRequestException(
        `Não é permitido editar uma parcela com status ${parcela.status}.`,
      );
    }

    if (
      solicitacao.status === 'CANCELADO' ||
      solicitacao.status === 'REPROVADO' ||
      solicitacao.status === 'CONCLUIDO'
    ) {
      throw new BadRequestException(
        'Esta solicitação não permite alteração de datas.',
      );
    }

    if (parcela.aprovadoEm || parcela.aprovadoPorUsuario) {
      throw new BadRequestException(
        'Esta parcela já possui registro de aprovação.',
      );
    }

    if (parcela.DocumentoFerias.length > 0) {
      throw new BadRequestException(
        'Não é permitido alterar uma parcela que possui documentos vinculados.',
      );
    }

    const novaDataInicio = this.converterData(body.dataInicio);

    if (novaDataInicio.getTime() === parcela.dataInicio.getTime()) {
      throw new BadRequestException(
        'A nova data deve ser diferente da data atual.',
      );
    }

    // Reutiliza as regras existentes.
    validarInicioAposAquisicao(
      novaDataInicio,
      solicitacao.PeriodoAquisitivoFerias.dataFimAquisitivo,
    );
    this.regras.validarAntecedenciaMinima(novaDataInicio);
    this.regras.validarDiaSemana(novaDataInicio);

    await this.regras.validarFeriados(novaDataInicio, usuarioChat.empresa);

    const novaDataFim = this.regras.calcularDataFim(
      novaDataInicio,
      parcela.quantidadeDias,
    );

    const novaDataRetorno = this.regras.calcularDataRetorno(novaDataFim);

    // Simula a alteração para validar todas as parcelas em conjunto.
    // Nenhuma outra parcela será modificada no banco.
    const parcelasParaValidacao = solicitacao.ParcelaFerias.filter(
      (item) => item.status !== 'CANCELADO',
    ).map((item) => ({
      ordem: item.ordem,
      quantidadeDias: item.quantidadeDias,
      dataInicio: item.id === parcela.id ? novaDataInicio : item.dataInicio,
      dataFim: item.id === parcela.id ? novaDataFim : item.dataFim,
      dataRetorno: item.id === parcela.id ? novaDataRetorno : item.dataRetorno,
    }));

    this.regras.validarOrdemCronologicaParcelas(parcelasParaValidacao);

    this.regras.validarSobreposicaoParcelas(parcelasParaValidacao);

    const dadosAnteriores = {
      parcelaId: parcela.id,
      ordem: parcela.ordem,
      quantidadeDias: parcela.quantidadeDias,
      dataInicio: parcela.dataInicio.toISOString(),
      dataFim: parcela.dataFim.toISOString(),
      dataRetorno: parcela.dataRetorno.toISOString(),
      status: parcela.status,
    };

    const dadosNovos = {
      parcelaId: parcela.id,
      ordem: parcela.ordem,
      quantidadeDias: parcela.quantidadeDias,
      dataInicio: novaDataInicio.toISOString(),
      dataFim: novaDataFim.toISOString(),
      dataRetorno: novaDataRetorno.toISOString(),
      status: parcela.status,
    };

    // Transação com verificação condicional de status.
    const resultado = await this.prisma.$transaction(async (tx) => {
      await this.regras.validarColaboradorNaoAfastado(usuarioChat.id, tx);
      const atualizacao = await tx.parcelaFerias.updateMany({
        where: {
          id: parcela.id,
          status: 'AGUARDANDO_APROVACAO',
          aprovadoEm: null,
          aprovadoPorUsuario: null,
          DocumentoFerias: { none: {} },
          SolicitacaoFerias: {
            status: {
              notIn: ['CANCELADO', 'REPROVADO', 'CONCLUIDO'],
            },
          },
        },
        data: {
          dataInicio: novaDataInicio,
          dataFim: novaDataFim,
          dataRetorno: novaDataRetorno,
        },
      });

      if (atualizacao.count !== 1) {
        throw new BadRequestException(
          'A parcela não está mais disponível para edição. Atualize a listagem.',
        );
      }

      await tx.historicoSolicitacaoFerias.create({
        data: {
          solicitacaoId: solicitacao.id,
          tipoEvento: 'EDICAO',
          descricao: `Data da ${parcela.ordem}ª parcela de férias alterada pelo RH.`,
          statusAnterior: parcela.status,
          statusNovo: parcela.status,
          responsavelUsuario: user?.sam ?? null,
          responsavelNome: user?.name ?? null,
          responsavelEmail: user?.mail ?? null,
          ipAddress: ip,
          dadosAnteriores,
          dadosNovos,
        },
      });

      return tx.parcelaFerias.findUnique({
        where: { id: parcela.id },
      });
    });

    return {
      message: 'Data da parcela de férias alterada com sucesso.',
      result: resultado,
    };
  }

  async cancelarSolicitacao(body: any, ip: string, user: any) {
    if (!body?.solicitacaoId) {
      throw new BadRequestException('Solicitação de férias é obrigatória.');
    }

    if (!body?.motivoCancelamento?.trim()) {
      throw new BadRequestException('O motivo do cancelamento é obrigatório.');
    }

    const roles = Array.isArray(user?.roles) ? user.roles : [];

    const podeCancelar =
      roles.includes('DEPARTAMENTO_PESSOAL') ||
      roles.includes('DESENVOLVIMENTO');

    if (!podeCancelar) {
      throw new ForbiddenException(
        'Você não possui permissão para cancelar esta solicitação de férias.',
      );
    }

    const solicitacao = await this.prisma.solicitacaoFerias.findUnique({
      where: {
        id: body.solicitacaoId,
      },

      include: {
        PeriodoAquisitivoFerias: true,

        ParcelaFerias: {
          orderBy: {
            ordem: 'asc',
          },
        },
      },
    });

    if (!solicitacao) {
      throw new BadRequestException('Solicitação de férias não encontrada.');
    }

    if (solicitacao.status === 'CANCELADO') {
      throw new BadRequestException('Esta solicitação já está cancelada.');
    }

    if (solicitacao.status === 'CONCLUIDO') {
      throw new BadRequestException(
        'Não é possível cancelar uma solicitação de férias já concluída.',
      );
    }

    const possuiParcelaRetirada = solicitacao.ParcelaFerias.some(
      (parcela) => parcela.status === 'FERIAS_RETIRADAS',
    );

    if (possuiParcelaRetirada) {
      throw new BadRequestException(
        'Não é possível cancelar uma solicitação que possui período de férias já retirado.',
      );
    }

    const motivoCancelamento = body.motivoCancelamento.trim();

    const statusAnterior = solicitacao.status;

    const dadosAnteriores = {
      status: solicitacao.status,

      modalidade: solicitacao.modalidade,

      quantidadeDiasFerias: solicitacao.quantidadeDiasFerias,

      quantidadeDiasVendidos: solicitacao.quantidadeDiasVendidos,

      motivoCancelamento: solicitacao.motivoCancelamento,

      parcelas: solicitacao.ParcelaFerias.map((parcela) => ({
        id: parcela.id,

        ordem: parcela.ordem,

        quantidadeDias: parcela.quantidadeDias,

        dataInicio: parcela.dataInicio,

        dataFim: parcela.dataFim,

        dataRetorno: parcela.dataRetorno,

        status: parcela.status,
      })),
    };

    await this.prisma.$transaction(async (tx) => {
      await tx.solicitacaoFerias.update({
        where: {
          id: solicitacao.id,
        },

        data: {
          status: 'CANCELADO',

          motivoCancelamento,

          motivoReprovacao: null,
        },
      });

      await tx.parcelaFerias.updateMany({
        where: {
          solicitacaoId: solicitacao.id,
        },

        data: {
          status: 'CANCELADO',
        },
      });

      /*
       * Libera a reserva respeitando a aquisição, o prazo concessivo
       * e os status protegidos do período.
       */
      const periodoLiberado = await tx.periodoAquisitivoFerias.findUnique({
        where: { id: solicitacao.periodoAquisitivoId },
      });
      if (!periodoLiberado)
        throw new BadRequestException(
          'Período aquisitivo não encontrado ao cancelar.',
        );
      const liberacao = await tx.periodoAquisitivoFerias.updateMany({
        where: {
          id: solicitacao.periodoAquisitivoId,
          status: periodoLiberado.status,
        },

        data: {
          status: statusPeriodoSemProgramacao(periodoLiberado),
        },
      });
      if (liberacao.count !== 1)
        throw new BadRequestException(
          'O período foi alterado simultaneamente. Atualize antes de cancelar.',
        );

      await tx.historicoSolicitacaoFerias.create({
        data: {
          solicitacaoId: solicitacao.id,

          tipoEvento: 'CANCELAMENTO',

          descricao: 'Solicitação de férias cancelada pelo RH.',

          statusAnterior,

          statusNovo: 'CANCELADO',

          responsavelUsuario: user?.sam ?? null,

          responsavelNome: user?.name ?? null,

          responsavelEmail: user?.mail ?? null,

          ipAddress: ip,

          dadosAnteriores,

          dadosNovos: {
            status: 'CANCELADO',

            motivoCancelamento,
          },
        },
      });
    });

    return await this.prisma.solicitacaoFerias.findUnique({
      where: {
        id: solicitacao.id,
      },

      include: {
        PeriodoAquisitivoFerias: {
          include: {
            UsuarioChat: {
              select: {
                id: true,
                usuario: true,
                nome: true,
                email: true,
                empresa: true,
                departamento: true,
                cargo: true,
                tipoContratacao: true,
                dataAdmissao: true,
              },
            },
          },
        },

        ParcelaFerias: {
          orderBy: {
            ordem: 'asc',
          },
        },

        HistoricoSolicitacaoFerias: {
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });
  }

  async disponibilizarDocumento(body: any, ip: string, user: any) {
    if (!body?.parcelaId) {
      throw new BadRequestException('Parcela de férias é obrigatória.');
    }

    const arquivo = body?.arquivo as Express.Multer.File | undefined;

    if (!arquivo) {
      throw new BadRequestException('Documento PDF é obrigatório.');
    }

    if (
      arquivo.mimetype !== 'application/pdf' ||
      extname(arquivo.originalname).toLowerCase() !== '.pdf'
    ) {
      throw new BadRequestException('Somente arquivos PDF são permitidos.');
    }

    if (arquivo.size > 10 * 1024 * 1024) {
      throw new BadRequestException('O documento deve possuir no máximo 10MB.');
    }

    const roles = Array.isArray(user?.roles) ? user.roles : [];

    const podeDisponibilizar =
      roles.includes('DEPARTAMENTO_PESSOAL') ||
      roles.includes('DESENVOLVIMENTO');

    if (!podeDisponibilizar) {
      throw new ForbiddenException(
        'Você não possui permissão para disponibilizar documentos de férias.',
      );
    }

    const parcela = await this.prisma.parcelaFerias.findUnique({
      where: {
        id: body.parcelaId,
      },

      include: {
        SolicitacaoFerias: {
          include: {
            PeriodoAquisitivoFerias: {
              include: {
                UsuarioChat: {
                  select: {
                    id: true,
                    usuario: true,
                    nome: true,
                    email: true,
                    empresa: true,
                    departamento: true,
                    cargo: true,
                  },
                },
              },
            },
          },
        },

        DocumentoFerias: true,
      },
    });

    if (!parcela) {
      throw new BadRequestException('Parcela de férias não encontrada.');
    }

    const solicitacao = parcela.SolicitacaoFerias;

    const statusSolicitacaoBloqueados = ['CANCELADO', 'REPROVADO', 'CONCLUIDO'];

    if (statusSolicitacaoBloqueados.includes(solicitacao.status)) {
      throw new BadRequestException(
        `Não é possível disponibilizar documentos para uma solicitação com status ${solicitacao.status}.`,
      );
    }

    if (parcela.status !== 'APROVADO') {
      throw new BadRequestException(
        `O período ${parcela.ordem} ainda não está aprovado. Status atual: ${parcela.status}.`,
      );
    }

    const documentoExistente = parcela.DocumentoFerias.some(
      (documento) => documento.tipoDocumento === 'AVISO_FERIAS',
    );

    if (documentoExistente) {
      throw new BadRequestException(
        'Já existe um documento de férias disponibilizado para esta parcela.',
      );
    }

    if (!arquivo.buffer) {
      throw new BadRequestException(
        'O conteúdo do arquivo não está disponível para armazenamento.',
      );
    }

    // Validação adicional da assinatura do PDF.
    if (
      arquivo.buffer.length < 5 ||
      arquivo.buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
    ) {
      throw new BadRequestException(
        'O arquivo enviado não possui uma estrutura inicial válida de PDF.',
      );
    }

    const diretorio = join(process.cwd(), 'downloads', 'ferias', 'documentos');

    const nomeArquivoSalvo = `${randomUUID()}.pdf`;

    const caminhoArquivo = join(diretorio, nomeArquivoSalvo);

    const arquivoUrl = `/downloads/ferias/documentos/${nomeArquivoSalvo}`;

    await mkdir(diretorio, {
      recursive: true,
    });

    await writeFile(caminhoArquivo, arquivo.buffer, {
      flag: 'wx',
    });

    /*
     * ================================
     * Transaction
     * ================================
     */

    try {
      const documento = await this.prisma.$transaction(async (tx) => {
        /*
         * Revalida o status dentro da transação,
         * evitando disponibilizações simultâneas.
         */

        const parcelaAtual = await tx.parcelaFerias.findUnique({
          where: {
            id: parcela.id,
          },

          select: {
            id: true,
            ordem: true,
            status: true,
          },
        });

        if (!parcelaAtual || parcelaAtual.status !== 'APROVADO') {
          throw new BadRequestException(
            'A parcela não está mais disponível para receber o documento.',
          );
        }

        const documentoJaRegistrado = await tx.documentoFerias.findFirst({
          where: {
            parcelaId: parcela.id,
            tipoDocumento: 'AVISO_FERIAS',
          },
        });

        if (documentoJaRegistrado) {
          throw new BadRequestException(
            'Já existe um documento de férias para esta parcela.',
          );
        }

        const resultado = await tx.parcelaFerias.updateMany({
          where: {
            id: parcela.id,
            status: 'APROVADO',
          },

          data: {
            status: 'DOCUMENTO_DISPONIVEL',
          },
        });

        if (resultado.count !== 1) {
          throw new BadRequestException(
            'A parcela teve seu status alterado. Atualize a página.',
          );
        }

        /*
         * Cria documento
         */

        const novoDocumento = await tx.documentoFerias.create({
          data: {
            parcelaId: parcela.id,

            tipoDocumento: 'AVISO_FERIAS',

            nomeArquivo: arquivo.originalname,

            arquivoUrl,

            mimeType: arquivo.mimetype,

            tamanho: arquivo.size,

            geradoAutomaticamente: false,

            disponibilizadoEm: new Date(),

            uploadedPorUsuario: user?.sam ?? null,

            uploadedPorNome: user?.name ?? null,
          },
        });

        /*
         * Registra histórico
         */

        await tx.historicoSolicitacaoFerias.create({
          data: {
            solicitacaoId: solicitacao.id,

            tipoEvento: 'DOCUMENTO_DISPONIBILIZADO',

            descricao: `Documento de férias disponibilizado para o período ${parcela.ordem}.`,

            statusAnterior: parcelaAtual.status,

            statusNovo: 'DOCUMENTO_DISPONIVEL',

            responsavelUsuario: user?.sam ?? null,

            responsavelNome: user?.name ?? null,

            responsavelEmail: user?.mail ?? null,

            ipAddress: ip,

            dadosAnteriores: {
              parcelaId: parcela.id,
              ordem: parcela.ordem,
              status: parcelaAtual.status,
            },

            dadosNovos: {
              parcelaId: parcela.id,
              ordem: parcela.ordem,
              status: 'DOCUMENTO_DISPONIVEL',

              documento: {
                id: novoDocumento.id,
                nomeArquivo: novoDocumento.nomeArquivo,
                tipoDocumento: novoDocumento.tipoDocumento,
                arquivoUrl: novoDocumento.arquivoUrl,
                disponibilizadoEm: novoDocumento.disponibilizadoEm,
              },
            },
          },
        });

        return novoDocumento;
      });

      return {
        message: 'Documento disponibilizado com sucesso.',
        documento,
      };
    } catch (error) {
      /*
       * Remove o arquivo recém-gravado caso
       * a transação não seja concluída.
       */

      try {
        await unlink(caminhoArquivo);
      } catch (erroLimpeza) {
        console.error(
          'Não foi possível remover o arquivo após falha na transação:',
          erroLimpeza,
        );
      }

      throw error;
    }
  }

  async enviarDocumentoAssinado(
    body: {
      parcelaId: string;
      arquivo: Express.Multer.File;
    },
    ip: string,
    user: any,
  ) {
    const { parcelaId, arquivo } = body;

    /*
     * ================================
     * Validações iniciais
     * ================================
     */

    if (!parcelaId) {
      throw new BadRequestException('Parcela de férias é obrigatória.');
    }

    if (!arquivo) {
      throw new BadRequestException('Documento assinado é obrigatório.');
    }

    const limite = 10 * 1024 * 1024;

    if (arquivo.size > limite) {
      throw new BadRequestException('O documento deve possuir no máximo 10MB.');
    }

    const extensao = extname(arquivo.originalname).toLowerCase();

    if (
      arquivo.mimetype !== 'application/pdf' ||
      extensao !== '.pdf' ||
      !arquivo.buffer ||
      arquivo.buffer.subarray(0, 5).toString() !== '%PDF-'
    ) {
      throw new BadRequestException(
        'O documento deve estar em formato PDF válido.',
      );
    }

    /*
     * ================================
     * Usuário autenticado
     * ================================
     */

    const usuarioAd = user?.sam;

    if (!usuarioAd) {
      throw new BadRequestException(
        'Não foi possível identificar o usuário autenticado.',
      );
    }

    /*
     * ================================
     * Busca parcela
     * ================================
     */

    const parcela = await this.prisma.parcelaFerias.findUnique({
      where: {
        id: parcelaId,
      },

      include: {
        SolicitacaoFerias: {
          include: {
            PeriodoAquisitivoFerias: {
              include: {
                UsuarioChat: {
                  select: {
                    id: true,
                    usuario: true,
                    nome: true,
                    email: true,
                    empresa: true,
                    departamento: true,
                    cargo: true,
                  },
                },
              },
            },
          },
        },

        DocumentoFerias: true,
      },
    });

    if (!parcela) {
      throw new BadRequestException('Parcela de férias não encontrada.');
    }

    const solicitacao = parcela.SolicitacaoFerias;

    const colaborador = solicitacao.PeriodoAquisitivoFerias.UsuarioChat;

    /*
     * ================================
     * Valida titularidade
     * ================================
     */

    const usuarioSolicitacao = String(colaborador.usuario || '')
      .trim()
      .toLowerCase();

    const usuarioAutenticado = String(usuarioAd).trim().toLowerCase();

    if (usuarioSolicitacao !== usuarioAutenticado) {
      throw new ForbiddenException(
        'Somente o colaborador responsável pelas férias pode enviar o documento assinado.',
      );
    }

    /*
     * ================================
     * Valida status
     * ================================
     */

    if (parcela.status !== 'DOCUMENTO_DISPONIVEL') {
      throw new BadRequestException(
        'O documento assinado só pode ser enviado quando o documento de férias estiver disponível.',
      );
    }

    /*
     * ================================
     * Confirma documento original
     * ================================
     */

    const documentoOriginal = parcela.DocumentoFerias.find(
      (documento) => documento.tipoDocumento === 'AVISO_FERIAS',
    );

    if (!documentoOriginal) {
      throw new BadRequestException(
        'O documento original de férias não foi encontrado.',
      );
    }

    /*
     * ================================
     * Evita duplicidade
     * ================================
     */

    const documentoAssinadoExistente = parcela.DocumentoFerias.find(
      (documento) => documento.tipoDocumento === 'AVISO_FERIAS_ASSINADO',
    );

    if (documentoAssinadoExistente) {
      throw new BadRequestException(
        'Já existe um documento assinado para esta parcela.',
      );
    }

    /*
     * ================================
     * Prepara arquivo
     * ================================
     */

    const nomeArquivo = `${randomUUID()}.pdf`;

    const pastaRelativa = join('downloads', 'ferias', 'documentos');

    const pastaDestino = join(process.cwd(), pastaRelativa);

    const caminhoArquivo = join(pastaDestino, nomeArquivo);

    const arquivoUrl = `/downloads/ferias/documentos/${nomeArquivo}`;

    const assinadoEm = new Date();

    /*
     * ================================
     * Salva arquivo no servidor
     * ================================
     */

    await mkdir(pastaDestino, {
      recursive: true,
    });

    try {
      await writeFile(caminhoArquivo, arquivo.buffer, { flag: 'wx' });
    } catch (error) {
      console.error('Erro ao salvar documento assinado:', error);

      throw new InternalServerErrorException(
        'Não foi possível salvar o documento assinado.',
      );
    }

    /*
     * ================================
     * Transaction
     * ================================
     */

    try {
      const documento = await this.prisma.$transaction(async (tx) => {
        /*
         * Verifica novamente o status
         * para evitar envios simultâneos.
         */

        const atualizacao = await tx.parcelaFerias.updateMany({
          where: {
            id: parcela.id,
            status: 'DOCUMENTO_DISPONIVEL',
            DocumentoFerias: {
              none: {
                tipoDocumento: 'AVISO_FERIAS_ASSINADO',
              },
            },
          },
          data: {
            status: 'DOCUMENTO_ASSINADO',
          },
        });

        if (atualizacao.count !== 1) {
          throw new BadRequestException(
            'Esta parcela já foi atualizada ou não permite mais o envio do documento assinado.',
          );
        }

        /*
         * Cria documento assinado
         */

        const novoDocumento = await tx.documentoFerias.create({
          data: {
            parcelaId: parcela.id,

            tipoDocumento: 'AVISO_FERIAS_ASSINADO',

            nomeArquivo: arquivo.originalname,

            arquivoUrl,

            mimeType: 'application/pdf',

            tamanho: arquivo.size,

            geradoAutomaticamente: false,

            assinadoEm,

            uploadedPorUsuario: usuarioAd,

            uploadedPorNome: user?.name ?? colaborador.nome,
          },
        });

        /*
         * Registra histórico
         */

        await tx.historicoSolicitacaoFerias.create({
          data: {
            solicitacaoId: solicitacao.id,

            tipoEvento: 'DOCUMENTO_ASSINADO',

            descricao:
              `Documento assinado enviado pelo colaborador ` +
              `para o período ${parcela.ordem}.`,

            statusAnterior: parcela.status,

            statusNovo: 'DOCUMENTO_ASSINADO',

            responsavelUsuario: usuarioAd,

            responsavelNome: user?.name ?? colaborador.nome,

            responsavelEmail: user?.mail ?? colaborador.email,

            ipAddress: ip,

            dadosAnteriores: {
              parcelaId: parcela.id,

              ordem: parcela.ordem,

              status: parcela.status,

              documentoOriginal: {
                id: documentoOriginal.id,
                nomeArquivo: documentoOriginal.nomeArquivo,
              },
            },

            dadosNovos: {
              parcelaId: parcela.id,

              ordem: parcela.ordem,

              status: 'DOCUMENTO_ASSINADO',

              documentoAssinado: {
                id: novoDocumento.id,

                nomeArquivo: novoDocumento.nomeArquivo,

                tipoDocumento: novoDocumento.tipoDocumento,

                arquivoUrl: novoDocumento.arquivoUrl,

                assinadoEm: novoDocumento.assinadoEm,
              },
            },
          },
        });

        return novoDocumento;
      });

      return {
        message: 'Documento assinado enviado com sucesso.',

        documento,
      };
    } catch (error) {
      /*
       * Remove o arquivo caso
       * a transaction falhe.
       */

      try {
        await unlink(caminhoArquivo);
      } catch (unlinkError) {
        console.error('Erro ao remover arquivo após falha:', unlinkError);
      }

      throw error;
    }
  }
}
