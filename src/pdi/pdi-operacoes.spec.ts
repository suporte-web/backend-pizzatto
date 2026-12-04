jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { dataPdi, exigirTd, validarResposta } from './pdi-regras';
import { PdiTransacaoService } from './pdi-transacao.service';
import { PdiAnexosService } from './pdi-anexos.service';

describe('Validação das respostas PDI', () => {
  const pergunta = (tipo: string, extra = {}) => ({
    tipo,
    enunciado: 'Pergunta',
    obrigatoria: true,
    alternativas: [{ id: 'a' }, { id: 'b' }],
    ...extra,
  });
  it.each(['2026-02-30', '2026-13-01', '27/11/2026', '2026-11-27T00:00:00Z'])(
    'rejeita data inválida %s',
    (value) => {
      expect(() => dataPdi(value, 'Prazo')).toThrow(BadRequestException);
    },
  );
  it('preserva false e zero em respostas obrigatórias', () => {
    expect(validarResposta(pergunta('BOOLEANO'), false)).toBe(false);
    expect(validarResposta(pergunta('NUMERO'), 0)).toBe(0);
  });
  it.each([undefined, null, '', []])(
    'exige resposta obrigatória %s',
    (value) => {
      expect(() => validarResposta(pergunta('TEXTO'), value)).toThrow(
        BadRequestException,
      );
    },
  );
  it.each(['1', 1.5, -1, 6, NaN, Infinity])(
    'valida limites e inteiro da escala %s',
    (value) => {
      expect(() =>
        validarResposta(
          pergunta('ESCALA', { configuracao: { min: 0, max: 5 } }),
          value,
        ),
      ).toThrow(BadRequestException);
    },
  );
  it('recusa alternativas de outra pergunta e duplicadas', () => {
    expect(() => validarResposta(pergunta('SELECAO_UNICA'), 'outra')).toThrow(
      BadRequestException,
    );
    expect(() =>
      validarResposta(pergunta('SELECAO_MULTIPLA'), ['a', 'a']),
    ).toThrow(BadRequestException);
    expect(validarResposta(pergunta('SELECAO_MULTIPLA'), ['a', 'b'])).toEqual([
      'a',
      'b',
    ]);
  });
  it('não concede acesso global pelos demais grupos administrativos', () => {
    expect(() =>
      exigirTd({
        sam: 'admin',
        adObjectGuid: 'guid',
        roles: ['ADMIN', 'TI', 'DESENVOLVIMENTO'],
      }),
    ).toThrow(ForbiddenException);
  });
});

describe('Operações PDI e vínculo atual', () => {
  const actor = { sam: 'gestor', adObjectGuid: 'guid-gestor', roles: [] };
  const plano = (gestorUsuario: string, status = 'ABERTO') => ({
    id: 'plano',
    status,
    colaborador: {
      id: 'colaborador',
      ativo: true,
      adObjectGuid: 'guid-colaborador',
      gestorUsuario,
    },
    etapas: [{ numero: 3, status: 'EM_ANDAMENTO' }],
  });
  function setup(record: any) {
    const queries: string[] = [];
    const tx = {
      pdiPlano: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ colaboradorId: 'colaborador' })
          .mockResolvedValueOnce(record),
      },
      $queryRaw: jest.fn(async (sql) => {
        queries.push(sql.join('?'));
        return [];
      }),
    };
    const prisma = { $transaction: (callback: any) => callback(tx) };
    return { service: new PdiTransacaoService(prisma as any), queries };
  }
  it('bloqueia o gestor anterior mesmo quando o JWT conserva manager antigo', async () => {
    const { service } = setup(plano('novo-gestor'));
    const operation = jest.fn();
    await expect(
      service.executar('plano', { ...actor, manager: 'gestor' }, operation),
    ).rejects.toThrow(ForbiddenException);
    expect(operation).not.toHaveBeenCalled();
  });
  it('bloqueia alterações do próprio colaborador', async () => {
    const { service } = setup(plano('gestor'));
    await expect(
      service.executar(
        'plano',
        { sam: 'colaborador', adObjectGuid: 'guid-colaborador' },
        jest.fn(),
      ),
    ).rejects.toThrow(ForbiddenException);
  });
  it('serializa a leitura do colaborador antes de bloquear o plano', async () => {
    const { service, queries } = setup(plano('gestor'));
    await service.executar('plano', actor, async () => 'ok');
    expect(queries[0]).toContain('public."UsuarioChat"');
    expect(queries[0]).toContain('FOR SHARE');
    expect(queries[1]).toContain('pdi."PdiPlano"');
    expect(queries[1]).toContain('FOR UPDATE');
  });
  it('recusa edição de processo encerrado até para T&D', async () => {
    const { service } = setup(plano('outro', 'CONCLUIDO'));
    await expect(
      service.executar('plano', { ...actor, roles: ['PDI_TD'] }, jest.fn()),
    ).rejects.toThrow(ConflictException);
  });
  it('exige papel e etapa correspondente mesmo para T&D', () => {
    const { service } = setup(null);
    expect(() =>
      service.exigirEtapa(
        plano('outro') as any,
        { sam: 'td', guid: 'guid', td: true },
        false,
        [3],
        'GESTOR',
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      service.exigirEtapa(
        plano('gestor') as any,
        { sam: 'gestor', guid: 'guid', td: false },
        true,
        [4],
        'GESTOR',
      ),
    ).toThrow(ConflictException);
  });
  it('recusa executável renomeado de PDF antes de gravar arquivo ou metadados', async () => {
    const transaction = { executar: jest.fn() };
    const service = new PdiAnexosService({} as any, transaction as any);
    await expect(
      service.enviar(
        'plano',
        {
          buffer: Buffer.from('MZ-executable'),
          size: 13,
          mimetype: 'application/pdf',
          originalname: 'teste.pdf',
        } as any,
        '',
        actor,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(transaction.executar).not.toHaveBeenCalled();
  });
});
