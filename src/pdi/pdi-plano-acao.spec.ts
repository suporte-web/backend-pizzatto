jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PdiOperacoesService } from './pdi-operacoes.service';
import { PdiTransacaoService } from './pdi-transacao.service';
import { opcoesPlanoAcao, referenciaCultural } from './pdi-plano-acao';

describe('Plano de ação PDI', () => {
  let tx: any,
    plano: any,
    actor: any,
    gestor: boolean,
    transacao: any,
    service: PdiOperacoesService;
  const body = () => ({
    titulo: 'Praticar feedback',
    pontoMelhoria: 'Clareza nas conversas',
    meta: 'Realizar três conversas com feedback',
    competencia: 'Comunicação Assertiva',
    principio: 'Respeito',
    descricao: 'Reuniões individuais',
    resultadoEsperado: 'Menos ruído',
    responsavelNome: 'Gestor',
    prazoInicial: '2027-01-01',
    prazo: '2027-02-01',
    alavancaDesenvolvimento: 'Escuta',
    pontosAtencao: 'Interrupções',
    recursos: 'Curso',
  });
  beforeEach(() => {
    gestor = true;
    actor = { sam: 'gestor', guid: 'guid', td: false };
    plano = {
      id: 'pdi',
      status: 'ABERTO',
      createdAt: new Date('2026-12-01'),
      prazoFinal: new Date('2027-06-01'),
      dataPrevistaFinalizacao: new Date('2027-05-01'),
      etapas: [{ numero: 4, status: 'EM_ANDAMENTO' }],
    };
    tx = {
      pdiAcao: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }) => ({ id: 'a1', ...data })),
        update: jest.fn(async ({ data }) => ({ id: 'a1', ...data })),
        findMany: jest.fn().mockResolvedValue([]),
      },
      pdiPlano: { update: jest.fn().mockResolvedValue({}) },
    };
    transacao = {
      executar: jest.fn(async (_id, _user, fn) => fn(tx, plano, actor, gestor)),
      exigirEtapa: new PdiTransacaoService({} as any).exigirEtapa.bind(
        new PdiTransacaoService({} as any),
      ),
      historico: jest.fn(),
      avancar: jest.fn(),
    };
    service = new PdiOperacoesService({} as any, transacao);
  });
  it('preserva todos os campos do formulário e audita vínculos', async () => {
    const result = await service.acao('pdi', undefined, body(), {});
    expect(result).toMatchObject({
      meta: body().meta,
      pontoMelhoria: body().pontoMelhoria,
      competencia: 'Comunicação Assertiva',
      principio: 'Respeito',
      recursos: 'Curso',
      alavancaDesenvolvimento: 'Escuta',
      pontosAtencao: 'Interrupções',
    });
    expect(result.prazoInicial).toEqual(new Date('2027-01-01'));
    expect(transacao.historico.mock.calls[0][5].principio).toBe('Respeito');
  });
  it.each([
    { competencia: 'Comunicação livre' },
    { principio: 'Outro' },
    { pontoMelhoria: '' },
    { meta: '' },
    { prazoInicial: '2027-04-01' },
  ])('valida campos essenciais %p', async (alteracao) => {
    await expect(
      service.acao('pdi', undefined, { ...body(), ...alteracao }, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.pdiAcao.create).not.toHaveBeenCalled();
  });
  it('não aceita ação depois da previsão do gestor', async () => {
    await expect(
      service.acao('pdi', undefined, { ...body(), prazo: '2027-05-02' }, {}),
    ).rejects.toThrow('data prevista');
  });
  it('normaliza apenas referências oficiais, preservando rótulo canônico', () => {
    expect(
      referenciaCultural(' comunicação   assertiva ', 'competencias'),
    ).toBe('Comunicação Assertiva');
    expect(referenciaCultural('DEDICAÇÃO', 'principios')).toBe('Dedicação');
    expect(opcoesPlanoAcao.competencias).toHaveLength(4);
    expect(opcoesPlanoAcao.principios).toHaveLength(4);
  });
  it('somente gestor atual registra previsão, mesmo T&D não pode substituí-lo', async () => {
    gestor = false;
    actor.td = true;
    await expect(
      service.previsaoFinalizacao(
        'pdi',
        { dataPrevistaFinalizacao: '2027-03-01' },
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.pdiPlano.update).not.toHaveBeenCalled();
  });
  it('registra previsão e autoria sem reescrever o prazo legado', async () => {
    await service.previsaoFinalizacao(
      'pdi',
      { dataPrevistaFinalizacao: '2027-03-01' },
      {},
    );
    const data = tx.pdiPlano.update.mock.calls[0][0].data;
    expect(data.previsaoDefinidaPorUsuario).toBe('gestor');
    expect(data.dataPrevistaFinalizacao).toEqual(new Date('2027-03-01'));
    expect(data.prazoFinal).toBeUndefined();
    expect(transacao.historico).toHaveBeenCalled();
  });
  it('prazo legado de T&D não limita uma ação dentro da previsão do gestor', async () => {
    plano.prazoFinal = new Date('2027-01-05');
    await expect(
      service.acao('pdi', undefined, body(), {}),
    ).resolves.toHaveProperty('id', 'a1');
  });
  it('análise da fase 2 avança sem prazo e ignora prazo legado enviado por cliente antigo', async () => {
    plano.etapas[0].numero = 2;
    plano.colaborador = { gestorUsuario: 'gestor' };
    actor.td = true;
    const questionarios = ['FEEDBACK', 'DISC', 'CULTURAL'].map((tipo, i) => ({
      tipo,
      id: `11111111-1111-4111-8111-11111111111${i}`,
    }));
    tx.pdiQuestionario = {
      findMany: jest.fn().mockResolvedValue(questionarios),
    };
    tx.pdiEtapa = { updateMany: jest.fn() };
    tx.pdiAvaliacao = { createMany: jest.fn() };
    await service.analisar(
      'pdi',
      {
        modalidade: 'TECNICO_CARGO_ATUAL',
        questionarios: questionarios.map((q) => q.id),
      },
      {},
    );
    expect(tx.pdiPlano.update.mock.calls[0][0].data).not.toHaveProperty(
      'prazoFinal',
    );
    expect(transacao.avancar).toHaveBeenCalled();
    await service.analisar(
      'pdi',
      {
        modalidade: 'TECNICO_CARGO_ATUAL',
        questionarios: questionarios.map((q) => q.id),
        prazoFinal: 'inválido',
      },
      {},
    );
    expect(tx.pdiPlano.update.mock.calls[1][0].data).not.toHaveProperty(
      'prazoFinal',
    );
  });
  it('não antecipa previsão sobre ações existentes', async () => {
    tx.pdiAcao.count.mockResolvedValue(1);
    await expect(
      service.previsaoFinalizacao(
        'pdi',
        { dataPrevistaFinalizacao: '2027-01-01' },
        {},
      ),
    ).rejects.toThrow('ações com prazo posterior');
  });
  it('não aceita previsão anterior à abertura', async () => {
    await expect(
      service.previsaoFinalizacao(
        'pdi',
        { dataPrevistaFinalizacao: '2026-11-01' },
        {},
      ),
    ).rejects.toThrow('anterior à abertura');
  });
  it('não avança sem previsão do gestor', async () => {
    plano.dataPrevistaFinalizacao = null;
    await expect(service.concluirEtapa('pdi', 4, {}, {})).rejects.toThrow(
      'gestor deve preencher',
    );
    expect(transacao.avancar).not.toHaveBeenCalled();
  });
  it('não avança com ação legada sem vínculo cultural', async () => {
    tx.pdiAcao.findMany.mockResolvedValue([
      { prazo: new Date('2027-02-01'), responsavelNome: 'Gestor' },
    ]);
    await expect(service.concluirEtapa('pdi', 4, {}, {})).rejects.toThrow(
      'competência',
    );
  });
  it('avança quando plano e ações estão completos', async () => {
    const a = await service.acao('pdi', undefined, body(), {});
    tx.pdiAcao.findMany.mockResolvedValue([a]);
    await service.concluirEtapa('pdi', 4, {}, {});
    expect(transacao.avancar).toHaveBeenCalled();
  });
  it('acompanhamento atualiza situação sem reclassificar cultura', async () => {
    plano.etapas[0].numero = 6;
    tx.pdiAcao.findFirst.mockResolvedValue({
      id: 'a1',
      ...body(),
      prazoInicial: new Date('2027-01-01'),
      prazo: new Date('2027-02-01'),
    });
    await service.acao(
      'pdi',
      'a1',
      { status: 'CONCLUIDA', principio: 'Lealdade' },
      {},
    );
    expect(tx.pdiAcao.update.mock.calls[0][0].data.principio).toBeUndefined();
  });
});
