import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker/worker.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Lets SIGTERM close BullMQ workers and DB connections gracefully.
  app.enableShutdownHooks();
  new Logger('VideoWorker').log('Worker context initialized');
}
void bootstrap();
