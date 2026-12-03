import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { loadAppConfig } from './infrastructure/config/app-config';
import { AppModule } from './interfaces/http/app.module';

async function bootstrap() {
  const config = loadAppConfig();
  const app = await NestFactory.create(AppModule.register({ config }), {
    rawBody: true,
  });

  app.use(cookieParser());
  app.enableCors({
    origin: [config.appBaseUrl, 'http://localhost:3000'],
    credentials: true,
  });

  if (config.nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('CRM-for-WooCommerce API')
      .setDescription(
        'Hexagonal CRM integrating with WooCommerce REST API v3, HMAC webhooks, automation workflows, and Agentic AI.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  await app.listen(config.apiPort, '0.0.0.0');
  console.log(`[api] CRM-for-WooCommerce listening on http://localhost:${config.apiPort}`);
}

bootstrap().catch((err) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});
