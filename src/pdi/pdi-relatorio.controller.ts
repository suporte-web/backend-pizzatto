import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { PdiRelatorioService } from './pdi-relatorio.service';
@Controller('pdi/relatorios')
@UseGuards(AuthGuard)
export class PdiRelatorioController {
  constructor(private readonly service: PdiRelatorioService) {}
  @Get('anual') anual(@Query('ano') ano: string, @User() user: any) {
    return this.service.anual(ano, user);
  }
}
