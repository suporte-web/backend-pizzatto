import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { PdiRegistrosService } from './pdi-registros.service';

@Controller('pdi/avaliacoes-realizadas')
@UseGuards(AuthGuard)
export class PdiRegistrosController {
  constructor(private readonly service: PdiRegistrosService) {}
  @Get('modelos') modelos(@User() user: any) {
    return this.service.modelos(user);
  }
  @Get('colaboradores') colaboradores(@Query() query: any, @User() user: any) {
    return this.service.colaboradores(query, user);
  }
  @Post('previa') previa(@Body() body: any, @User() user: any) {
    return this.service.registrar(body, user, true);
  }
  @Get() listar(@Query() query: any, @User() user: any) {
    return this.service.listar(query, user);
  }
  @Get(':id') detalhar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @User() user: any,
  ) {
    return this.service.detalhar(id, user);
  }
  @Post() registrar(@Body() body: any, @User() user: any) {
    return this.service.registrar(body, user);
  }
}
