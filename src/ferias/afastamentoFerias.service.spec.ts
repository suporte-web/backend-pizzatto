jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { AfastamentoFeriasService } from './afastamentoFerias.service';

const d = (v: string) => new Date(v + 'T00:00:00Z');
describe('Afastamentos: perda e reinício com histórico preservado', () => {
  let db: any, prisma: any, service: AfastamentoFeriasService;
  const user = {
    sam: 'dp.teste',
    name: 'DP Teste',
    roles: ['DEPARTAMENTO_PESSOAL'],
  };
  const versao = new Date('2026-12-01T10:00:00Z');
  const body = (retorno?: string) => ({
    dataInicio: '2026-01-01',
    ...(retorno ? { dataRetorno: retorno } : {}),
    updatedAt: versao.toISOString(),
    motivoAlteracao: 'Conferência dos registros de afastamento',
  });
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-08T15:00:00Z'));
    const periodo = (id: string, ano: number) => ({
      id,
      usuarioId: 'usuario',
      anoVigencia: ano,
      dataInicioAquisitivo: d(`${ano}-01-01`),
      dataFimAquisitivo: d(`${ano}-12-31`),
      dataLimiteConcessivo: d(`${ano + 1}-12-31`),
      status: 'EM_AQUISICAO',
      quantidadeDiasDireito: 30,
      diasUtilizados: 0,
      diasVendidos: 0,
      updatedAt: versao,
      SolicitacaoFerias: [],
    });
    db = {
      usuario: {
        id: 'usuario',
        dataAdmissao: d('2025-01-01'),
        dataBaseFerias: null,
      },
      periodos: [periodo('p1', 2026), periodo('p2', 2027)],
      afastamentos: [],
      logs: [],
    };
    const clone = <T>(v: T): T => structuredClone(v);
    const find = (where: any) =>
      where.id
        ? db.periodos.find((p: any) => p.id === where.id)
        : db.periodos.find(
            (p: any) =>
              p.usuarioId === where.usuarioId_dataInicioAquisitivo.usuarioId &&
              +p.dataInicioAquisitivo ===
                +where.usuarioId_dataInicioAquisitivo.dataInicioAquisitivo,
          );
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'usuario' }]),
      usuarioChat: {
        findUnique: jest.fn(async () => clone(db.usuario)),
        update: jest.fn(async ({ data }) => Object.assign(db.usuario, data)),
      },
      periodoAquisitivoFerias: {
        findUnique: jest.fn(async ({ where }) => clone(find(where) ?? null)),
        findMany: jest.fn(async ({ where }) =>
          clone(
            db.periodos
              .filter(
                (p: any) =>
                  p.usuarioId === where.usuarioId &&
                  !where.status.notIn.includes(p.status),
              )
              .sort(
                (a: any, b: any) =>
                  +a.dataInicioAquisitivo - +b.dataInicioAquisitivo,
              ),
          ),
        ),
        update: jest.fn(async ({ where, data }) =>
          clone(Object.assign(find(where), data)),
        ),
        create: jest.fn(async ({ data }) => {
          const p = {
            ...data,
            id: 'p' + (db.periodos.length + 1),
            updatedAt: new Date(),
            SolicitacaoFerias: [],
          };
          db.periodos.push(p);
          return clone(p);
        }),
      },
      afastamentoFerias: {
        findMany: jest.fn(async () => clone(db.afastamentos)),
        create: jest.fn(async ({ data }) => {
          const af = {
            ...data,
            id: 'a' + (db.afastamentos.length + 1),
            origem: 'MANUAL',
          };
          db.afastamentos.push(af);
          return clone(af);
        }),
        update: jest.fn(async ({ where, data }) =>
          clone(
            Object.assign(
              db.afastamentos.find((a: any) => a.id === where.id),
              data,
            ),
          ),
        ),
      },
      audit_logs: {
        create: jest.fn(async ({ data }) => {
          db.logs.push(data);
          return data;
        }),
      },
    };
    prisma.$transaction = jest.fn(async (callback) => {
      const snapshot = clone(db);
      try {
        return await callback(prisma);
      } catch (error) {
        db = snapshot;
        throw error;
      }
    });
    service = new AfastamentoFeriasService(prisma);
  });
  afterEach(() => jest.useRealTimers());
  it('180 dias preservam o ciclo original e não criam outro período', async () => {
    const result = await service.registrar(
      'p1',
      body('2026-06-30'),
      user,
      'ip',
    );
    expect(result.periodoReiniciadoId).toBeNull();
    expect(db.periodos).toHaveLength(2);
    expect(db.usuario.dataBaseFerias).toBeNull();
  });
  it('181 dias preservam o período perdido, substituem o futuro vazio e criam o novo ciclo no retorno', async () => {
    const result = await service.registrar(
      'p1',
      body('2026-07-01'),
      user,
      'ip',
    );
    expect(db.periodos[0]).toMatchObject({
      status: 'PERDIDO_AFASTAMENTO',
      diasAfastamentoPerda: 181,
    });
    expect(db.periodos[1].status).toBe('SUBSTITUIDO');
    expect(db.periodos[2]).toMatchObject({
      periodoAnteriorId: 'p1',
      afastamentoReinicioId: 'a1',
      dataInicioAquisitivo: d('2026-07-01'),
      dataFimAquisitivo: d('2027-06-30'),
      anoVigencia: 2027,
    });
    expect(db.usuario.dataBaseFerias).toEqual(d('2026-07-01'));
    expect(result.periodoReiniciadoId).toBe(db.periodos[2].id);
    expect(db.logs).toHaveLength(1);
    expect(JSON.parse(db.logs[0].acao)).toMatchObject({
      regra: 'MAIS_DE_180_DIAS_CORRIDOS_QUALQUER_AFASTAMENTO',
    });
  });
  it('acumula intervalos descontínuos na mesma aquisição', async () => {
    await service.registrar('p1', body('2026-04-01'), user, 'ip');
    const result = await service.registrar(
      'p1',
      {
        ...body('2026-07-02'),
        dataInicio: '2026-04-02',
        updatedAt: db.periodos[0].updatedAt.toISOString(),
      },
      user,
      'ip',
    );
    expect(result.periodoPerdidoId).toBe('p1');
    expect(db.periodos[0].diasAfastamentoPerda).toBe(181);
  });
  it('afastamento aberto bloqueia o período e só reinicia com retorno efetivo', async () => {
    await service.registrar('p1', body(), user, 'ip');
    expect(db.periodos[0].status).toBe('AFASTADO');
    expect(db.usuario.dataBaseFerias).toBeNull();
    const result = await service.registrar(
      'p1',
      {
        afastamentoId: 'a1',
        dataRetorno: '2026-12-01',
        updatedAt: db.periodos[0].updatedAt.toISOString(),
        motivoAlteracao: 'Retorno efetivo confirmado',
      },
      user,
      'ip',
    );
    expect(result.periodoPerdidoId).toBe('p1');
    expect(db.usuario.dataBaseFerias).toEqual(d('2026-12-01'));
  });
  it('não duplica o reinício quando o usuário repete uma requisição antiga', async () => {
    await service.registrar('p1', body('2026-07-01'), user, 'ip');
    await expect(
      service.registrar('p1', body('2026-07-01'), user, 'ip'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      db.periodos.filter((p: any) => p.periodoAnteriorId === 'p1'),
    ).toHaveLength(1);
  });
  it('preserva o período perdido e o reiniciado mesmo quando ambos têm a mesma vigência anual', async () => {
    Object.assign(db.periodos[0], { dataInicioAquisitivo: d('2025-06-01'), dataFimAquisitivo: d('2026-05-31') });
    await service.registrar('p1', { ...body('2025-12-01'), dataInicio: '2025-06-01' }, user, 'ip');
    expect(db.periodos.filter((p: any) => p.anoVigencia === 2026)).toHaveLength(2);
    expect(db.periodos.find((p: any) => p.periodoAnteriorId === 'p1').dataInicioAquisitivo).toEqual(d('2025-12-01'));
    expect(db.periodos[0].status).toBe('PERDIDO_AFASTAMENTO');
  });
  it.each(['solicitacao', 'utilizados', 'concluido'])(
    'não perde nem altera períodos com pendência %s e desfaz o registro inteiro',
    async (tipo) => {
      if (tipo === 'solicitacao')
        db.periodos[1].SolicitacaoFerias.push({ id: 's1' });
      if (tipo === 'utilizados') db.periodos[0].diasUtilizados = 10;
      if (tipo === 'concluido') db.periodos[1].status = 'CONCLUIDO';
      await expect(
        service.registrar('p1', body('2026-07-01'), user, 'ip'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.afastamentos).toHaveLength(0);
      expect(db.periodos).toHaveLength(2);
      expect(db.logs).toHaveLength(0);
    },
  );
  it('não modifica períodos adquiridos antes do afastamento', async () => {
    db.periodos.unshift({
      ...structuredClone(db.periodos[0]),
      id: 'antigo',
      dataInicioAquisitivo: d('2025-01-01'),
      dataFimAquisitivo: d('2025-12-31'),
      status: 'DISPONIVEL',
    });
    await service.registrar('p1', body('2026-07-01'), user, 'ip');
    expect(db.periodos[0].status).toBe('DISPONIVEL');
  });
  it('reutiliza um futuro vazio que coincida exatamente com a data do reinício', async () => {
    db.periodos[1].dataInicioAquisitivo = d('2026-07-01');
    await service.registrar('p1', body('2026-07-01'), user, 'ip');
    expect(db.periodos).toHaveLength(2);
    expect(db.periodos[1].periodoAnteriorId).toBe('p1');
  });
  it('recusa sobreposição e outro afastamento enquanto há um aberto', async () => {
    await service.registrar('p1', body(), user, 'ip');
    await expect(
      service.registrar(
        'p1',
        { ...body(), updatedAt: db.periodos[0].updatedAt.toISOString() },
        user,
        'ip',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('recusa retorno de outro colaborador ou de afastamento já encerrado', async () => {
    await expect(
      service.registrar(
        'p1',
        {
          afastamentoId: 'outro',
          dataRetorno: '2026-07-01',
          updatedAt: versao.toISOString(),
          motivoAlteracao: 'Retorno confirmado',
        },
        user,
        'ip',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it.each([
    { dataRetorno: '2026-01-01' },
    { dataInicio: '2027-01-01' },
    { dataRetorno: '2026-02-30' },
    { motivoAlteracao: ' ' },
  ])('rejeita entrada inválida %p', async (alteracao) => {
    await expect(
      service.registrar('p1', { ...body(), ...alteracao }, user, 'ip'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each([
    { roles: [] },
    { roles: ['ADMIN'] },
    { roles: ['PESSOAS_E_CULTURA'] },
  ])('bloqueia perfis sem acesso %p', async ({ roles }) => {
    await expect(
      service.registrar('p1', body(), { ...user, roles }, 'ip'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('não deixa perda ou novo ciclo parcial se a auditoria falhar', async () => {
    prisma.audit_logs.create.mockRejectedValue(
      new Error('Falha simulada de auditoria'),
    );
    await expect(
      service.registrar('p1', body('2026-07-01'), user, 'ip'),
    ).rejects.toThrow('Falha simulada');
    expect(db.afastamentos).toHaveLength(0);
    expect(db.periodos).toHaveLength(2);
    expect(db.periodos[0].status).toBe('EM_AQUISICAO');
    expect(db.usuario.dataBaseFerias).toBeNull();
  });
});
