import { BadRequestException } from '@nestjs/common';
const DIA = 86400000;
export const TERMINAIS_AFASTAMENTO = ['PERDIDO_AFASTAMENTO', 'SUBSTITUIDO'];
export function dataAfastamento(value: unknown): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new BadRequestException('Informe uma data no formato AAAA-MM-DD.');
  const data = new Date(value + 'T00:00:00Z');
  if (
    Number.isNaN(data.getTime()) ||
    data.toISOString().slice(0, 10) !== value ||
    data.getUTCFullYear() < 1
  )
    throw new BadRequestException('Data inválida.');
  return data;
}
export function hojeAfastamento() {
  return dataAfastamento(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
  );
}
export function diasAfastamento(
  inicio: Date,
  fim: Date,
  afastamentos: Array<{ dataInicio: Date; dataRetorno: Date | null }>,
  hoje = hojeAfastamento(),
) {
  // Intervalos semiabertos: o retorno é o primeiro dia trabalhado. Une intervalos
  // para que importações futuras não contem o mesmo dia duas vezes.
  const ranges = afastamentos
    .map((a) => [
      Math.max(+inicio, +a.dataInicio),
      Math.min(
        +fim + DIA,
        +(a.dataRetorno ?? new Date(+hoje + DIA)),
        +hoje + DIA,
      ),
    ])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let dias = 0,
    ate = -Infinity;
  for (const [a, b] of ranges) {
    dias += Math.max(0, b - Math.max(a, ate)) / DIA;
    ate = Math.max(ate, b);
  }
  return dias;
}
export function cicloAquisitivo(inicio: Date) {
  // Mesma aritmética UTC já utilizada pelo gerador de períodos da aplicação.
  const aniversario = new Date(
    Date.UTC(
      inicio.getUTCFullYear() + 1,
      inicio.getUTCMonth(),
      inicio.getUTCDate(),
    ),
  );
  const fim = new Date(+aniversario - DIA);
  const concessivo = new Date(
    Date.UTC(
      aniversario.getUTCFullYear() + 1,
      aniversario.getUTCMonth(),
      aniversario.getUTCDate(),
    ),
  );
  return {
    dataInicioAquisitivo: inicio,
    dataFimAquisitivo: fim,
    dataLimiteConcessivo: new Date(+concessivo - DIA),
    anoVigencia: fim.getUTCFullYear(),
    proximoInicio: aniversario,
  };
}
