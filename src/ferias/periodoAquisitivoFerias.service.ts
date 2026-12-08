import { PrismaService } from '@/prisma/prisma.service';
import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { StatusPeriodoAquisitivoFerias } from '../../generated/prisma/enums';
import { cicloAquisitivo } from './afastamentoFerias.utils';

@Injectable()
export class PeriodoAquisitivoFeriasService {
  constructor(private readonly prisma: PrismaService) {}

  private adicionarAnos(data: Date, anos: number) {
    const novaData = new Date(data);

    novaData.setUTCFullYear(novaData.getUTCFullYear() + anos);

    return novaData;
  }

  private adicionarDias(data: Date, dias: number) {
    const novaData = new Date(data);

    novaData.setUTCDate(novaData.getUTCDate() + dias);

    return novaData;
  }

  private inicioDoDiaUtc(data: Date) {
    return new Date(
      Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), data.getUTCDate()),
    );
  }

  async gerarPeriodosAquisitivos() {
    const usuarios = await this.prisma.usuarioChat.findMany({
      where: {
        ativo: true,
        afastamentosFerias: { none: { dataRetorno: null } },
        PeriodoAquisitivoFerias: { none: { status: 'AFASTADO' } },

        dataAdmissao: {
          not: null,
        },
      },

      select: {
        id: true,
        nome: true,
        usuario: true,
        ativo: true,
        dataAdmissao: true,
        dataBaseFerias: true,
        dataDemissao: true,
        tipoContratacao: true,
      },
    });

    let criados = 0;
    let atualizados = 0;
    let ignorados = 0;
    let existentes = 0;

    const hoje = this.inicioDoDiaUtc(new Date());

    const inicioModulo = new Date(Date.UTC(2027, 0, 1));

    const anoMaximoAquisicao = Math.max(2027, hoje.getUTCFullYear() + 1);

    for (const usuario of usuarios) {
      if (!usuario.dataAdmissao) {
        ignorados++;
        continue;
      }

      const dataAdmissao = this.inicioDoDiaUtc(usuario.dataAdmissao);

      const dataDemissao = usuario.dataDemissao
        ? this.inicioDoDiaUtc(usuario.dataDemissao)
        : null;

      let dataInicioAquisitivo = usuario.dataBaseFerias
        ? this.inicioDoDiaUtc(usuario.dataBaseFerias)
        : dataAdmissao;

      while (true) {
        const cicloReiniciado = usuario.dataBaseFerias
          ? cicloAquisitivo(dataInicioAquisitivo)
          : null;
        const dataFimAquisitivo =
          cicloReiniciado?.dataFimAquisitivo ??
          this.adicionarDias(this.adicionarAnos(dataInicioAquisitivo, 1), -1);

        const anoVigencia = dataFimAquisitivo.getUTCFullYear();

        if (anoVigencia > anoMaximoAquisicao) {
          break;
        }

        if (dataDemissao && dataInicioAquisitivo >= dataDemissao) {
          break;
        }

        const dataDisponibilidade = this.adicionarDias(dataFimAquisitivo, 1);

        const dataLimiteConcessivo =
          cicloReiniciado?.dataLimiteConcessivo ??
          this.adicionarDias(this.adicionarAnos(dataDisponibilidade, 1), -1);

        if (dataLimiteConcessivo < inicioModulo) {
          ignorados++;

          dataInicioAquisitivo = this.adicionarDias(dataFimAquisitivo, 1);

          continue;
        }

        const statusCalculado =
          hoje >= dataDisponibilidade ? 'DISPONIVEL' : 'EM_AQUISICAO';

        const existente = await this.prisma.periodoAquisitivoFerias.findUnique({
          where: {
            usuarioId_dataInicioAquisitivo: {
              usuarioId: usuario.id,

              dataInicioAquisitivo,
            },
          },
        });

        if (existente) {
          if (
            existente.status === 'EM_AQUISICAO' &&
            hoje > this.inicioDoDiaUtc(existente.dataFimAquisitivo)
          ) {
            const alteracao =
              await this.prisma.periodoAquisitivoFerias.updateMany({
                where: {
                  id: existente.id,
                  status: 'EM_AQUISICAO',
                  dataFimAquisitivo: { lt: hoje },
                },

                data: {
                  status: 'DISPONIVEL',
                },
              });

            atualizados += alteracao.count;
          }

          existentes++;
        } else {
          await this.prisma.periodoAquisitivoFerias.create({
            data: {
              usuarioId: usuario.id,

              anoVigencia,

              dataInicioAquisitivo,

              dataFimAquisitivo,

              dataLimiteConcessivo,

              quantidadeDiasDireito: 30,

              diasUtilizados: 0,

              diasVendidos: 0,

              status: statusCalculado,
            },
          });

          criados++;
        }

        dataInicioAquisitivo = this.adicionarDias(dataFimAquisitivo, 1);
      }
    }

    return {
      usuariosEncontrados: usuarios.length,

      criados,
      atualizados,
      existentes,
      ignorados,
    };
  }

  async findDisponiveis(user: any) {
    const usuarioAd = String(user?.sam || '')
      .trim()
      .toLowerCase();

    if (!usuarioAd) {
      throw new BadRequestException(
        'Não foi possível identificar o usuário autenticado.',
      );
    }

    const usuario = await this.prisma.usuarioChat.findFirst({
      where: {
        usuario: {
          equals: usuarioAd,

          mode: 'insensitive',
        },

        ativo: true,
      },

      select: {
        id: true,
        nome: true,
        usuario: true,
        cargo: true,
        empresa: true,
        tipoContratacao: true,
      },
    });

    if (!usuario) {
      throw new BadRequestException(
        'Usuário não encontrado no cadastro interno.',
      );
    }

    const periodos = await this.prisma.periodoAquisitivoFerias.findMany({
      where: {
        usuarioId: usuario.id,
        UsuarioChat: {
          afastamentosFerias: { none: { dataRetorno: null } },
          PeriodoAquisitivoFerias: { none: { status: 'AFASTADO' } },
        },

        status: 'DISPONIVEL',
      },

      orderBy: {
        anoVigencia: 'asc',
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
      },
    });

    return {
      usuario,

      result: periodos,

      total: periodos.length,
    };
  }

  private filtroEquipe(body: any, user: any) {
    const gestorSam = String(user?.sam ?? '')
      .trim()
      .toLowerCase();

    if (!gestorSam) {
      throw new BadRequestException(
        'Não foi possível identificar o usuário autenticado.',
      );
    }

    const pesquisa = String(body?.pesquisa ?? '').trim();
    const empresa = String(body?.empresa ?? '').trim();
    const departamento = String(body?.departamento ?? '').trim();
    const status = String(body?.status ?? '').trim();
    const ano = String(body?.anoVigencia ?? '').trim();
    if (
      status &&
      !Object.values(StatusPeriodoAquisitivoFerias).includes(
        status as StatusPeriodoAquisitivoFerias,
      )
    ) {
      throw new BadRequestException('Status do período inválido.');
    }
    if (
      ano &&
      (!/^\d{4}$/.test(ano) || Number(ano) < 1900 || Number(ano) > 9999)
    ) {
      throw new BadRequestException('Ano de vigência inválido.');
    }
    const where: Prisma.PeriodoAquisitivoFeriasWhereInput = {
      ...(status ? { status: status as StatusPeriodoAquisitivoFerias } : {}),
      ...(ano ? { anoVigencia: Number(ano) } : {}),
      UsuarioChat: {
        is: {
          ativo: true,
          ...(empresa
            ? { empresa: { equals: empresa, mode: 'insensitive' as const } }
            : {}),
          ...(departamento
            ? {
                departamento: {
                  equals: departamento,
                  mode: 'insensitive' as const,
                },
              }
            : {}),

          gestorUsuario: {
            equals: gestorSam,
            mode: 'insensitive',
          },

          ...(pesquisa
            ? {
                nome: {
                  contains: pesquisa,
                  mode: 'insensitive',
                },
              }
            : {}),
        },
      },
    };
    return {
      gestorSam,
      pesquisa,
      where,
      filtros: { pesquisa, empresa, departamento, status, anoVigencia: ano },
    };
  }

  async opcoesFiltrosEquipe(user: any) {
    const { where } = this.filtroEquipe({}, user);
    const periodos = await this.prisma.periodoAquisitivoFerias.findMany({
      where,
      distinct: ['usuarioId', 'anoVigencia'],
      select: {
        anoVigencia: true,
        UsuarioChat: { select: { empresa: true, departamento: true } },
      },
    });
    const unicos = (valores: (string | null)[]) =>
      [...new Set(valores.filter((v): v is string => !!v?.trim()))].sort(
        (a, b) => a.localeCompare(b, 'pt-BR'),
      );
    return {
      empresas: unicos(periodos.map((p) => p.UsuarioChat.empresa)),
      departamentos: unicos(periodos.map((p) => p.UsuarioChat.departamento)),
      anosVigencia: [...new Set(periodos.map((p) => p.anoVigencia))].sort(
        (a, b) => b - a,
      ),
    };
  }

  async relatorioEquipe(body: any, user: any) {
    const { gestorSam, pesquisa, where, filtros } = this.filtroEquipe(
      body,
      user,
    );
    const data = await this.prisma.$transaction(
      async (tx) => {
        const total = await tx.periodoAquisitivoFerias.count({ where });
        if (total > 10000)
          throw new BadRequestException(
            'O relatório excede 10.000 períodos. Refine a pesquisa para exportar.',
          );
        return tx.periodoAquisitivoFerias.findMany({
          where,
          orderBy: [
            { UsuarioChat: { nome: 'asc' } },
            { anoVigencia: 'desc' },
            { id: 'asc' },
          ],
          select: {
            id: true,
            usuarioId: true,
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
                dataAdmissao: true,
              },
            },
          },
        });
      },
      { isolationLevel: 'RepeatableRead', timeout: 30000 },
    );
    return {
      data,
      emitidoEm: new Date().toISOString(),
      gestor: {
        usuario: gestorSam,
        nome:
          typeof user?.name === 'string' && user.name.trim()
            ? user.name.trim()
            : gestorSam,
      },
      pesquisa,
      filtros,
      totalPeriodos: data.length,
      totalColaboradores: new Set(data.map((p) => p.usuarioId)).size,
    };
  }

  async findByFilterEquipe(body: any, user: any) {
    const { where } = this.filtroEquipe(body, user);
    const page = Number(body?.page ?? 1);
    const limit = Number(body?.limit ?? 10);
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new BadRequestException(
        'Paginação inválida. Informe page >= 1 e limit entre 1 e 100.',
      );
    }
    const skip = (page - 1) * limit;

    const [total, periodos] = await this.prisma.$transaction([
      this.prisma.periodoAquisitivoFerias.count({
        where,
      }),

      this.prisma.periodoAquisitivoFerias.findMany({
        where,

        skip,
        take: limit,

        orderBy: [
          {
            UsuarioChat: {
              nome: 'asc',
            },
          },
          {
            anoVigencia: 'desc',
          },
          {
            id: 'asc',
          },
        ],

        select: {
          id: true,
          usuarioId: true,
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
              id: true,
              nome: true,
              usuario: true,
              cargo: true,
              empresa: true,
              tipoContratacao: true,
              dataAdmissao: true,
            },
          },
        },
      }),
    ]);

    return {
      data: periodos,

      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
