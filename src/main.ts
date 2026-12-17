import 'dotenv/config';
import { ValidationPipe, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { join } from 'path';
import { AppModule } from './app.module';
import { documentoFeriasPublico } from './docsales/assinaturas-publico';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: true,
    credentials: true,
  });

  // Documentos de férias são servidos somente pelas rotas autenticadas.
  app.use((req, res, next) => documentoFeriasPublico(req.path) ? res.status(404).end() : next());
  app.useStaticAssets(join(process.cwd(), 'downloads'), {
    prefix: '/downloads/',
  });

  const config = new DocumentBuilder()
    .setTitle('API Pizzatto Infra')
    .setDescription('Documentação da API Pizzatto Infra')
    .setVersion('1.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  const port = Number(process.env.PORT ?? 3000);
  const host = (process.env.HOST ?? 'localhost');
  await app.listen(port, host);

  Logger.log(`Application running on port ${port}`, 'Bootstrap');
}

bootstrap().catch((error) => {
  Logger.error(error, '', 'Bootstrap');
  process.exit(1);
});
