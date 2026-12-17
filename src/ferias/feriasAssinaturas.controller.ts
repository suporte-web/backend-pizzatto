import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { ClientIp } from '../decorator/client-ip.decorator';
import {
  ConfiguracaoAssinaturaDto,
  DocumentoAssinaturaDto,
} from '../docsales/assinaturas.dto';
import { FeriasAssinaturasService } from './feriasAssinaturas.service';

@Controller('ferias')
@UseGuards(AuthGuard)
export class FeriasAssinaturasController {
  constructor(private readonly service: FeriasAssinaturasService) {}
  @Get('assinaturas/configuracao') configuracao(@User() user: any) {
    return this.service.configuracao(user);
  }
  @Post('assinaturas/configuracao') salvar(
    @Body() body: ConfiguracaoAssinaturaDto,
    @User() user: any,
  ) {
    return this.service.salvarConfiguracao(body, user);
  }
  @Get('assinaturas/usuarios') usuarios(
    @Query('pesquisa') pesquisa: string,
    @User() user: any,
  ) {
    return this.service.usuarios(pesquisa, user);
  }
  @Get('assinaturas/criadores') criadores(@User() user: any) {
    return this.service.criadores(user);
  }
  @Get('parcelas/:id/assinaturas') parcela(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: any,
  ) {
    return this.service.consultarParcela(id, user);
  }
  @Post('assinaturas/documentos')
  @UseInterceptors(
    FileInterceptor('arquivo', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  criar(
    @Body() body: DocumentoAssinaturaDto,
    @UploadedFile() file: Express.Multer.File,
    @User() user: any,
    @ClientIp() ip: string,
  ) {
    return this.service.disponibilizar(body, file, user, ip);
  }
  @Get('documentos/:id/arquivo') async arquivo(
    @Param('id', ParseUUIDPipe) id: string,
    @User() user: any,
    @Res() res: Response,
  ) {
    const result = await this.service.arquivo(id, user);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="documento-ferias.pdf"; filename*=UTF-8''${encodeURIComponent(result.nome)}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(result.bytes);
  }
}
