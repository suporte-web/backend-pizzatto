import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PdiTransacaoService } from './pdi-transacao.service';
import { instrumentos, texto, uuid } from './pdi-regras';
import { calcularResultado, prepararRespostas } from './pdi-resultados';
import { Prisma } from '../../generated/prisma/client';

@Injectable()
export class PdiAvaliacoesService {
  constructor(private readonly transacao: PdiTransacaoService) {}

  async responder(
    id: string,
    avaliacaoId: string,
    body: any,
    user: any,
    previa = false,
  ) {
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        const avaliacao = await tx.pdiAvaliacao.findFirst({
          where: { id: avaliacaoId, pdiId: id },
          include: {
            questionario: {
              include: { perguntas: { include: { alternativas: true } } },
            },
          },
        });
        if (!avaliacao)
          throw new NotFoundException('Avaliação não encontrada neste PDI.');
        const numero = avaliacao.momento === 'INICIAL' ? 3 : 7;
        this.transacao.exigirEtapa(plano, actor, gestor, [numero], 'GESTOR');
        if (avaliacao.status !== 'RASCUNHO')
          throw new ConflictException('Esta avaliação já foi concluída.');
        if (
          typeof body?.concluir !== 'boolean' ||
          !Array.isArray(body?.respostas) ||
          body.respostas.length > 100
        )
          throw new BadRequestException('Respostas inválidas.');
        const respostas = prepararRespostas(
          avaliacao.questionario,
          body.respostas,
          body.concluir,
        );
        const resultado = calcularResultado(
          avaliacao.questionario,
          respostas,
          body.concluir,
        );
        if (previa) return { resultado };
        await tx.pdiResposta.deleteMany({ where: { avaliacaoId } });
        if (respostas.length)
          await tx.pdiResposta.createMany({
            data: respostas.map((r) => ({
              ...r,
              avaliacaoId,
              questionarioId: avaliacao.questionarioId,
              registradoPorUsuario: actor.sam,
            })),
          });
        const concluidaEm = new Date();
        const registro = body.concluir
          ? await tx.pdiRegistroAvaliacao.create({
              data: {
                colaboradorId: plano.colaboradorId,
                questionarioId: avaliacao.questionarioId,
                tipo: avaliacao.tipo,
                respostas,
                ...(resultado ? { resultado } : {}),
                observacoes:
                  texto(body?.observacoes, 'Observações', false) || null,
                registradoPorUsuario: actor.sam,
                concluidaEm,
              },
            })
          : null;
        await tx.pdiAvaliacao.update({
          where: { id: avaliacaoId },
          data: {
            observacoes: texto(body?.observacoes, 'Observações', false) || null,
            responsavelUsuario: actor.sam,
            ...(resultado ? { resultado } : {}),
            ...(body.concluir
              ? {
                  status: 'CONCLUIDA',
                  concluidaEm,
                  ...(avaliacao.momento === 'INICIAL'
                    ? { registroOrigemId: registro!.id }
                    : {}),
                }
              : {}),
          },
        });
        await this.transacao.historico(
          tx,
          id,
          actor,
          body.concluir ? 'AVALIACAO_CONCLUIDA' : 'AVALIACAO_RASCUNHO',
          body.concluir
            ? 'Avaliação concluída pelo gestor.'
            : 'Rascunho da avaliação salvo.',
          { avaliacaoId, tipo: avaliacao.tipo, momento: avaliacao.momento },
        );
        if (body.concluir) {
          const concluidas = await tx.pdiAvaliacao.count({
            where: {
              pdiId: id,
              momento: avaliacao.momento,
              status: 'CONCLUIDA',
            },
          });
          if (concluidas === instrumentos(plano.modalidade).length) {
            await this.transacao.avancar(tx, plano, numero, actor);
            if (numero === 7 && plano.modalidade === 'TECNICO_CARGO_ATUAL') {
              await tx.pdiPlano.update({
                where: { id },
                data: {
                  status: 'CONCLUIDO',
                  encerradoEm: new Date(),
                  motivoEncerramento:
                    'Ciclo técnico concluído com reaplicação das avaliações pelo gestor.',
                },
              });
              await this.transacao.historico(
                tx,
                id,
                actor,
                'ENCERRAMENTO',
                'PDI técnico concluído após a reaplicação das avaliações.',
              );
            }
          }
        }
        return {
          message: body.concluir ? 'Avaliação concluída.' : 'Rascunho salvo.',
          resultado,
        };
      },
    );
  }

  async vincularRealizada(
    id: string,
    avaliacaoId: string,
    body: any,
    user: any,
  ) {
    const registroId = uuid(body?.registroId, 'Avaliação realizada');
    return this.transacao.executar(
      id,
      user,
      async (tx, plano, actor, gestor) => {
        this.transacao.exigirEtapa(plano, actor, gestor, [3], 'GESTOR');
        const avaliacao = await tx.pdiAvaliacao.findFirst({
          where: { id: avaliacaoId, pdiId: id },
        });
        if (!avaliacao || avaliacao.momento !== 'INICIAL')
          throw new NotFoundException('Avaliação inicial não encontrada.');
        if (avaliacao.status !== 'RASCUNHO')
          throw new ConflictException('Esta avaliação já foi concluída.');
        const registro = await tx.pdiRegistroAvaliacao.findFirst({
          where: {
            id: registroId,
            colaboradorId: plano.colaboradorId,
            tipo: avaliacao.tipo,
          },
          include: {
            questionario: {
              include: { perguntas: { include: { alternativas: true } } },
            },
          },
        });
        if (!registro)
          throw new BadRequestException(
            'Selecione uma avaliação realizada deste colaborador e do mesmo tipo.',
          );
        const respostas = prepararRespostas(
          registro.questionario,
          registro.respostas,
          true,
        );
        await tx.pdiResposta.deleteMany({ where: { avaliacaoId } });
        // Primeiro muda a referência no rascunho; só conclui depois de copiar as respostas.
        await tx.pdiAvaliacao.update({
          where: { id: avaliacaoId },
          data: { questionarioId: registro.questionarioId },
        });
        if (respostas.length)
          await tx.pdiResposta.createMany({
            data: respostas.map((r) => ({
              ...r,
              avaliacaoId,
              questionarioId: registro.questionarioId,
              registradoPorUsuario: registro.registradoPorUsuario,
            })),
          });
        await tx.pdiAvaliacao.update({
          where: { id: avaliacaoId },
          data: {
            registroOrigemId: registro.id,
            status: 'CONCLUIDA',
            concluidaEm: registro.concluidaEm,
            responsavelUsuario: registro.registradoPorUsuario,
            observacoes: registro.observacoes,
            // Preserva o resultado original da aplicação, inclusive seu método/versão.
            resultado:
              registro.resultado === null ? Prisma.DbNull : registro.resultado,
          },
        });
        await this.transacao.historico(
          tx,
          id,
          actor,
          'AVALIACAO_REALIZADA_VINCULADA',
          'Gestor selecionou uma avaliação já realizada.',
          {
            avaliacaoId,
            registroId,
            questionarioId: registro.questionarioId,
            versao: registro.questionario.versao,
            concluidaEm: registro.concluidaEm.toISOString(),
          },
        );
        const concluidas = await tx.pdiAvaliacao.count({
          where: { pdiId: id, momento: 'INICIAL', status: 'CONCLUIDA' },
        });
        if (concluidas === instrumentos(plano.modalidade).length)
          await this.transacao.avancar(tx, plano, 3, actor);
        return {
          message:
            'Avaliação vinculada com sua versão, respostas e data original.',
        };
      },
    );
  }
}
