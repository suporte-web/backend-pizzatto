import { BadRequestException, ConflictException } from '@nestjs/common';
import { texto } from './pdi-regras';

export const CAMPOS_PROMOCAO = [
  'empresa',
  'tipoDeSolicitacao',
  'nomeDoColaborador',
  'funcao',
  'regional',
  'localDeTrabalho',
  'setor',
  'cargo',
  'nivel',
  'salarioAtual',
  'funcaoProposta',
  'regionalProposta',
  'localDeTrabalhoProposta',
  'setorProposta',
  'cargoProposta',
  'nivelProposta',
  'seraNecessarioNovosAcessosSistemicos',
  'quaisAcessos',
  'seraoNecessariosNovosEquipamentos',
  'quaisEquipamentos',
  'justificativaDaPromocao',
] as const;
export type CampoPromocao = {
  name: string;
  label: string;
  typeName: string;
  attributes: string[];
  required: boolean;
  fieldId: number;
  maxLength?: number;
};
export const statusProtegido = (status?: string) =>
  ['ENVIANDO', 'INCERTO', 'ENVIADO'].includes(status || '');
export const referenciaPdi = (id: string) => `[PDI: ${id}]`;

export function validarProposta(
  body: any,
  campos: CampoPromocao[],
  nome: string,
) {
  const data: Record<string, string> = {};
  for (const name of CAMPOS_PROMOCAO) {
    const campo = campos.find((c) => c.name === name);
    if (!campo)
      throw new ConflictException(
        'O formulário do Zeev mudou. Atualize o mapeamento antes do envio.',
      );
    const conditional = name === 'quaisAcessos' || name === 'quaisEquipamentos';
    const required = conditional
      ? body?.[
          name === 'quaisAcessos'
            ? 'seraNecessarioNovosAcessosSistemicos'
            : 'seraoNecessariosNovosEquipamentos'
        ] === 'Sim'
      : true;
    const raw =
      name === 'nomeDoColaborador'
        ? nome
        : name === 'tipoDeSolicitacao'
          ? 'Promoção'
          : body?.[name];
    const max = Math.min(campo.maxLength || 10000, 10000);
    const value = texto(
      raw,
      campo.label,
      required,
      name === 'justificativaDaPromocao' ? Math.max(1, max - 100) : max,
    );
    if (name === 'salarioAtual') {
      if (!/^\d{1,9}([.,]\d{1,2})?$/.test(value))
        throw new BadRequestException(
          'Informe o salário atual sem separador de milhar, por exemplo 3500,00.',
        );
      const cents = Math.round(Number(value.replace(',', '.')) * 100);
      if (!Number.isSafeInteger(cents) || cents <= 0)
        throw new BadRequestException('Salário atual inválido.');
      data[name] = (cents / 100).toFixed(2).replace('.', ',');
    } else if (conditional && !required) {
      data[name] = '';
    } else {
      if (
        campo.typeName === 'Caixa de seleção' &&
        (!campo.attributes.length || !campo.attributes.includes(value))
      )
        throw new BadRequestException(
          `Selecione uma opção válida para ${campo.label}.`,
        );
      data[name] = value;
    }
  }
  return data;
}

export function montarPedido(
  pdiId: string,
  flowId: number,
  dados: Record<string, string>,
  campos: CampoPromocao[],
  gestorNome: string,
) {
  return {
    flowId,
    isSimulation: false,
    result: 'Enviar requisição',
    formFields: CAMPOS_PROMOCAO.filter((name) => dados[name] !== '').map(
      (name) => ({
        id: campos.find((c) => c.name === name)!.fieldId,
        name,
        row: 1,
        value:
          name === 'justificativaDaPromocao'
            ? `${dados[name]}\n\n${referenciaPdi(pdiId)}`
            : dados[name],
      }),
    ),
    messages: [
      {
        messageBody: `Solicitação originada do PDI. ${referenciaPdi(pdiId)} Gestor solicitante: ${gestorNome}.`,
        requesterCanSee: true,
      },
    ],
  };
}
