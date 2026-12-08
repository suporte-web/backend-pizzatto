import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  cicloAquisitivo,
  dataAfastamento,
  diasAfastamento,
  hojeAfastamento,
  TERMINAIS_AFASTAMENTO,
} from './afastamentoFerias.utils';

@Injectable()
export class AfastamentoFeriasService {
  constructor(private readonly prisma: PrismaService) {}

  async registrar(periodoId: string, body: any, user: any, ip: string) {
    const roles = Array.isArray(user?.roles) ? user.roles : [];
    if (
      !['DEPARTAMENTO_PESSOAL', 'DESENVOLVIMENTO'].some((r) =>
        roles.includes(r),
      )
    )
      throw new ForbiddenException(
        'Acesso restrito ao Departamento Pessoal e Desenvolvimento.',
      );
    if (!user.sam)
      throw new ForbiddenException('Usuário autenticado não identificado.');
    if (
      !body ||
      Object.keys(body).some(
        (k) =>
          ![
            'dataInicio',
            'dataRetorno',
            'afastamentoId',
            'updatedAt',
            'motivoAlteracao',
          ].includes(k),
      )
    )
      throw new BadRequestException('Campos de afastamento inválidos.');
    const motivo =
      typeof body.motivoAlteracao === 'string'
        ? body.motivoAlteracao.trim()
        : '';
    if (motivo.length < 5 || motivo.length > 1000)
      throw new BadRequestException(
        'Informe a justificativa, entre 5 e 1000 caracteres.',
      );
    const versao = new Date(
      typeof body.updatedAt === 'string' ? body.updatedAt : '',
    );
    if (Number.isNaN(+versao))
      throw new BadRequestException(
        'Recarregue os dados antes de registrar o afastamento.',
      );
    const inicio = body.afastamentoId ? null : dataAfastamento(body.dataInicio);
    const retorno = body.dataRetorno ? dataAfastamento(body.dataRetorno) : null;
    const hoje = hojeAfastamento();
    if ((inicio && inicio > hoje) || (retorno && retorno > hoje))
      throw new BadRequestException(
        'Registre somente afastamento e retorno já ocorridos.',
      );
    if (body.afastamentoId && !retorno)
      throw new BadRequestException('Informe a data efetiva do retorno.');
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const selecionado = await tx.periodoAquisitivoFerias.findUnique({
            where: { id: periodoId },
          });
          if (!selecionado)
            throw new NotFoundException('Período não encontrado.');
          await tx.$queryRaw`SELECT "id" FROM "public"."UsuarioChat" WHERE "id" = ${selecionado.usuarioId}::uuid FOR UPDATE`;
          const usuario = await tx.usuarioChat.findUnique({
            where: { id: selecionado.usuarioId },
          });
          if (!usuario)
            throw new NotFoundException('Colaborador não encontrado.');
          const atual = await tx.periodoAquisitivoFerias.findUnique({
            where: { id: periodoId },
          });
          if (!atual || +atual.updatedAt !== +versao)
            throw new ConflictException(
              'Este período foi alterado. Recarregue antes de continuar.',
            );
          const anteriores = await tx.afastamentoFerias.findMany({
            where: { usuarioId: usuario.id },
            orderBy: { dataInicio: 'asc' },
          });
          let registro;
          if (body.afastamentoId) {
            const aberto = anteriores.find((a) => a.id === body.afastamentoId);
            if (!aberto || aberto.dataRetorno)
              throw new ConflictException(
                'O afastamento não está aberto para este colaborador.',
              );
            if (retorno! <= aberto.dataInicio)
              throw new BadRequestException(
                'O retorno deve ser posterior ao início do afastamento.',
              );
            registro = await tx.afastamentoFerias.update({
              where: { id: aberto.id },
              data: { dataRetorno: retorno, atualizadoPor: user.sam },
            });
          } else {
            const ultimo = anteriores.at(-1);
            if (ultimo && (!ultimo.dataRetorno || inicio! < ultimo.dataRetorno))
              throw new BadRequestException(
                'Já existe afastamento aberto ou sobreposto. Registre os intervalos em ordem cronológica.',
              );
            if (retorno && retorno <= inicio!)
              throw new BadRequestException(
                'O retorno deve ser posterior ao início do afastamento.',
              );
            if (usuario.dataAdmissao && inicio! < usuario.dataAdmissao)
              throw new BadRequestException(
                'O afastamento não pode ser anterior à admissão cadastrada.',
              );
            registro = await tx.afastamentoFerias.create({
              data: {
                usuarioId: usuario.id,
                dataInicio: inicio!,
                dataRetorno: retorno,
                criadoPor: user.sam,
                atualizadoPor: user.sam,
              },
            });
          }
          const afastamentos = body.afastamentoId
            ? anteriores.map((a) => (a.id === registro.id ? registro : a))
            : [...anteriores, registro];
          const periodos = await tx.periodoAquisitivoFerias.findMany({
            where: {
              usuarioId: usuario.id,
              status: { notIn: ['PERDIDO_AFASTAMENTO', 'SUBSTITUIDO'] },
            },
            orderBy: { dataInicioAquisitivo: 'asc' },
            include: {
              SolicitacaoFerias: {
                where: { status: { notIn: ['REPROVADO', 'CANCELADO'] } },
                select: { id: true },
              },
            },
          });
          const perda = retorno
            ? periodos.find(
                (p) =>
                  diasAfastamento(
                    p.dataInicioAquisitivo,
                    p.dataFimAquisitivo,
                    afastamentos,
                    hoje,
                  ) > 180,
              )
            : undefined;
          const alteracoes: unknown[] = [];
          let reiniciadoId: string | null = null;
          if (perda) {
            const afetados = periodos.filter(
              (p) => p.dataInicioAquisitivo >= perda.dataInicioAquisitivo,
            );
            if (
              afetados.some(
                (p) =>
                  p.SolicitacaoFerias.length ||
                  p.diasUtilizados ||
                  p.diasVendidos ||
                  p.status === 'CONCLUIDO',
              )
            )
              throw new BadRequestException(
                'A perda e o reinício atingem períodos com férias vinculadas, utilização ou conclusão. O DP precisa conferir e ajustar esses registros antes de aplicar o afastamento.',
              );
            for (const p of afetados) {
              const dados =
                p.id === perda.id
                  ? {
                      status: 'PERDIDO_AFASTAMENTO' as const,
                      diasAfastamentoPerda: diasAfastamento(
                        p.dataInicioAquisitivo,
                        p.dataFimAquisitivo,
                        afastamentos,
                        hoje,
                      ),
                      perdidoEm: new Date(),
                    }
                  : { status: 'SUBSTITUIDO' as const };
              await tx.periodoAquisitivoFerias.update({
                where: { id: p.id },
                data: { ...dados, updatedAt: new Date(Math.max(Date.now(), +p.updatedAt + 1)) },
              });
              alteracoes.push({ id: p.id, anterior: p, novo: dados });
            }
            await tx.usuarioChat.update({
              where: { id: usuario.id },
              data: { dataBaseFerias: retorno, updatedAt: new Date() },
            });
            let inicioCiclo = retorno!;
            for (let i = 0; ; i++) {
              const { proximoInicio, ...ciclo } = cicloAquisitivo(inicioCiclo);
              if (
                i > 0 &&
                ciclo.anoVigencia > Math.max(2027, hoje.getUTCFullYear() + 1)
              )
                break;
              const existente = await tx.periodoAquisitivoFerias.findUnique({
                where: {
                  usuarioId_dataInicioAquisitivo: {
                    usuarioId: usuario.id,
                    dataInicioAquisitivo: inicioCiclo,
                  },
                },
              });
              if (
                existente &&
                !TERMINAIS_AFASTAMENTO.includes(existente.status)
              )
                throw new ConflictException(
                  'Há um período na data de reinício que precisa de conferência.',
                );
              const dados = {
                updatedAt: new Date(Math.max(Date.now(), existente ? +existente.updatedAt + 1 : 0)),
                ...ciclo,
                quantidadeDiasDireito: perda.quantidadeDiasDireito,
                diasUtilizados: 0,
                diasVendidos: 0,
                status:
                  ciclo.dataFimAquisitivo >= hoje
                    ? ('EM_AQUISICAO' as const)
                    : ciclo.dataLimiteConcessivo < hoje
                      ? ('VENCIDO' as const)
                      : ('DISPONIVEL' as const),
                ...(i === 0
                  ? {
                      periodoAnteriorId: perda.id,
                      afastamentoReinicioId: registro.id,
                    }
                  : {}),
                alerta90EnviadoEm: null,
                alerta60EnviadoEm: null,
              };
              if (existente && existente.status !== 'SUBSTITUIDO')
                throw new ConflictException(
                  'Um período perdido não pode ser reutilizado.',
                );
              const novo = existente
                ? await tx.periodoAquisitivoFerias.update({
                    where: { id: existente.id },
                    data: dados,
                  })
                : await tx.periodoAquisitivoFerias.create({
                    data: { ...dados, usuarioId: usuario.id },
                  });
              if (i === 0) reiniciadoId = novo.id;
              alteracoes.push({
                id: novo.id,
                anterior: existente,
                novo: dados,
              });
              inicioCiclo = proximoInicio;
            }
          } else {
            for (const p of periodos) {
              if (
                !diasAfastamento(
                  p.dataInicioAquisitivo,
                  p.dataFimAquisitivo,
                  [registro],
                  hoje,
                )
              )
                continue;
              if (p.SolicitacaoFerias.length || p.status === 'CONCLUIDO')
                continue;
              const status = !retorno
                ? 'AFASTADO'
                : p.diasUtilizados + p.diasVendidos === p.quantidadeDiasDireito
                  ? 'CONCLUIDO'
                  : p.dataFimAquisitivo >= hoje
                    ? 'EM_AQUISICAO'
                    : p.dataLimiteConcessivo < hoje
                      ? 'VENCIDO'
                      : 'DISPONIVEL';
              await tx.periodoAquisitivoFerias.update({
                where: { id: p.id },
                data: { status, updatedAt: new Date(Math.max(Date.now(), +p.updatedAt + 1)) },
              });
              alteracoes.push({ id: p.id, anterior: p.status, novo: status });
            }
          }
          await tx.periodoAquisitivoFerias.update({
            where: { id: periodoId },
            data: {
              updatedAt: new Date(Math.max(Date.now(), +atual.updatedAt + 1)),
            },
          });
          await tx.audit_logs.create({
            data: {
              acao: JSON.stringify({
                acao: 'REGISTRO_AFASTAMENTO_FERIAS',
                usuarioId: usuario.id,
                afastamento: registro,
                anteriores,
                motivo,
                responsavel: user.sam,
                alteracoes,
                regra: 'MAIS_DE_180_DIAS_CORRIDOS_QUALQUER_AFASTAMENTO',
                reiniciadoId,
              }),
              entidade: user.name || user.sam,
              filialEntidade: user.company ?? null,
              ipAddress: ip,
            },
          });
          return {
            afastamento: registro,
            periodoReiniciadoId: reiniciadoId,
            periodoPerdidoId: perda?.id ?? null,
          };
        },
        { isolationLevel: 'Serializable', timeout: 30000 },
      );
    } catch (error) {
      if (['P2034', 'P2002'].includes((error as any)?.code))
        throw new ConflictException(
          'Houve alteração simultânea. Recarregue os dados e confira o registro antes de tentar novamente.',
        );
      throw error;
    }
  }
}
