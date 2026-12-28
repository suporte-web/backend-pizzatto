import {
  Body,
  Controller,
  ForbiddenException,
  HttpException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { CnpjaError, CnpjaService } from './cnpja.service';

@ApiTags('CNPJ Consulta')
@Controller('cnpj-consultas')
@UseGuards(AuthGuard)
export class CnpjaConsultaController {
  constructor(private readonly cnpja: CnpjaService) {}

  @Post('consultar-cnpja')
  @ApiOperation({
    summary: 'Testar somente a CNPJá v2, sem salvar e sem outras fontes',
  })
  async consultar(
    @Body() body: { cnpj?: unknown },
    @User() user: { roles?: string[] },
  ) {
    if (
      !user?.roles?.some((role) =>
        ['DESENVOLVIMENTO', 'SUPRIMENTOS'].includes(role),
      )
    )
      throw new ForbiddenException('Sem permissão para consultar a CNPJá.');
    try {
      const data = await this.cnpja.consultar(body?.cnpj);
      return {
        cnpj: data.cnpj,
        fonte: 'CNPJá v2',
        acesso: process.env.CNPJA_API_KEY?.trim() ? 'AUTENTICADO' : 'PUBLICO',
        consultadoEm: new Date().toISOString(),
        data,
      };
    } catch (error) {
      if (!(error instanceof CnpjaError)) throw error;
      // HTTP 401 do provedor é configuração do servidor, não expiração do login na Intranet.
      const status = [404, 429].includes(error.status) ? error.status : 502;
      throw new HttpException(
        {
          message: error.message,
          fonte: 'CNPJá v2',
          statusProvedor: error.status,
        },
        status,
      );
    }
  }
}
