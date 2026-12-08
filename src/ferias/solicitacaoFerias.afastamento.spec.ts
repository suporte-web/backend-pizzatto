jest.mock('@/prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('./feriasRegras.service', () => ({ FeriasRegrasService: class {} }));
jest.mock('../../generated/prisma/client', () => ({ Prisma: { TransactionIsolationLevel: { Serializable: 'Serializable' }, PrismaClientKnownRequestError: class extends Error {} } }));
import { BadRequestException } from '@nestjs/common';
import { SolicitacaoFeriasService } from './solicitacaoFerias.service';

describe('Trava de afastamento nos caminhos de agendamento de férias', () => {
  const user = { sam: 'gestor', roles: ['ADMIN'] };
  let prisma: any, regras: any, service: SolicitacaoFeriasService;
  beforeEach(() => {
    const usuario = { id: 'colaborador', usuario: 'colaborador.teste' };
    const solicitacao = { id: 'solicitacao', gestorUsuario: 'gestor', status: 'AGUARDANDO_APROVACAO', PeriodoAquisitivoFerias: { usuarioId: usuario.id, UsuarioChat: usuario }, ParcelaFerias: [] };
    const parcela = { id: 'parcela', solicitacaoId: solicitacao.id, status: 'AGUARDANDO_APROVACAO', ordem: 1, SolicitacaoFerias: solicitacao, DocumentoFerias: [] };
    prisma = {
      solicitacaoFerias: { findUnique: jest.fn().mockResolvedValue(solicitacao), update: jest.fn() },
      parcelaFerias: { findUnique: jest.fn().mockResolvedValue(parcela), updateMany: jest.fn() },
      historicoSolicitacaoFerias: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn(async callback => callback(prisma));
    regras = { validarColaboradorNaoAfastado: jest.fn().mockRejectedValue(new BadRequestException('O colaborador está afastado. Registre o retorno antes de solicitar férias.')) };
    service = new SolicitacaoFeriasService(prisma, regras, {} as any);
  });
  const semEscrita = (prisma: any) => {
    expect(prisma.solicitacaoFerias.update).not.toHaveBeenCalled();
    expect(prisma.parcelaFerias.updateMany).not.toHaveBeenCalled();
    expect(prisma.historicoSolicitacaoFerias.create).not.toHaveBeenCalled();
  };
  it('recusa aprovação de uma solicitação existente enquanto o colaborador estiver afastado', async () => {
    await expect(service.aprovarSolicitacao('parcela', 'ip', user, '')).rejects.toThrow('afastado');
    expect(regras.validarColaboradorNaoAfastado).toHaveBeenCalledWith('colaborador');
    expect(prisma.$transaction).not.toHaveBeenCalled(); semEscrita(prisma);
  });
  it('recusa reprogramação da solicitação pelo RH durante o afastamento', async () => {
    await expect(service.updateSolicitacao({ solicitacaoId: 'solicitacao', modalidade: 'DIAS_30', parcelas: [{ dataInicio: '2027-02-01' }] }, 'ip', user)).rejects.toThrow('afastado');
    expect(regras.validarColaboradorNaoAfastado).toHaveBeenCalledWith('colaborador');
    expect(prisma.$transaction).not.toHaveBeenCalled(); semEscrita(prisma);
  });
  it('recusa reagendamento de uma parcela durante o afastamento', async () => {
    await expect(service.editarDataParcela({ parcelaId: 'parcela', dataInicio: '2027-02-01' }, 'ip', user)).rejects.toThrow('afastado');
    expect(regras.validarColaboradorNaoAfastado).toHaveBeenCalledWith('colaborador');
    expect(prisma.$transaction).not.toHaveBeenCalled(); semEscrita(prisma);
  });
  it('confere o afastamento novamente dentro da transação de aprovação', async () => {
    regras.validarColaboradorNaoAfastado.mockResolvedValueOnce(undefined);
    await expect(service.aprovarSolicitacao('parcela', 'ip', user, '')).rejects.toThrow('afastado');
    expect(regras.validarColaboradorNaoAfastado).toHaveBeenNthCalledWith(2, 'colaborador', prisma);
    semEscrita(prisma);
  });
});
