import { AuthGuard } from '@/auth/auth.guard';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CnpjConsultaService } from './cnpjConsulta.service';
import { extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { diskStorage } from 'multer';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { User } from '@/decorator/user.decorator';

@ApiTags('CNPJ Consulta')
@Controller('cnpj-consultas')
@UseGuards(AuthGuard)
export class CnpjConsultaController {
  constructor(private readonly cnpjConsultaService: CnpjConsultaService) {}

  @Post('consultar')
  @ApiOperation({
    summary: 'Consultar dados externos de um CNPJ sem salvar',
  })
  async consultar(@Body() body: any) {
    return this.cnpjConsultaService.consultar(body.cnpj, body.fonteCadastral);
  }

  @Post('create')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Criar uma consulta de CNPJ com certidões',
  })
  @UseInterceptors(
    FilesInterceptor('arquivos', 10, {
      storage: diskStorage({
        destination: (_request, _file, callback) => {
          const destino = './downloads/cnpj-certidoes';

          mkdirSync(destino, {
            recursive: true,
          });

          callback(null, destino);
        },

        filename: (_request, file, callback) => {
          const extensao = extname(file.originalname).toLowerCase();

          callback(null, `${randomUUID()}${extensao}`);
        },
      }),

      limits: {
        fileSize: 10 * 1024 * 1024,
        files: 10,
      },
    }),
  )
  async create(
    @Body() body: any,
    @UploadedFiles()
    arquivos: Express.Multer.File[],
  ) {
    return this.cnpjConsultaService.create(body, arquivos ?? []);
  }

  @Post('find-by-filter')
  @ApiOperation({
    summary: 'Listar consultas de CNPJ utilizando filtros',
  })
  async findByFilter(@Body() body: any) {
    return this.cnpjConsultaService.findByFilter(body);
  }

  @Get('find-by-id/:id')
  @ApiOperation({
    summary: 'Buscar uma consulta pelo ID',
  })
  async findById(@Param('id') id: string) {
    return this.cnpjConsultaService.findById(id);
  }

  @Get('find-by-cnpj/:cnpj')
  @ApiOperation({
    summary: 'Buscar histórico de consultas pelo CNPJ',
  })
  async findByCnpj(
    @Param('cnpj') cnpj: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.cnpjConsultaService.findByCnpj(cnpj, {
      page,
      limit,
    });
  }

  @Patch('update/:id')
  @ApiOperation({
    summary: 'Atualizar uma consulta de CNPJ',
  })
  async update(@Param('id') id: string, @Body() body: any) {
    return this.cnpjConsultaService.update(id, body);
  }

  @Delete('delete/:id')
  @ApiOperation({
    summary: 'Excluir uma consulta de CNPJ',
  })
  async delete(@Param('id') id: string) {
    return this.cnpjConsultaService.delete(id);
  }

  @Get('certidoes/:id/arquivo')
  async visualizarCertidao(@Param('id') id: string, @Res() res: Response) {
    return this.cnpjConsultaService.visualizarCertidao(id, res);
  }

  @Get('find-all-avaliacoes-certidoes-federais')
  async findAllAvaliacoesCertidoesFederais() {
    return this.cnpjConsultaService.findAllAvaliacoesCertidoesFederais();
  }

  @Post('find-by-filter-agrupado')
  @ApiOperation({
    summary: 'Listar empresas sem duplicidade de CNPJ',
  })
  async findByFilterAgrupado(@Body() body: any) {
    return this.cnpjConsultaService.findByFilterAgrupado(body);
  }

  @Post('simples/confirmar')
  @ApiOperation({
    summary: 'Registrar confirmação manual do Simples Nacional',
  })
  async confirmarSimples(@Body() body: any, @User() user: any) {
    return this.cnpjConsultaService.confirmarSimples(body, user);
  }

  @Get('simples/ultima-verificacao/:cnpj')
  @ApiOperation({
    summary: 'Consultar a última confirmação oficial do Simples Nacional',
  })
  async findUltimaVerificacaoSimples(@Param('cnpj') cnpj: string) {
    return this.cnpjConsultaService.findUltimaVerificacaoSimples(cnpj);
  }

  // @Post('gerar-avaliacoes-pendentes')
  // @ApiOperation({
  //   summary: 'Gerar avaliações pendentes dos fornecedores',
  // })
  // async gerarAvaliacoesPendentes(@Body() body: { anoReferencia?: number }) {
  //   return this.cnpjConsultaService.gerarAvaliacoesPendentes(body);
  // }
}
