import { Module } from '@nestjs/common';
import { AuthModule } from '@/auth/auth.module';
import { PrismaService } from '@/prisma/prisma.service';
import { KmmDatabaseModule } from '@/database/kmm/kmm-database.module';
import { FeriasController } from './ferias.controller';
import { PeriodoAquisitivoFeriasService } from './periodoAquisitivoFerias.service';
import { PeriodosAdministracaoService } from './periodosAdministracao.service';
import { AfastamentoFeriasService } from './afastamentoFerias.service';
import { ReplanejamentoFeriasService } from './replanejamentoFerias.service';
import { PeriodosAdministracaoController } from './periodosAdministracao.controller';
import { FeriasRegrasService } from './feriasRegras.service';
import { SolicitacaoFeriasService } from './solicitacaoFerias.service';
import { HttpModule } from '@nestjs/axios';
import { StatusFeriasService } from './statusFerias.service';
import { AlertasFeriasService } from './alertasFerias.service';
import { FeriasEmailService } from './feriasEmail.service';
import { FeriasSchedulerService } from './feriasScheduler.service';
import { AniversariantesKmmModule } from '@/aniversariantesKmm/aniversariantesKmm.module';
import { EmailModule } from '../email/email.module';
import { FeriasNotificacoesService } from './feriasNotificacoes.service';

@Module({
  imports: [
    EmailModule,
    AuthModule,
    HttpModule,
    KmmDatabaseModule,
    AniversariantesKmmModule,
  ],
  controllers: [FeriasController, PeriodosAdministracaoController],
  providers: [
    FeriasNotificacoesService,
    PeriodoAquisitivoFeriasService,
    PeriodosAdministracaoService,
    AfastamentoFeriasService,
    ReplanejamentoFeriasService,
    FeriasRegrasService,
    SolicitacaoFeriasService,
    StatusFeriasService,
    PrismaService,
    AlertasFeriasService,
    FeriasEmailService,
    FeriasSchedulerService,
  ],
})
export class FeriasModule {}
