import { BadRequestException } from '@nestjs/common';
import {
  APL_CONFIG,
  APL_EIXOS,
  APL_MATRIZ,
  calcularResultadoApl,
  validarModeloApl,
} from './pdi-apl';

const modelo = () => ({
  id: 'modelo',
  tipo: 'APL',
  versao: 2,
  configuracao: { pontuacao: JSON.parse(JSON.stringify(APL_CONFIG)) },
  perguntas: APL_MATRIZ.map((pesos, i) => ({
    id: `p${i + 1}`,
    tipo: 'SELECAO_UNICA',
    obrigatoria: true,
    configuracao: { numero: i + 1, eixo: APL_EIXOS[Math.floor(i / 4)].codigo },
    alternativas: pesos.map((pontos, j) => ({
      id: `p${i + 1}-${'ABCD'[j]}`,
      valor: { codigo: 'ABCD'[j], pontos },
    })),
  })),
});
const respostas = (letras: string[]) =>
  new Map(letras.map((letra, i) => [`p${i + 1}`, `p${i + 1}-${letra}`]));
const exemplo = [
  'A',
  'B',
  'C',
  'D',
  'A',
  'B',
  'C',
  'D',
  'D',
  'A',
  'C',
  'D',
  'A',
  'B',
  'C',
  'D',
];

describe('Pontuação APL versionada', () => {
  it('reproduz o exemplo: 36 pontos, 2,25 e quatro eixos', () => {
    const r = calcularResultadoApl(modelo(), respostas(exemplo), true)!;
    expect(r.pontos).toBe(36);
    expect(r.media).toBe(2.25);
    expect(r.interpretacao).toBe('Em desenvolvimento');
    expect(r.eixos.map((e) => e.pontos)).toEqual([5, 10, 11, 10]);
    expect(r.eixos.map((e) => e.media)).toEqual([1.25, 2.5, 2.75, 2.5]);
    expect(r.eixos.map((e) => e.interpretacao)).toEqual([
      'Prioridade de desenvolvimento',
      'Em desenvolvimento',
      'Adequado',
      'Em desenvolvimento',
    ]);
  });
  it.each(Array.from({ length: 49 }, (_, i) => i + 16))(
    'classifica o total %s sem arredondar antes dos limites',
    (total) => {
      const q = modelo();
      let restante = total - 16;
      const letras = q.perguntas.map((p) => {
        const extra = Math.min(3, restante);
        restante -= extra;
        return p.alternativas.find((a) => a.valor.pontos === extra + 1)!.valor
          .codigo;
      });
      const r = calcularResultadoApl(q, respostas(letras), true)!;
      expect(r.pontos).toBe(total);
      expect(r.interpretacao).toBe(
        total >= 56
          ? 'Forte'
          : total >= 44
            ? 'Adequado'
            : total >= 32
              ? 'Em desenvolvimento'
              : 'Prioridade de desenvolvimento',
      );
    },
  );
  it('não classifica como resultado completo uma resposta parcial', () => {
    const r = calcularResultadoApl(modelo(), respostas(exemplo.slice(0, 4)))!;
    expect(r.completo).toBe(false);
    expect(r.media).toBeNull();
    expect(r.interpretacao).toBeNull();
    expect(r.eixos[0].media).toBe(1.25);
    expect(r.eixos[1].media).toBeNull();
    expect(() =>
      calcularResultadoApl(modelo(), respostas(exemplo.slice(0, 15)), true),
    ).toThrow(BadRequestException);
  });
  it('usa IDs e número da questão, independentemente da ordem de exibição', () => {
    const q = modelo();
    q.perguntas.reverse();
    q.perguntas.forEach((p) => p.alternativas.reverse());
    expect(calcularResultadoApl(q, respostas(exemplo), true)!.pontos).toBe(36);
  });
  it.each([0, 5, 1.5, NaN, '4', null])('recusa peso inválido %s', (valor) => {
    const q: any = modelo();
    q.perguntas[0].alternativas[0].valor.pontos = valor;
    expect(() => validarModeloApl(q.perguntas)).toThrow(BadRequestException);
  });
  it('recusa número repetido, eixo incorreto e alternativa estrangeira', () => {
    const q = modelo();
    q.perguntas[0].configuracao.numero = 2;
    expect(() => validarModeloApl(q.perguntas)).toThrow(BadRequestException);
    const outro = modelo();
    outro.perguntas[0].configuracao.eixo = 'PESSOAS';
    expect(() => validarModeloApl(outro.perguntas)).toThrow(
      BadRequestException,
    );
    expect(() =>
      calcularResultadoApl(modelo(), new Map([['p1', 'p2-A']])),
    ).toThrow(BadRequestException);
  });
  it('permite construir rascunho, mas exige 16 questões para aplicação/publicação', () => {
    const perguntas = modelo().perguntas.slice(0, 4);
    expect(() => validarModeloApl(perguntas, false)).not.toThrow();
    expect(() => validarModeloApl(perguntas)).toThrow(BadRequestException);
  });
  it('preserva rótulos da versão e não pontua versões antigas sem ativação', () => {
    const q = modelo();
    q.configuracao.pontuacao.faixas[2].rotulo = 'Texto da versão publicada';
    expect(
      calcularResultadoApl(q, respostas(exemplo), true)!.interpretacao,
    ).toBe('Texto da versão publicada');
    const legado: any = modelo();
    legado.configuracao = {};
    expect(calcularResultadoApl(legado, respostas(exemplo), true)).toBeNull();
  });
});
