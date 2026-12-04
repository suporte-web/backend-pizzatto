import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { calcularResultado, prepararRespostas } from './pdi-resultados';

const modelo = () => {
  const q = JSON.parse(
    readFileSync(join(__dirname, 'questionarios-base/feedback.json'), 'utf8'),
  ).questionario;
  return {
    ...q,
    id: randomUUID(),
    versao: 1,
    perguntas: q.perguntas.map((p: any) => ({
      ...p,
      id: randomUUID(),
      alternativas: [],
    })),
  };
};
const preencher = (q: any, nota: number, incluirOpcional = true) =>
  q.perguntas
    .filter((p: any) => incluirOpcional || p.obrigatoria)
    .map((p: any) => ({
      perguntaId: p.id,
      valor:
        p.tipo === 'ESCALA' ? nota : 'Exemplo observado e ações para melhoria.',
    }));

describe('Resultado de Feedback e respostas centralizadas', () => {
  it.each([1, 2, 3, 4, 5])(
    'calcula média %s com as dez perguntas pontuadas do PDF',
    (nota) => {
      const q = modelo();
      const r = calcularResultado(
        q,
        prepararRespostas(q, preencher(q, nota), true),
        true,
      )!;
      expect(r).toMatchObject({
        tipo: 'FEEDBACK',
        pontos: nota * 10,
        media: nota,
        respondidas: 10,
        totalPontuadas: 10,
        completo: true,
      });
    },
  );
  it('não transforma nota opcional em branco em zero nem conta as respostas abertas', () => {
    const q = modelo();
    const respostas = prepararRespostas(q, preencher(q, 5, false), true);
    const r = calcularResultado(q, respostas, true)!;
    expect(r).toMatchObject({
      pontos: 45,
      media: 5,
      respondidas: 9,
      totalPontuadas: 10,
    });
  });
  it('usa a soma dividida pela quantidade respondida, sem arredondar no cálculo', () => {
    const q = modelo();
    const respostas = preencher(q, 4, false);
    respostas[0].valor = 5;
    expect(
      calcularResultado(q, prepararRespostas(q, respostas, true), true)!.media,
    ).toBe(37 / 9);
  });
  it('prévia vazia não cria média e conclusão exige os campos obrigatórios', () => {
    const q = modelo();
    expect(
      calcularResultado(q, prepararRespostas(q, [], false), false),
    ).toMatchObject({ pontos: 0, media: null, completo: false });
    expect(() => prepararRespostas(q, [], true)).toThrow(BadRequestException);
  });
  it.each([0, 6, 1.5, '5', NaN, Infinity])(
    'recusa nota fora da escala ou inválida: %s',
    (nota) => {
      const q = modelo();
      const respostas = preencher(q, 3);
      respostas[0].valor = nota;
      expect(() => prepararRespostas(q, respostas, true)).toThrow(
        BadRequestException,
      );
    },
  );
  it('recusa pergunta estrangeira, repetida e identificador inválido', () => {
    const q = modelo();
    const respostas = preencher(q, 3);
    expect(() =>
      prepararRespostas(q, [...respostas, respostas[0]], true),
    ).toThrow(BadRequestException);
    expect(() =>
      prepararRespostas(q, [{ perguntaId: randomUUID(), valor: 3 }], false),
    ).toThrow(BadRequestException);
    expect(() =>
      prepararRespostas(q, [{ perguntaId: 'inválido', valor: 3 }], false),
    ).toThrow(BadRequestException);
  });
  it.each(['DISC', 'CULTURAL'])(
    'preserva %s como perguntas e respostas, sem resultado numérico',
    (tipo) => {
      expect(calcularResultado({ tipo }, [], true)).toBeNull();
    },
  );
});
