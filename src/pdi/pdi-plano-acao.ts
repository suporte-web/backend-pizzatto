import { BadRequestException } from '@nestjs/common';

export const opcoesPlanoAcao = {
  competencias: [
    'Aprendizado Contínuo',
    'Comunicação Assertiva',
    'Visão sistêmica',
    'Foco em resultado',
  ],
  principios: ['Lealdade', 'Respeito', 'Simplicidade', 'Dedicação'],
};
export function referenciaCultural(
  valor: unknown,
  tipo: 'competencias' | 'principios',
) {
  const normalizar = (v: string) =>
    v.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  const selecionada =
    typeof valor === 'string'
      ? opcoesPlanoAcao[tipo].find((v) => normalizar(v) === normalizar(valor))
      : undefined;
  if (!selecionada)
    throw new BadRequestException(
      `Selecione ${tipo === 'competencias' ? 'uma competência associada' : 'um princípio / comportamento associado'} da lista oficial.`,
    );
  return selecionada;
}
