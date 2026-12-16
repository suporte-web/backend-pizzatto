import {
  Controller,
  Body,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { User } from '../decorator/user.decorator';
import { PdiConsultaService } from './pdi-consulta.service';
import { PdiOperacoesService } from './pdi-operacoes.service';
import { PdiAvaliacoesService } from './pdi-avaliacoes.service';
import { PdiAnexosService } from './pdi-anexos.service';
import { PdiExclusaoService } from './pdi-exclusao.service';

@ApiTags('PDI')
@Controller('pdi')
@UseGuards(AuthGuard)
export class PdiController {
  constructor(
    private readonly consulta: PdiConsultaService,
    private readonly operacoes: PdiOperacoesService,
    private readonly avaliacoes: PdiAvaliacoesService,
    private readonly anexos: PdiAnexosService,
    private readonly exclusao: PdiExclusaoService,
  ) {}

  @Get()
  listar(@Query() query: any, @User() user: any) {
    return this.consulta.listar(query, user);
  }

  @Get('equipe') equipe(@Query() query: any, @User() user: any) {
    return this.operacoes.equipe(query, user);
  }

  @Get('plano-acao/opcoes') opcoesPlanoAcao(@User() user: any) {
    return this.operacoes.opcoesPlanoAcao(user);
  }

  @Patch(':id/previsao-finalizacao') previsaoFinalizacao(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.previsaoFinalizacao(id, body, user);
  }

  @Post() abrir(@Body() body: any, @User() user: any) {
    return this.operacoes.abrir(body, user);
  }

  @Get(':id/superiores') superioresDisponiveis(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: any,
    @User() user: any,
  ) {
    return this.operacoes.superioresDisponiveis(id, query, user);
  }

  @Patch(':id/superior') indicarSuperior(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.indicarSuperior(id, body, user);
  }

  @Post(':id/aprovacao-abertura') aprovarAbertura(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.aprovarAbertura(id, body, user);
  }

  @Post(':id/analisar') analisar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.analisar(id, body, user);
  }

  @Post(':id/acoes') criarAcao(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.acao(id, undefined, body, user);
  }

  @Patch(':id/acoes/:acaoId') acao(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('acaoId', new ParseUUIDPipe()) acaoId: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.acao(id, acaoId, body, user);
  }

  @Post(':id/acompanhamentos') acompanhamento(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.acompanhamento(id, body, user);
  }

  @Post(':id/etapas/:numero/concluir') concluir(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('numero', ParseIntPipe) numero: number,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.concluirEtapa(id, numero, body, user);
  }

  @Post(':id/avaliacoes/:avaliacaoId/respostas') responder(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('avaliacaoId', new ParseUUIDPipe()) avaliacaoId: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.avaliacoes.responder(id, avaliacaoId, body, user);
  }

  @Post(':id/avaliacoes/:avaliacaoId/previa') previaAvaliacao(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('avaliacaoId', new ParseUUIDPipe()) avaliacaoId: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.avaliacoes.responder(
      id,
      avaliacaoId,
      { ...body, concluir: false },
      user,
      true,
    );
  }

  @Post(':id/avaliacoes/:avaliacaoId/vincular-realizada') vincularRealizada(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('avaliacaoId', new ParseUUIDPipe()) avaliacaoId: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.avaliacoes.vincularRealizada(id, avaliacaoId, body, user);
  }

  @Post(':id/cancelar') cancelar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.operacoes.cancelar(id, body, user);
  }

  @Post(':id/anexos')
  @UseInterceptors(
    FileInterceptor('arquivo', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  enviarAnexo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('descricao') descricao: string,
    @User() user: any,
  ) {
    return this.anexos.enviar(id, file, descricao, user);
  }

  @Get(':id/anexos/:anexoId')
  baixarAnexo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('anexoId', new ParseUUIDPipe()) anexoId: string,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return this.anexos.baixar(id, anexoId, user);
  }

  @Get(':id')
  detalhar(@Param('id', new ParseUUIDPipe()) id: string, @User() user: any) {
    return this.consulta.detalhar(id, user);
  }
  @Delete(':id')
  excluir(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.exclusao.excluir(id, body, user);
  }
  @Get(':id/acesso')
  acesso(@Param('id', new ParseUUIDPipe()) id: string, @User() user: any) {
    return this.consulta.acesso(id, user);
  }
}
