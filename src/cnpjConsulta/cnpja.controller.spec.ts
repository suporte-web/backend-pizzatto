import { ForbiddenException, HttpException } from '@nestjs/common';
jest.mock('../auth/auth.guard', () => ({ AuthGuard: class {} }));
import { CnpjaConsultaController } from './cnpja.controller';
import { CnpjaError, CnpjaService } from './cnpja.service';

describe('Consulta independente da CNPJá', () => {
  const consultar = jest.fn();
  const controller = new CnpjaConsultaController({
    consultar,
  } as unknown as CnpjaService);
  const user = { roles: ['DESENVOLVIMENTO'] };
  beforeEach(() => consultar.mockReset());

  it('não permite consultas sem o perfil autorizado', async () => {
    await expect(
      controller.consultar({ cnpj: '37335118000180' }, { roles: [] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(consultar).not.toHaveBeenCalled();
  });

  it('retorna somente a CNPJá e não grava avaliações ou consultas', async () => {
    consultar.mockResolvedValue({
      cnpj: '37335118000180',
      razao_social: 'Teste',
    });
    expect(
      await controller.consultar({ cnpj: '37335118000180' }, user),
    ).toMatchObject({ fonte: 'CNPJá v2', data: { razao_social: 'Teste' } });
    expect(consultar).toHaveBeenCalledTimes(1);
  });

  it.each([401, 402, 404, 429, 503])(
    'propaga falha %s sem acionar outras fontes ou invalidar o login',
    async (status) => {
      consultar.mockRejectedValue(new CnpjaError(status, 'Falha da CNPJá'));
      try {
        await controller.consultar({ cnpj: '37335118000180' }, user);
        throw new Error('Deveria falhar');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(
          [404, 429].includes(status) ? status : 502,
        );
      }
      expect(consultar).toHaveBeenCalledTimes(1);
    },
  );
});
