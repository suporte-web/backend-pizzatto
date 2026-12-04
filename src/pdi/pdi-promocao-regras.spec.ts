import { BadRequestException } from '@nestjs/common';
import {
  CAMPOS_PROMOCAO,
  CampoPromocao,
  montarPedido,
  validarProposta,
} from './pdi-promocao-regras';

const campos = (): CampoPromocao[] =>
  CAMPOS_PROMOCAO.map((name, i) => ({
    name,
    fieldId: i + 1,
    label: name,
    required: true,
    typeName: [
      'nomeDoColaborador',
      'quaisAcessos',
      'quaisEquipamentos',
      'justificativaDaPromocao',
    ].includes(name)
      ? 'Texto'
      : name === 'salarioAtual'
        ? 'Moeda'
        : 'Caixa de seleção',
    attributes:
      name === 'tipoDeSolicitacao'
        ? ['Promoção']
        : /^(seraNecessario|seraoNecessarios)/.test(name)
          ? ['Sim', 'Não']
          : ['Opção'],
  }));
const body = () =>
  Object.fromEntries(
    CAMPOS_PROMOCAO.map((name) => [
      name,
      name === 'salarioAtual'
        ? '3500,50'
        : /^(seraNecessario|seraoNecessarios)/.test(name)
          ? 'Não'
          : name === 'justificativaDaPromocao'
            ? 'Desenvolvimento validado'
            : 'Opção',
    ]),
  );
describe('Proposta de promoção', () => {
  it('identifica o colaborador no servidor, fixa Promoção e elimina dados condicionais ocultos', () => {
    const r = validarProposta(
      {
        ...body(),
        nomeDoColaborador: 'Outra pessoa',
        tipoDeSolicitacao: 'Reajuste Salarial',
      },
      campos(),
      'Colaborador correto',
    );
    expect(r).toMatchObject({
      nomeDoColaborador: 'Colaborador correto',
      tipoDeSolicitacao: 'Promoção',
      salarioAtual: '3500,50',
      quaisAcessos: '',
      quaisEquipamentos: '',
    });
  });
  it.each(['0', '-1', '1.555', '1e4', '3.500,00', 'NaN', '', 'Infinity'])(
    'recusa salário inválido %s',
    (value) => {
      expect(() =>
        validarProposta(
          { ...body(), salarioAtual: value },
          campos(),
          'Colaborador',
        ),
      ).toThrow(BadRequestException);
    },
  );
  it.each(['0,01', '3500.5', '5000000'])('aceita valor decimal %s', (value) => {
    expect(
      validarProposta(
        { ...body(), salarioAtual: value },
        campos(),
        'Colaborador',
      ).salarioAtual,
    ).toMatch(/^\d+,\d{2}$/);
  });
  it('exige detalhes quando há novos acessos ou equipamentos e valida as opções do Zeev', () => {
    expect(() =>
      validarProposta(
        {
          ...body(),
          seraNecessarioNovosAcessosSistemicos: 'Sim',
          quaisAcessos: '',
        },
        campos(),
        'Colaborador',
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      validarProposta(
        {
          ...body(),
          seraoNecessariosNovosEquipamentos: 'Sim',
          quaisEquipamentos: '',
        },
        campos(),
        'Colaborador',
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      validarProposta(
        { ...body(), cargoProposta: 'Cargo inventado' },
        campos(),
        'Colaborador',
      ),
    ).toThrow(BadRequestException);
  });
  it('limita o payload aos campos mapeados e inclui referência para reconciliar o protocolo', () => {
    const dados = validarProposta(
      { ...body(), tokenDoSolicitante: 'NUNCA_ENVIAR' },
      campos(),
      'Colaborador',
    );
    const r = montarPedido('pdi-teste', 268, dados, campos(), 'Gestor correto');
    expect(r.flowId).toBe(268);
    expect(r.isSimulation).toBe(false);
    expect(
      r.formFields.find((f) => f.name === 'justificativaDaPromocao')!.value,
    ).toContain('[PDI: pdi-teste]');
    expect(JSON.stringify(r)).not.toContain('NUNCA_ENVIAR');
    expect(r.messages[0].messageBody).toContain('Gestor correto');
  });
});
