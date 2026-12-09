import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { ClientIp } from '../decorator/client-ip.decorator';
import { PeriodosAdministracaoService } from './periodosAdministracao.service';
import { AfastamentoFeriasService } from './afastamentoFerias.service';

@Controller('ferias/periodos/administracao')
@UseGuards(AuthGuard)
export class PeriodosAdministracaoController {
  constructor(
    private readonly service: PeriodosAdministracaoService,
    private readonly afastamentos: AfastamentoFeriasService,
  ) {}
  @Post(':id/afastamentos')
  registrarAfastamento(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
    @ClientIp() ip: string,
  ) {
    return this.afastamentos.registrar(id, body, user, ip);
  }
  @Post('relatorio')
  relatorio(@User() user: any) {
    return this.service.relatorio(user);
  }
  @Post('listar')
  listar(@Body() body: any, @User() user: any) {
    return this.service.listar(body, user);
  }
  @Patch(':id')
  editar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
    @ClientIp() ip: string,
  ) {
    return this.service.editar(id, body, user, ip);
  }
}
