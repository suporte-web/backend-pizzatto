jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { FeriasNotificacoesService } from './feriasNotificacoes.service';
import {
  emailFerias,
  mensagemFerias,
  mesFerias,
} from './feriasNotificacoes.utils';

describe('Notificações de férias (SMTP simulado)', () => {
  let prisma: any,
    email: any,
    service: FeriasNotificacoesService,
    evento: any,
    item: any;
  const ambiente = { ...process.env };
  const parcela = (id = 'p1', status = 'AGUARDANDO_APROVACAO') => ({
    id,
    ordem: 1,
    status,
    dataInicio: new Date('2027-01-10'),
    dataFim: new Date('2027-01-29'),
    dataRetorno: new Date('2027-01-30'),
    quantidadeDias: 20,
  });
  beforeEach(() => {
    process.env.FERIAS_RH_EMAIL = 'GRH@EXAMPLE.COM';
    evento = {
      id: 'h1',
      tipoEvento: 'CRIACAO',
      statusNovo: 'AGUARDANDO_APROVACAO',
      dadosNovos: {},
      responsavelNome: 'Gestor',
      SolicitacaoFerias: {
        id: 's1',
        status: 'AGUARDANDO_APROVACAO',
        gestorUsuario: 'gestor',
        gestorNome: 'Gestor',
        gestorEmail: 'gestor@example.com',
        abonoPendente: false,
        ParcelaFerias: [parcela()],
        PeriodoAquisitivoFerias: {
          UsuarioChat: {
            nome: 'Ana <script>',
            empresa: 'Matriz',
            gestorUsuario: 'atual',
            gestorNome: 'Gestor Atual',
          },
        },
      },
    };
    item = {
      id: 'n1',
      chave: 'h1:PENDENCIA_GESTOR',
      historicoId: 'h1',
      tipo: 'PENDENCIA_GESTOR',
      status: 'PENDENTE',
      tentativas: 0,
    };
    prisma = {
      feriasNotificacaoEmail: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ createdAt: new Date('2026-12-09') }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      historicoSolicitacaoFerias: {
        findMany: jest.fn().mockResolvedValue([evento]),
        findUnique: jest.fn(async () => evento),
      },
      usuarioChat: {
        findFirst: jest.fn().mockResolvedValue({ email: 'gestor@example.com' }),
      },
      parcelaFerias: { findMany: jest.fn().mockResolvedValue([]) },
    };
    email = {
      validarConfiguracao: jest.fn(),
      enviarEmCopiaOculta: jest
        .fn()
        .mockResolvedValue({ aceitos: ['gestor@example.com'], rejeitados: [] }),
    };
    service = new FeriasNotificacoesService(prisma, email);
    jest.spyOn((service as any).logger, 'error').mockImplementation(() => {});
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = { ...ambiente };
  });
  it('descobre apenas eventos posteriores à ativação, sem reprocessar os enfileirados', async () => {
    await service.processar();
    const args = prisma.historicoSolicitacaoFerias.findMany.mock.calls[0][0];
    expect(args.where.createdAt.gte).toEqual(new Date('2026-12-09'));
    expect(args.where.notificacoesEmail).toEqual({ none: {} });
    expect(
      prisma.feriasNotificacaoEmail.createMany.mock.calls[0][0],
    ).toMatchObject({
      skipDuplicates: true,
      data: [{ tipo: 'PENDENCIA_GRH' }, { tipo: 'PENDENCIA_GESTOR' }],
    });
  });
  it('aprovação gera somente aviso ao GRH', async () => {
    evento.tipoEvento = 'APROVACAO';
    await service.processar();
    expect(
      prisma.feriasNotificacaoEmail.createMany.mock.calls[0][0].data.map(
        (n: any) => n.tipo,
      ),
    ).toEqual(['APROVACAO_GRH']);
  });
  it('replanejamento volta a avisar pendência', async () => {
    evento.tipoEvento = 'EDICAO';
    evento.statusNovo = 'EM_ANDAMENTO';
    evento.dadosNovos = { parcelas: [parcela()] };
    await service.processar();
    expect(
      prisma.feriasNotificacaoEmail.createMany.mock.calls[0][0].data,
    ).toHaveLength(2);
  });
  it('não dispara edição sem nova pendência', async () => {
    evento.tipoEvento = 'EDICAO';
    evento.statusNovo = 'APROVADO';
    await service.processar();
    expect(
      prisma.feriasNotificacaoEmail.createMany.mock.calls[0][0].data[0].status,
    ).toBe('IGNORADO');
  });
  it('não consulta eventos sem marco de ativação', async () => {
    prisma.feriasNotificacaoEmail.findUnique.mockResolvedValue(null);
    await service.processar();
    expect(prisma.historicoSolicitacaoFerias.findMany).not.toHaveBeenCalled();
    expect(email.enviarEmCopiaOculta).not.toHaveBeenCalled();
  });
  it('envia somente ao gestor responsável e escapa HTML', async () => {
    await (service as any).enviar(item);
    expect(email.enviarEmCopiaOculta.mock.calls[0][0]).toEqual([
      'gestor@example.com',
    ]);
    expect(email.enviarEmCopiaOculta.mock.calls[0][1].html).toContain(
      'Ana &lt;script&gt;',
    );
    expect(
      prisma.feriasNotificacaoEmail.update.mock.calls[0][0].data.status,
    ).toBe('ENVIADO');
  });
  it('pendência do GRH usa configuração existente de feriados se faltar a de férias', async () => {
    delete process.env.FERIAS_RH_EMAIL;
    process.env.FERIADOS_EMAIL_GRH = ' grh@example.com ';
    item.tipo = 'PENDENCIA_GRH';
    email.enviarEmCopiaOculta.mockResolvedValue({
      aceitos: ['grh@example.com'],
      rejeitados: [],
    });
    await (service as any).enviar(item);
    expect(email.enviarEmCopiaOculta.mock.calls[0][0]).toEqual([
      'grh@example.com',
    ]);
  });
  it('não envia pendência já aprovada', async () => {
    evento.SolicitacaoFerias.ParcelaFerias[0].status = 'APROVADO';
    await (service as any).enviar(item);
    expect(email.enviarEmCopiaOculta).not.toHaveBeenCalled();
    expect(
      prisma.feriasNotificacaoEmail.updateMany.mock.calls[0][0].data.status,
    ).toBe('IGNORADO');
  });
  it('aprovação manual informa que ainda depende do superior', async () => {
    item.tipo = 'APROVACAO_GRH';
    evento.dadosNovos = {
      parcelaId: 'p1',
      etapa: 'GESTOR',
      statusParcela: 'APROVADO_PARCIALMENTE',
    };
    await (service as any).enviar(item);
    expect(email.enviarEmCopiaOculta.mock.calls[0][1].texto).toContain(
      'ainda depende da aprovação do superior',
    );
  });
  it('aprovação de abono não reapresenta parcelas retiradas como nova aprovação', async () => {
    item.tipo = 'APROVACAO_GRH';
    evento.dadosNovos = { diasVendidos: 10 };
    await (service as any).enviar(item);
    expect(email.enviarEmCopiaOculta.mock.calls[0][1].texto).toContain(
      'Abono: 10 dias vendidos.',
    );
    expect(email.enviarEmCopiaOculta.mock.calls[0][1].texto).not.toContain(
      '10/01/2027',
    );
  });
  it('não repete mensagem reservada por outra instância', async () => {
    prisma.feriasNotificacaoEmail.updateMany.mockResolvedValue({ count: 0 });
    await (service as any).enviar(item);
    expect(email.enviarEmCopiaOculta).not.toHaveBeenCalled();
  });
  it.each([
    ['ECONNREFUSED', 'RETENTAR'],
    ['ETIMEDOUT', 'INCERTO'],
  ])('falha %s deixa %s', async (code, status) => {
    email.enviarEmCopiaOculta.mockRejectedValue(
      Object.assign(new Error('Falha SMTP'), { code }),
    );
    await (service as any).enviar(item);
    expect(
      prisma.feriasNotificacaoEmail.update.mock.calls[0][0].data.status,
    ).toBe(status);
  });
  it('repete somente rejeição explícita do destinatário', async () => {
    email.enviarEmCopiaOculta.mockResolvedValue({
      aceitos: [],
      rejeitados: ['gestor@example.com'],
    });
    await (service as any).enviar(item);
    expect(
      prisma.feriasNotificacaoEmail.update.mock.calls[0][0].data.status,
    ).toBe('RETENTAR');
  });
  it('aceite SMTP seguido de falha no banco não libera repetição', async () => {
    prisma.feriasNotificacaoEmail.update.mockRejectedValue(
      new Error('DB indisponível'),
    );
    await expect((service as any).enviar(item)).rejects.toThrow(
      'DB indisponível',
    );
    expect(prisma.feriasNotificacaoEmail.updateMany).toHaveBeenCalledTimes(1);
    expect(
      prisma.feriasNotificacaoEmail.updateMany.mock.calls[0][0].data.status,
    ).toBe('ENVIANDO');
  });
  it('falta de endereço do gestor não usa destinatário arbitrário', async () => {
    prisma.usuarioChat.findFirst.mockResolvedValue(null);
    evento.SolicitacaoFerias.gestorEmail = null;
    await expect((service as any).enviar(item)).rejects.toThrow(
      'Gestor sem endereço',
    );
    expect(email.enviarEmCopiaOculta).not.toHaveBeenCalled();
  });
  it('relatório mensal inclui sobreposição e separa gestores atuais', async () => {
    const make = (nome: string, gestor: string) => ({
      ...parcela(nome, 'APROVADO'),
      SolicitacaoFerias: {
        PeriodoAquisitivoFerias: {
          UsuarioChat: {
            nome,
            empresa: 'Matriz',
            gestorUsuario: gestor,
            gestorNome: gestor,
          },
        },
      },
    });
    prisma.parcelaFerias.findMany.mockResolvedValue([
      make('Ana', 'a'),
      make('Beto', 'b'),
    ]);
    jest.spyOn(service, 'processar').mockResolvedValue();
    await service.relatorioMensal(new Date('2027-01-01T11:00:00Z'));
    const query = prisma.parcelaFerias.findMany.mock.calls[0][0].where;
    expect(query.dataInicio.lt).toEqual(new Date('2027-02-01'));
    expect(query.dataFim.gte).toEqual(new Date('2027-01-01'));
    expect(query.status.in).not.toContain('AGUARDANDO_APROVACAO');
    const jobs = prisma.feriasNotificacaoEmail.createMany.mock.calls[0][0].data;
    expect(jobs).toHaveLength(3);
    expect(jobs[0].mensagem.texto).toContain('Ana');
    expect(jobs[0].mensagem.texto).toContain('Beto');
    expect(jobs[1].mensagem.texto).toContain('Ana');
    expect(jobs[1].mensagem.texto).not.toContain('Beto');
    expect(jobs[2].mensagem.texto).not.toContain('Ana');
    expect(
      prisma.feriasNotificacaoEmail.createMany.mock.calls[0][0].skipDuplicates,
    ).toBe(true);
  });
  it('mensal resolve identidade estável mesmo após destinatário ter sido gravado numa tentativa', async () => {
    item.tipo = 'MENSAL_GESTOR';
    item.chave = 'MENSAL:2027-01:GESTOR:atual';
    item.destinatario = 'velho@example.com';
    item.mensagem = mensagemFerias('Mensal', 'Resumo', []);
    await (service as any).enviar(item);
    expect(
      prisma.usuarioChat.findFirst.mock.calls[0][0].where.usuario.equals,
    ).toBe('atual');
  });
  it('mês usa Brasília inclusive na virada UTC', () => {
    expect(mesFerias(new Date('2027-01-01T01:00:00Z')).chave).toBe('2026-12');
  });
  it('normaliza e recusa endereços compostos ou cabeçalhos', () => {
    expect(emailFerias(' A@EXAMPLE.COM ')).toBe('a@example.com');
    expect(emailFerias('a@example.com,b@example.com')).toBeNull();
    expect(emailFerias('a@example.com\r\nBcc: b@example.com')).toBeNull();
  });
});
