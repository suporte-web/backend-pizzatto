import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { PdiQuestionariosService } from './pdi-questionarios.service';

@Controller('pdi/questionarios')
@UseGuards(AuthGuard)
export class PdiQuestionariosController {
  constructor(private readonly service: PdiQuestionariosService) {}
  @Get() listar(@User() user: any) {
    return this.service.listar(user);
  }
  @Get('apl/configuracao') configuracaoApl(@User() user: any) {
    return this.service.configuracaoApl(user);
  }
  @Post() criar(@Body() body: any, @User() user: any) {
    return this.service.salvar(undefined, body, user);
  }
  @Put(':id') editar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.service.salvar(id, body, user);
  }
  @Post(':id/publicar') publicar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @User() user: any,
  ) {
    return this.service.publicar(id, user);
  }
  @Delete(':id') excluir(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.service.excluir(id, body, user);
  }
}
