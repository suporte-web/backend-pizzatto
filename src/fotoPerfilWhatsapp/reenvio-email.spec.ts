import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { FotoPerfilWhatsappService } from './fotoPerfilWhatsapp.service';
import { FotoPerfilWhatsappController } from './fotoPerfilWhatsapp.controller';
import { AssinaturasEmailService } from '../assinaturasEmail/assinaturasEmail.service';
import { AssinaturasEmailController } from '../assinaturasEmail/assinaturasEmail.controller';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({
    verify: jest.fn().mockResolvedValue(true),
    sendMail: jest.fn().mockResolvedValue({}),
  })),
}));
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(() => true),
}));
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../auth/auth.guard', () => ({ AuthGuard: class {} }));

describe.each([
  [
    'foto',
    FotoPerfilWhatsappService,
    FotoPerfilWhatsappController,
    'fotoPerfilWhatsapp',
  ],
  [
    'assinatura',
    AssinaturasEmailService,
    AssinaturasEmailController,
    'assinatura',
  ],
] as const)(
  'Conferência e reenvio: %s',
  (_nome, Service, Controller, model) => {
    let service: any;
    let prisma: any;
    let registro: any;
    let mail: jest.Mock;
    const user = { name: 'Revisor atual', company: 'Filial teste' };
    beforeEach(() => {
      registro = {
        id: 'registro',
        nome: 'Pessoa Teste',
        email: 'antigo@example.com',
        status: 'REPROVADO',
        motivo: 'Ajustar enquadramento',
        revisadoPor: 'Revisor original',
        caminhoImagem: 'downloads/teste.png',
      };
      prisma = {
        [model]: {
          findUnique: jest.fn(async () => registro),
          update: jest.fn(async ({ data }) => ({ ...registro, ...data })),
        },
        audit_logs: { create: jest.fn().mockResolvedValue({}) },
      };
      prisma.$transaction = jest.fn(async (callback) => callback(prisma));
      service = new (Service as any)(prisma);
      mail = service.transporter.sendMail;
    });

    it.each([
      undefined,
      '',
      '   ',
      123,
      {},
      'incorreto',
      'a@example.com,b@example.com',
      'a@example.com\r\nBcc: b@example.com',
    ])(
      'recusa destinatário inválido %p antes de consultar/enviar',
      async (email) => {
        await expect(
          service.updateEmailIncorretoAndResend(
            'registro',
            { email },
            '',
            user,
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma[model].findUnique).not.toHaveBeenCalled();
        expect(mail).not.toHaveBeenCalled();
      },
    );

    it('encaminha a rota para o método de reenvio e inclui o corpo', async () => {
      const fake = {
        updateEmailIncorretoAndResend: jest.fn().mockResolvedValue('ok'),
      };
      const controller = new (Controller as any)(fake);
      await controller.updateEmailIncorretoAndResend(
        'registro',
        { email: 'novo@example.com' },
        'ip',
        user,
      );
      expect(fake.updateEmailIncorretoAndResend).toHaveBeenCalledWith(
        'registro',
        { email: 'novo@example.com' },
        'ip',
        user,
      );
    });

    it('envia a decisão salva ao endereço corrigido e preserva revisão/motivo', async () => {
      const result = await service.updateEmailIncorretoAndResend(
        'registro',
        {
          email: ' novo@example.com ',
          status: 'APROVADO',
          motivo: 'adulterado',
        },
        '',
        user,
      );
      expect(mail).toHaveBeenCalledTimes(1);
      expect(mail.mock.calls[0][0]).toMatchObject({
        to: 'novo@example.com',
        attachments: [],
      });
      expect(mail.mock.calls[0][0].html).toContain('Ajustar enquadramento');
      expect(mail.mock.calls[0][0].html).not.toContain('adulterado');
      expect(prisma[model].update).toHaveBeenCalledWith({
        where: { id: 'registro' },
        data: { email: 'novo@example.com' },
      });
      expect(result).toMatchObject({
        status: 'REPROVADO',
        motivo: registro.motivo,
        revisadoPor: registro.revisadoPor,
      });
      expect(prisma.audit_logs.create).toHaveBeenCalledTimes(1);
    });

    it('permite reenviar para o endereço atual e anexa a imagem aprovada', async () => {
      registro.status = 'APROVADO';
      await service.updateEmailIncorretoAndResend(
        'registro',
        { email: registro.email },
        '',
        user,
      );
      expect(mail.mock.calls[0][0].to).toBe(registro.email);
      expect(mail.mock.calls[0][0].attachments).toHaveLength(1);
    });

    it('não envia registros pendentes', async () => {
      registro.status = 'PENDENTE';
      await expect(
        service.updateEmailIncorretoAndResend(
          'registro',
          { email: registro.email },
          '',
          user,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mail).not.toHaveBeenCalled();
      expect(prisma[model].update).not.toHaveBeenCalled();
    });

    it('não envia registros inexistentes', async () => {
      registro = null;
      await expect(
        service.updateEmailIncorretoAndResend(
          'registro',
          { email: 'novo@example.com' },
          '',
          user,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mail).not.toHaveBeenCalled();
    });

    it('mantém os dados se o SMTP falhar', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        mail.mockRejectedValueOnce(new Error('SMTP indisponível'));
        await expect(
          service.updateEmailIncorretoAndResend(
            'registro',
            { email: 'novo@example.com' },
            '',
            user,
          ),
        ).rejects.toBeInstanceOf(InternalServerErrorException);
        expect(prisma[model].update).not.toHaveBeenCalled();
        expect(prisma.audit_logs.create).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    });
  },
);
