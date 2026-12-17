import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { DocSalesService } from './docsales.service';
import {
  AssinaturasArquivosService,
  hashPdf,
} from './assinaturas-arquivos.service';
import { ConciliarAssinaturaDto, MotivoAssinaturaDto } from './assinaturas.dto';

@Controller('assinaturas')
@UseGuards(AuthGuard)
export class DocSalesController {
  constructor(
    private readonly service: DocSalesService,
    private readonly arquivos: AssinaturasArquivosService,
  ) {}
  @Get('minhas') minhas(@User() user: any) {
    return this.service.minhas(user);
  }
  @Post(':id/acesso') acesso(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: any,
  ) {
    return this.service.acesso(id, user);
  }
  @Post(':id/atualizar') atualizar(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: any,
  ) {
    return this.service.atualizar(id, user);
  }
  @Post(':id/cancelar') cancelar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MotivoAssinaturaDto,
    @User() user: any,
  ) {
    return this.service.cancelar(id, body.motivo, user);
  }
  @Post(':id/conciliar') conciliar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConciliarAssinaturaDto,
    @User() user: any,
  ) {
    return this.service.conciliar(id, body.externoId, user);
  }
  @Post(':id/reenviar') reenviar(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: any,
  ) {
    return this.service.reenviar(id, user);
  }
  @Get(':id') async detalhes(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: any,
  ) {
    return this.service.detalhes(id, user);
  }
  @Get(':id/arquivo') async arquivo(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('tipo') tipo: string = 'preparado',
    @User() user: any,
    @Res() res: Response,
  ) {
    if (!['original', 'preparado', 'assinado'].includes(tipo))
      throw new BadRequestException('Tipo de arquivo inválido.');
    const doc = await this.service.carregar(id);
    await this.service.autorizarArquivo(doc, user);
    const expected =
      tipo === 'original'
        ? doc.originalHash
        : tipo === 'preparado'
          ? doc.preparadoHash
          : doc.finalHash;
    if (!expected) throw new BadRequestException('Arquivo ainda indisponível.');
    const bytes = await this.arquivos.ler(
      id,
      tipo as 'original' | 'preparado' | 'assinado',
    );
    if (hashPdf(bytes) !== expected)
      throw new BadRequestException(
        'Falha na verificação de integridade do arquivo.',
      );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="documento-${tipo}.pdf"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(bytes);
  }
}

@Controller('integracoes/docsales')
export class DocSalesWebhookController {
  constructor(private readonly service: DocSalesService) {}
  @Post('webhook/:segredo') webhook(
    @Param('segredo') segredo: string,
    @Body() body: any,
  ) {
    return this.service.webhook(segredo, body);
  }
}
