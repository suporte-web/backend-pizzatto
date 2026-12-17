import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

export const STATUS_FINAIS = ['ASSINADO', 'CANCELADO', 'REJEITADO', 'EXPIRADO'];
export function identidadeAssinatura(user: any) {
  const sam =
    typeof user?.sam === 'string' ? user.sam.trim().toLowerCase() : '';
  const guid =
    typeof user?.adObjectGuid === 'string' ? user.adObjectGuid.trim() : '';
  if (!sam || !guid)
    throw new UnauthorizedException('Usuário autenticado não identificado.');
  return {
    sam,
    guid,
    nome: String(user.name || sam),
    roles: Array.isArray(user.roles) ? user.roles : [],
  };
}
export function exigirDesenvolvimento(user: any) {
  const actor = identidadeAssinatura(user);
  if (!actor.roles.includes('DESENVOLVIMENTO'))
    throw new ForbiddenException('Operação exclusiva de DESENVOLVIMENTO.');
  return actor;
}
export function podeGerenciarAssinaturas(user: any) {
  return identidadeAssinatura(user).roles.some((r) =>
    ['DEPARTAMENTO_PESSOAL', 'DESENVOLVIMENTO'].includes(r),
  );
}
export function motivoAssinatura(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.trim().length < 5 ||
    value.trim().length > 1000
  )
    throw new BadRequestException(
      'Informe uma justificativa entre 5 e 1.000 caracteres.',
    );
  return value.trim();
}
export function hojeBrasilia(now = new Date()) {
  const text = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return new Date(text + 'T00:00:00Z');
}
export function prazoAssinatura(inicio: Date, now = new Date()) {
  const prazo = new Date(inicio.toISOString().slice(0, 10) + 'T00:00:00Z');
  prazo.setUTCDate(prazo.getUTCDate() - 7);
  const atraso = Math.max(
    0,
    Math.round((+hojeBrasilia(now) - +prazo) / 86400000),
  );
  return { prazo, foraPrazo: atraso > 0, diasAtraso: atraso };
}
export function validarEmailAssinatura(
  value: string | null | undefined,
): string {
  const email = String(value || '')
    .trim()
    .toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new BadRequestException(
      'O participante precisa de e-mail válido no cadastro da Intranet/AD.',
    );
  return email;
}
