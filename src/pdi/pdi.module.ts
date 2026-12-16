import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PdiController } from './pdi.controller';
import { PdiConsultaService } from './pdi-consulta.service';
import { PdiTransacaoService } from './pdi-transacao.service';
import { PdiOperacoesService } from './pdi-operacoes.service';
import { PdiQuestionariosService } from './pdi-questionarios.service';
import { PdiQuestionariosController } from './pdi-questionarios.controller';
import { PdiAvaliacoesService } from './pdi-avaliacoes.service';
import { PdiAnexosService } from './pdi-anexos.service';
import { PdiRegistrosController } from './pdi-registros.controller';
import { PdiRegistrosService } from './pdi-registros.service';
import { PdiPromocaoController } from './pdi-promocao.controller';
import { PdiPromocaoService } from './pdi-promocao.service';
import { PdiZeevClient } from './pdi-zeev.client';
import { PdiRelatorioService } from './pdi-relatorio.service';
import { PdiRelatorioController } from './pdi-relatorio.controller';
import { PdiExclusaoService } from './pdi-exclusao.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [
    PdiRelatorioController,
    PdiQuestionariosController,
    PdiRegistrosController,
    PdiPromocaoController,
    PdiController,
  ],
  providers: [
    PdiRelatorioService,
    PdiConsultaService,
    PdiTransacaoService,
    PdiOperacoesService,
    PdiQuestionariosService,
    PdiAvaliacoesService,
    PdiAnexosService,
    PdiRegistrosService,
    PdiPromocaoService,
    PdiZeevClient,
    PdiExclusaoService,
  ],
})
export class PdiModule {}
