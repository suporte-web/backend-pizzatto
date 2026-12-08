import {
  cicloAquisitivo,
  dataAfastamento,
  diasAfastamento,
} from './afastamentoFerias.utils';
const data = (v: string) => new Date(v + 'T00:00:00Z');
describe('Contagem operacional dos afastamentos', () => {
  const inicio = data('2026-01-01'),
    fim = data('2026-12-31'),
    hoje = data('2026-12-08');
  it.each([
    ['2026-06-30', 180],
    ['2026-07-01', 181],
  ])('não inclui o dia do retorno %s', (retorno, dias) => {
    expect(
      diasAfastamento(
        inicio,
        fim,
        [{ dataInicio: inicio, dataRetorno: data(retorno) }],
        hoje,
      ),
    ).toBe(dias);
  });
  it('soma intervalos descontínuos sem duplicar dias', () => {
    expect(
      diasAfastamento(
        inicio,
        fim,
        [
          { dataInicio: inicio, dataRetorno: data('2026-04-01') },
          { dataInicio: data('2026-04-02'), dataRetorno: data('2026-07-02') },
        ],
        hoje,
      ),
    ).toBe(181);
  });
  it('considera só os dias dentro do aquisitivo', () => {
    expect(
      diasAfastamento(
        data('2026-06-01'),
        data('2026-06-30'),
        [{ dataInicio: inicio, dataRetorno: data('2026-08-01') }],
        hoje,
      ),
    ).toBe(30);
  });
  it('conta afastamento aberto somente até hoje, inclusive', () => {
    expect(
      diasAfastamento(
        inicio,
        fim,
        [{ dataInicio: data('2026-12-01'), dataRetorno: null }],
        hoje,
      ),
    ).toBe(8);
  });
  it('não duplica intervalos sobrepostos de uma futura importação', () => {
    expect(
      diasAfastamento(
        inicio,
        fim,
        [
          { dataInicio: inicio, dataRetorno: data('2026-04-01') },
          { dataInicio: data('2026-02-01'), dataRetorno: data('2026-04-01') },
        ],
        hoje,
      ),
    ).toBe(90);
  });
  it.each(['2026-02-30', '2026-13-01', 'não é data', '0000-01-01'])(
    'recusa data inválida %s',
    (valor) => expect(() => dataAfastamento(valor)).toThrow(),
  );
  it('calcula novo ciclo a partir do retorno e trata 29/02', () => {
    expect(cicloAquisitivo(data('2026-07-01'))).toMatchObject({
      dataFimAquisitivo: data('2027-06-30'),
      dataLimiteConcessivo: data('2028-06-30'),
    });
    expect(cicloAquisitivo(data('2024-02-29'))).toMatchObject({
      dataFimAquisitivo: data('2025-02-28'),
      proximoInicio: data('2025-03-01'),
    });
  });
});
