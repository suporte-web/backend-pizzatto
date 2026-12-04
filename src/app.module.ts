import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { PopModule } from './pops/pops.module';
import { FileModule } from './file/file.module';
import { InventarioImpressoraModule } from './inventarioImpressoras/inventarioImpressoras.module';
import { ToDoModule } from './to-do/to-do.module';
import { GlpiModule } from './glpi/glpi.module';
import { PlantaoModule } from './plantao/plantao.module.';
import { PrismaModule } from './prisma/prisma.module';
import { AssinaturasEmailModule } from './assinaturasEmail/assinaturasEmail.module';
import { AssinaturaPadraoModule } from './assinaturaPadrao/assinaturaPadrao.module';
import { CalendarioModule } from './calendario/calendario.module';
import { PoliticasModule } from './politicas/politicas.module';
import { PoliticasAceitesModule } from './politicaAceites/politicaAceites.module';
import { PaginaInstitucionalModule } from './paginaInstitucional/paginaInstitucional.module';
import { BibliotecaMarcaModule } from './bibliotecaMarca/bibliotecaMarca.module';
import { RecrutamentoInternoModule } from './recrutamentoInterno/recrutamentoInterno.module';
import { RecrutamentoInternoCandidatoModule } from './recrutamentoInternoCandidato/recrutamentoInternoCandidato.module';
import { MotivosReprovacaoModule } from './motivosReprovacao/motivosReprovacao.module';
import { GestaoDocumentosModule } from './gestaoDocumentos/gestaoDocumentos.module';
import { ScheduleModule } from '@nestjs/schedule';
import { CasesSucessoModule } from './casesSucesso/casesSucesso.module';
import { BeneficiosModule } from './beneficios/beneficios.module';
import { CnpjConsultaModule } from './cnpjConsulta/cnpjConsulta.module';
import { KmmDatabaseModule } from './database/kmm/kmm-database.module';
import { AniversariantesKmmModule } from './aniversariantesKmm/aniversariantesKmm.module';
import { FotoPerfilWhatsappModule } from './fotoPerfilWhatsapp/fotoPerfilWhatsapp.module';
import { FotoPerfilWhatsappPadraoModule } from './fotoPerfilWhatsappPadrao/fotoPerfilWhatsappPadrao.module';
import { GestaoLicencasModule } from './gestaoLicencas/gestaoLicencas.module';
import { FeedModule } from './feed/feed.module';
import { SaudeEmDiaModule } from './saudeEmDia/saudeEmDia.module';
import { SegurancaEmAcaoModule } from './segurancaEmAcao/segurancaEmAcao.module';
import { FeriadosModule } from './feriados/feriados.module';
import { FeriasModule } from './ferias/ferias.module';
import { VeiculoProprietarioModule } from './veiculoProprietario/veiculoProprietario.module';
import { AvaliacaoFornecedoresModule } from './avaliacaoFornecedores/avaliacaoFornecedores.module';
import { ContasEmailModule } from './contasEmail/contasEmail.module';
import { PdiModule } from './pdi/pdi.module';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    PopModule,
    FileModule,
    InventarioImpressoraModule,
    ContasEmailModule,
    PdiModule,
    GlpiModule,
    ToDoModule,
    PlantaoModule,
    AssinaturasEmailModule,
    AssinaturaPadraoModule,
    CalendarioModule,
    PoliticasModule,
    PoliticasAceitesModule,
    PaginaInstitucionalModule,
    BibliotecaMarcaModule,
    RecrutamentoInternoModule,
    RecrutamentoInternoCandidatoModule,
    MotivosReprovacaoModule,
    GestaoDocumentosModule,
    CasesSucessoModule,
    BeneficiosModule,
    CnpjConsultaModule,
    KmmDatabaseModule,
    AniversariantesKmmModule,
    FotoPerfilWhatsappModule,
    FotoPerfilWhatsappPadraoModule,
    GestaoLicencasModule,
    FeedModule,
    SaudeEmDiaModule,
    SegurancaEmAcaoModule,
    FeriadosModule,
    FeriasModule,
    VeiculoProprietarioModule,
    AvaliacaoFornecedoresModule,
    ScheduleModule.forRoot(),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
