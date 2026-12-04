import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';

export const modalidades = [
  'TECNICO_CARGO_ATUAL',
  'EVOLUCAO_TECNICA',
  'EVOLUCAO_GESTAO',
] as const;

export const tiposQuestionario = [
  'FEEDBACK',
  'DISC',
  'CULTURAL',
  'APL',
] as const;

export const tiposPergunta = [
  'TEXTO',
  'NUMERO',
  'BOOLEANO',
  'ESCALA',
  'SELECAO_UNICA',
  'SELECAO_MULTIPLA',
] as const;

export const etapasPdi = [
  ['Aprovação do superior do gestor', 'SUPERIOR'],
  ['Análise e direcionamento', 'TD'],
  ['Avaliações iniciais', 'GESTOR'],
  ['Plano de ação', 'GESTOR_TD'],
  ['Apresentação ao colaborador', 'GESTOR'],
  ['Acompanhamento do desenvolvimento', 'GESTOR'],
  ['Avaliações finais', 'GESTOR'],
  ['Validação final de T&D', 'TD'],
  ['Decisão sobre promoção', 'GESTOR'],
] as const;

export function identidadePdi(user: any) {
  const sam =
    typeof user?.sam === 'string' ? user.sam.trim().toLowerCase() : '';
  const guid =
    typeof user?.adObjectGuid === 'string' ? user.adObjectGuid.trim() : '';
  if (!sam || !guid)
    throw new UnauthorizedException('Usuário autenticado não identificado.');
  return {
    sam,
    guid,
    td: Array.isArray(user.roles) && user.roles.includes('PDI_TD'),
  };
}

export function exigirTd(user: any) {
  const actor = identidadePdi(user);
  if (!actor.td) throw new ForbiddenException('Operação exclusiva de T&D.');
  return actor;
}

export function texto(
  value: unknown,
  campo: string,
  obrigatorio = true,
  max = 10000,
): string {
  if (value === undefined || value === null) {
    if (obrigatorio) throw new BadRequestException(`${campo} é obrigatório.`);
    return '';
  }
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (obrigatorio && !value.trim())
  )
    throw new BadRequestException(`${campo} inválido.`);
  return value.trim();
}

export function uuid(value: unknown, campo = 'Identificador') {
  if (typeof value !== 'string' || !isUUID(value))
    throw new BadRequestException(`${campo} inválido.`);
  return value;
}

export function escolha<T extends readonly string[]>(
  value: unknown,
  values: T,
  campo: string,
): T[number] {
  if (typeof value !== 'string' || !values.includes(value))
    throw new BadRequestException(`${campo} inválido.`);
  return value as T[number];
}

export function dataPdi(value: unknown, campo: string): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new BadRequestException(`${campo} inválida.`);
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new BadRequestException(`${campo} inválida.`);
  return date;
}

export function instrumentos(modalidade: string) {
  return modalidade === 'EVOLUCAO_GESTAO'
    ? [...tiposQuestionario]
    : tiposQuestionario.filter((tipo) => tipo !== 'APL');
}

export function validarResposta(pergunta: any, valor: unknown) {
  if (
    valor === undefined ||
    valor === null ||
    valor === '' ||
    (Array.isArray(valor) && !valor.length)
  ) {
    if (pergunta.obrigatoria)
      throw new BadRequestException(`Responda: ${pergunta.enunciado}`);
    return undefined;
  }
  const falha = () => {
    throw new BadRequestException(`Resposta inválida: ${pergunta.enunciado}`);
  };
  if (pergunta.tipo === 'TEXTO') {
    if (typeof valor !== 'string' || valor.length > 10000 || !valor.trim())
      return falha();
    return valor.trim();
  }
  if (pergunta.tipo === 'BOOLEANO') {
    if (typeof valor !== 'boolean') return falha();
    return valor;
  }
  if (['NUMERO', 'ESCALA'].includes(pergunta.tipo)) {
    if (typeof valor !== 'number' || !Number.isFinite(valor)) return falha();
    const config = pergunta.configuracao || {};
    if (
      (typeof config.min === 'number' && valor < config.min) ||
      (typeof config.max === 'number' && valor > config.max)
    )
      return falha();
    if (pergunta.tipo === 'ESCALA' && !Number.isInteger(valor)) return falha();
    return valor;
  }
  const ids = new Set(pergunta.alternativas.map((option: any) => option.id));
  if (pergunta.tipo === 'SELECAO_UNICA') {
    if (typeof valor !== 'string' || !ids.has(valor)) return falha();
    return valor;
  }
  if (pergunta.tipo === 'SELECAO_MULTIPLA') {
    if (
      !Array.isArray(valor) ||
      valor.some((id) => typeof id !== 'string' || !ids.has(id)) ||
      new Set(valor).size !== valor.length
    )
      return falha();
    return valor;
  }
  return falha();
}
