import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageBootstrapService } from './storage-bootstrap.service';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const compile = (storageModule: ReturnType<typeof StorageModule.forApi>) =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
      storageModule,
    ],
  }).compile();

describe('StorageModule', () => {
  it('should compile forApi() with StorageService and the bucket bootstrap', async () => {
    const module = await compile(StorageModule.forApi());

    expect(module.get(StorageService)).toBeInstanceOf(StorageService);
    expect(module.get(StorageBootstrapService)).toBeInstanceOf(
      StorageBootstrapService,
    );
    await module.close();
  });

  it('should compile forWorker() without the bucket bootstrap', async () => {
    const module = await compile(StorageModule.forWorker());

    expect(module.get(StorageService)).toBeInstanceOf(StorageService);
    expect(() => module.get(StorageBootstrapService)).toThrow();
    await module.close();
  });
});
