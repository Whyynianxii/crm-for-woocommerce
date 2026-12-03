import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { loadAppConfig } from '../../infrastructure/config/app-config';
import { AppModule } from './app.module';

async function exportOpenApi() {
  const config = loadAppConfig({
    ...process.env,
    STORAGE_DRIVER: 'memory',
    QUEUE_DRIVER: 'memory',
    WOO_PROVIDER: 'mock',
    EMAIL_PROVIDER: 'memory',
    LLM_PROVIDER: 'mock',
  });
  const app = await NestFactory.create(AppModule.register({ config }), { logger: false });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('CRM-for-WooCommerce API')
    .setDescription(
      'Hexagonal CRM integrating with WooCommerce REST API v3, HMAC webhooks, automation workflows, and Agentic AI.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  const outPath = path.resolve(process.cwd(), '../../docs/openapi.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(document, null, 2), 'utf8');
  await app.close();
  console.log(`Exported OpenAPI spec to ${outPath}`);
}

exportOpenApi().catch((err) => {
  console.error(err);
  process.exit(1);
});
