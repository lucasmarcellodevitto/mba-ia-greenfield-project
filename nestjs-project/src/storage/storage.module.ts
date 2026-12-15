import { DynamicModule, Module } from '@nestjs/common';
import { s3ClientProviders } from './storage.clients';
import { StorageBootstrapService } from './storage-bootstrap.service';
import { StorageService } from './storage.service';

@Module({})
export class StorageModule {
  /** API process: also ensures the private bucket exists on bootstrap. */
  static forApi(): DynamicModule {
    return {
      module: StorageModule,
      providers: [
        ...s3ClientProviders,
        StorageService,
        StorageBootstrapService,
      ],
      exports: [StorageService],
    };
  }

  /** Worker process: storage access only, no bucket bootstrap. */
  static forWorker(): DynamicModule {
    return {
      module: StorageModule,
      providers: [...s3ClientProviders, StorageService],
      exports: [StorageService],
    };
  }
}
