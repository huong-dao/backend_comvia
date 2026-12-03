import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express'; // Import thêm dòng này
import { join } from 'path'; // Import thêm dòng này
import { AppModule } from './app.module';

async function bootstrap() {
  // const app = await NestFactory.create(AppModule);
  // rawBody: Zalo event webhooks are signed over the exact JSON bytes sent
  // (X-ZEvent-Signature), so the unparsed body must be kept (req.rawBody).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  app.setGlobalPrefix('api/v1');
  // --- THÊM DÒNG NÀY ĐỂ PUBLIC THƯ MỤC ẢNH ---
  app.useStaticAssets(join(process.cwd(), 'public'), {
    prefix: '/public/', // URL sẽ là http://localhost:3000/public/qrcodes/file.png
  });
  // ------------------------------------------
  // Site-verification files (e.g. Zalo domain verification) must live at the
  // domain root: https://api.comvia.cloud/<file>.html. Only files committed in
  // site-verification/ are exposed; no directory index, no dotfiles.
  app.useStaticAssets(join(process.cwd(), 'site-verification'), {
    index: false,
    dotfiles: 'ignore',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: ['https://app.comvia.cloud'],
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-api-key',
      'x-workspace-id',
    ],
    credentials: false, // bạn dùng JWT bearer, không dùng cookie
  });

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
