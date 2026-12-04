import { BadRequestException } from '@nestjs/common';

export const APL_METODO = 'APL_16_V1';
export const APL_EIXOS = [
  { codigo: 'DECISAO', nome: 'Tomada de Decisão', inicio: 1, fim: 4 },
  {
    codigo: 'MATURIDADE',
    nome: 'Maturidade e Posicionamento de Liderança',
    inicio: 5,
    fim: 8,
  },
  { codigo: 'PESSOAS', nome: 'Desenvolvimento de Pessoas', inicio: 9, fim: 12 },
  { codigo: 'EMOCIONAL', nome: 'Inteligência Emocional', inicio: 13, fim: 16 },
] as const;
export const APL_MATRIZ = [
  [2, 4, 3, 1],
  [2, 1, 3, 4],
  [4, 2, 1, 3],
  [2, 3, 4, 1],
  [2, 1, 3, 4],
  [1, 4, 2, 3],
  [4, 2, 1, 3],
  [2, 1, 4, 3],
  [1, 2, 3, 4],
  [4, 2, 1, 3],
  [1, 4, 2, 3],
  [2, 3, 4, 1],
  [1, 2, 3, 4],
  [4, 2, 3, 1],
  [1, 2, 4, 3],
  [1, 4, 2, 3],
];
export const APL_FAIXAS = [
  { minimo: 3.5, rotulo: 'Forte', intervalo: '3,50 a 4,00' },
  { minimo: 2.75, rotulo: 'Adequado', intervalo: '2,75 a 3,49' },
  { minimo: 2, rotulo: 'Em desenvolvimento', intervalo: '2,00 a 2,74' },
  {
    minimo: 1,
    rotulo: 'Prioridade de desenvolvimento',
    intervalo: '1,00 a 1,99',
  },
];
export const APL_CONFIG = {
  metodo: APL_METODO,
  versaoCalculo: 1,
  eixos: APL_EIXOS,
  matriz: APL_MATRIZ,
  faixas: APL_FAIXAS,
};

export function temPontuacaoApl(questionario: any) {
  return (
    questionario?.tipo === 'APL' &&
    questionario.configuracao?.pontuacao?.metodo === APL_METODO
  );
}

export function validarModeloApl(perguntas: any[], exigirCompleto = true) {
  if (perguntas.length > 16 || (exigirCompleto && perguntas.length !== 16))
    throw new BadRequestException(
      'A pontuação APL exige exatamente 16 questões.',
    );
  const numeros = new Set<number>();
  for (const p of perguntas) {
    const numero = p.configuracao?.numero;
    if (
      !Number.isInteger(numero) ||
      numero < 1 ||
      numero > 16 ||
      numeros.has(numero)
    )
      throw new BadRequestException(
        'Numere as questões APL de 1 a 16, sem repetições.',
      );
    numeros.add(numero);
    const eixo = APL_EIXOS.find((e) => numero >= e.inicio && numero <= e.fim)!;
    if (p.configuracao.eixo !== eixo.codigo)
      throw new BadRequestException(
        `Questão ${numero}: eixo incompatível com a matriz APL.`,
      );
    if (
      p.tipo !== 'SELECAO_UNICA' ||
      !p.obrigatoria ||
      p.alternativas.length !== 4
    )
      throw new BadRequestException(
        `Questão ${numero}: use escolha única, obrigatória, com quatro alternativas.`,
      );
    const codigos = p.alternativas.map((a: any) => a.valor?.codigo);
    const pontos = p.alternativas.map((a: any) => a.valor?.pontos);
    if (
      new Set(codigos).size !== 4 ||
      codigos.some((c: unknown) => !['A', 'B', 'C', 'D'].includes(c as string))
    )
      throw new BadRequestException(
        `Questão ${numero}: identifique as alternativas A, B, C e D.`,
      );
    if (
      pontos.some(
        (n: unknown) =>
          typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 4,
      ) ||
      new Set(pontos).size !== 4
    )
      throw new BadRequestException(
        `Questão ${numero}: distribua os valores 1, 2, 3 e 4 entre as alternativas.`,
      );
  }
}

export function calcularResultadoApl(
  questionario: any,
  respostas: Map<string, unknown>,
  exigirCompleto = false,
) {
  if (!temPontuacaoApl(questionario)) return null;
  validarModeloApl(questionario.perguntas);
  const faixas = questionario.configuracao.pontuacao.faixas;
  // Os limites e a linguagem ficam congelados na versão publicada.
  if (
    !Array.isArray(faixas) ||
    faixas.length !== 4 ||
    faixas.some(
      (f, i) =>
        f.minimo !== APL_FAIXAS[i].minimo ||
        typeof f.rotulo !== 'string' ||
        !f.rotulo.trim(),
    )
  )
    throw new BadRequestException(
      'Faixas de interpretação APL inválidas nesta versão.',
    );
  const interpretar = (media: number) =>
    faixas.find((f) => media >= f.minimo)!.rotulo as string;
  const questoes = [...questionario.perguntas]
    .sort((a, b) => a.configuracao.numero - b.configuracao.numero)
    .flatMap((p) => {
      const valor = respostas.get(p.id);
      if (valor === undefined || valor === null || valor === '') return [];
      const alternativa = p.alternativas.find((a: any) => a.id === valor);
      if (!alternativa)
        throw new BadRequestException(
          `Questão ${p.configuracao.numero}: alternativa inválida.`,
        );
      return [
        {
          numero: p.configuracao.numero as number,
          eixo: p.configuracao.eixo as string,
          perguntaId: p.id as string,
          alternativaId: alternativa.id as string,
          alternativa: alternativa.valor.codigo as string,
          pontos: alternativa.valor.pontos as number,
        },
      ];
    });
  const completo = questoes.length === 16;
  if (exigirCompleto && !completo)
    throw new BadRequestException(
      'Responda às 16 questões para concluir a APL.',
    );
  const pontos = questoes.reduce((sum, q) => sum + q.pontos, 0);
  const eixos = APL_EIXOS.map((eixo) => {
    const respondidas = questoes.filter((q) => q.eixo === eixo.codigo);
    const pontos = respondidas.reduce((sum, q) => sum + q.pontos, 0);
    const media = respondidas.length === 4 ? pontos / 4 : null;
    return {
      ...eixo,
      respondidas: respondidas.length,
      pontos,
      maximo: 16,
      media,
      interpretacao: media === null ? null : interpretar(media),
    };
  });
  return {
    tipo: 'APL',
    metodo: APL_METODO,
    versaoCalculo: 1,
    questionarioId: questionario.id as string,
    versaoQuestionario: questionario.versao as number,
    completo,
    respondidas: questoes.length,
    totalQuestoes: 16,
    pontos,
    maximo: 64,
    media: completo ? pontos / 16 : null,
    interpretacao: completo ? interpretar(pontos / 16) : null,
    eixos,
    questoes,
    faixas,
  };
}
