import { BadRequestException } from '@nestjs/common';
import { calcularResultadoApl } from './pdi-apl';
import { uuid, validarResposta } from './pdi-regras';

export function prepararRespostas(
  questionario: any,
  recebidas: unknown,
  concluir: boolean,
) {
  if (!Array.isArray(recebidas) || recebidas.length > 100)
    throw new BadRequestException('Respostas inválidas.');
  const perguntas = new Map<string, any>(
    questionario.perguntas.map((p: any) => [p.id, p]),
  );
  const valores = new Map<string, unknown>();
  for (const r of recebidas) {
    const id = uuid(r?.perguntaId, 'Pergunta');
    if (!perguntas.has(id) || valores.has(id))
      throw new BadRequestException(
        'Pergunta inválida ou repetida nesta avaliação.',
      );
    valores.set(id, r.valor);
  }
  return [...perguntas.values()].flatMap((p) => {
    const value = valores.get(p.id);
    const vazio =
      value === undefined ||
      value === null ||
      value === '' ||
      (Array.isArray(value) && !value.length);
    if (!concluir && vazio) return [];
    const valor = validarResposta(p, value);
    return valor === undefined
      ? []
      : [{ perguntaId: p.id as string, valor: valor as any }];
  });
}

export function calcularResultadoFeedback(
  questionario: any,
  respostas: Map<string, unknown>,
  completo: boolean,
) {
  if (questionario.tipo !== 'FEEDBACK') return null;
  // Perguntas abertas e notas opcionais não respondidas não entram no denominador.
  const pontuadas = questionario.perguntas.filter(
    (p: any) =>
      p.tipo === 'ESCALA' &&
      p.configuracao?.min === 1 &&
      p.configuracao?.max === 5,
  );
  if (!pontuadas.length) return null;
  const questoes = pontuadas.flatMap((p: any) => {
    const valor = respostas.get(p.id);
    return typeof valor === 'number'
      ? [{ perguntaId: p.id, numero: p.ordem, nota: valor }]
      : [];
  });
  const pontos = questoes.reduce((s: number, q: any) => s + q.nota, 0);
  return {
    tipo: 'FEEDBACK',
    metodo: 'MEDIA_FEEDBACK_V1',
    versaoCalculo: 1,
    questionarioId: questionario.id,
    versaoQuestionario: questionario.versao,
    completo,
    pontos,
    respondidas: questoes.length,
    totalPontuadas: pontuadas.length,
    minimo: 1,
    maximo: 5,
    media: questoes.length ? pontos / questoes.length : null,
    questoes,
  };
}

export function calcularResultado(
  questionario: any,
  respostas: { perguntaId: string; valor: unknown }[],
  concluir: boolean,
) {
  const valores = new Map(respostas.map((r) => [r.perguntaId, r.valor]));
  return (
    calcularResultadoApl(questionario, valores, concluir) ||
    calcularResultadoFeedback(questionario, valores, concluir)
  );
}
