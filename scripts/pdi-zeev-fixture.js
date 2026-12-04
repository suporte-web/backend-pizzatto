// Dados e servidor Zeev fictícios, exclusivos de testes; nenhuma chamada HTTP externa.
const { ErroZeev } = require('../.temp/pdi-build/src/pdi/pdi-zeev.client');
const names = [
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
];
function campos() {
  return names.map((name, i) => ({
    name,
    fieldId: 100 + i,
    label: name,
    required: true,
    typeName: [
      'nomeDoColaborador',
      'quaisAcessos',
      'quaisEquipamentos',
      'justificativaDaPromocao',
    ].includes(name)
      ? 'Área de texto'
      : name === 'salarioAtual'
        ? 'Moeda'
        : 'Caixa de seleção',
    attributes:
      name === 'tipoDeSolicitacao'
        ? ['Promoção']
        : /^(seraNecessario|seraoNecessarios)/.test(name)
          ? ['Não', 'Sim']
          : ['Opção A', 'Opção B'],
  }));
}
function dados() {
  return Object.fromEntries(
    campos().map((c) => [
      c.name,
      c.name === 'salarioAtual'
        ? '3500,00'
        : c.typeName === 'Caixa de seleção'
          ? c.attributes[0]
          : c.name === 'justificativaDaPromocao'
            ? 'Competências desenvolvidas e validadas por T&D.'
            : 'Texto fictício',
    ]),
  );
}
function criarZeevFicticio(resolveEmail) {
  const calls = [],
    remote = new Map();
  const client = {
    mode: 'ok',
    calls,
    remote,
    campos: async () => campos(),
    contexto: async (email) => {
      if (client.mode === 'semPermissao')
        throw new ErroZeev(
          'Gestor sem permissão no Zeev fictício.',
          false,
          403,
        );
      const user = await resolveEmail(email);
      if (!user) throw new ErroZeev('Cadastro fictício não encontrado.');
      return {
        token: 'SOMENTE_TOKEN_FICTICIO_GESTOR',
        flowId: 268,
        solicitante: {
          id: user.id,
          name: user.name,
          username: user.username,
          email,
        },
        versao: 1,
      };
    },
    criar: async (ctx, body) => {
      const id = 900000 + calls.length + 1;
      calls.push({ id, ctx, body });
      if (client.mode === 'recusado')
        throw new ErroZeev('Campos recusados no Zeev fictício.', false, 400);
      remote.set(id, {
        id,
        flow: { id: 268 },
        requester: { id: ctx.solicitante.id },
        formFields: body.formFields,
        active: true,
        flowResult: '',
      });
      if (client.mode === 'timeout')
        throw new ErroZeev('Sem confirmação do Zeev fictício.', true);
      return id;
    },
    consultar: async (id) => {
      if (!remote.has(id))
        throw new ErroZeev('Protocolo não encontrado.', false, 404);
      return remote.get(id);
    },
  };
  return client;
}
module.exports = { campos, dados, criarZeevFicticio };
