import { Module } from '@nestjs/common';
import { DocSalesClient } from './docsales.client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { DocSalesService } from './docsales.service';
import { AssinaturasArquivosService } from './assinaturas-arquivos.service';
import {
  DocSalesController,
  DocSalesWebhookController,
} from './docsales.controller';

@Module({
  imports: [AuthModule],
  controllers: [DocSalesController, DocSalesWebhookController],
  providers: [
    PrismaService,
    DocSalesClient,
    DocSalesService,
    AssinaturasArquivosService,
  ],
  exports: [DocSalesClient, DocSalesService, AssinaturasArquivosService],
})
export class DocSalesModule {}
