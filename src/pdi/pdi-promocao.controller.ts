import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { PdiPromocaoService } from './pdi-promocao.service';

@Controller('pdi/:id/promocao')
@UseGuards(AuthGuard)
export class PdiPromocaoController {
  constructor(private readonly service: PdiPromocaoService) {}
  @Get() obter(
    @Param('id', new ParseUUIDPipe()) id: string,
    @User() user: any,
  ) {
    return this.service.obter(id, user);
  }
  @Get('formulario') formulario(
    @Param('id', new ParseUUIDPipe()) id: string,
    @User() user: any,
  ) {
    return this.service.formulario(id, user);
  }
  @Put() salvar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.service.salvar(id, body, user);
  }
  @Post('enviar') enviar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.service.enviar(id, body, user);
  }
  @Post('consultar') consultar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.service.consultar(id, body, user);
  }
}
