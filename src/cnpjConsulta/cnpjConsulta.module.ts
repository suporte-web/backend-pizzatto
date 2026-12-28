import { Module } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { CnpjConsultaController } from './cnpjConsulta.controller';
import { CnpjConsultaService } from './cnpjConsulta.service';
import { AuthModule } from '@/auth/auth.module';
import { CnpjSimplesService } from './cnpj-simples.service';
import { CnpjaService } from './cnpja.service';
import { CnpjaConsultaController } from './cnpja.controller';

@Module({
  imports: [AuthModule],
  controllers: [CnpjConsultaController, CnpjaConsultaController],
  providers: [
    CnpjConsultaService,
    CnpjSimplesService,
    CnpjaService,
    PrismaService,
  ],
})
export class CnpjConsultaModule {}
