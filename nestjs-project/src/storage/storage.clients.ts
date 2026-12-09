import { S3Client } from '@aws-sdk/client-s3';
import type { Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';

export const S3_SERVER_CLIENT = Symbol('S3_SERVER_CLIENT');
export const S3_PUBLIC_CLIENT = Symbol('S3_PUBLIC_CLIENT');

export function buildS3Client(
  storage: ConfigType<typeof storageConfig>,
  endpoint: string,
): S3Client {
  return new S3Client({
    endpoint,
    region: storage.region,
    credentials: {
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
    },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export const s3ClientProviders: Provider[] = [
  {
    provide: S3_SERVER_CLIENT,
    inject: [storageConfig.KEY],
    useFactory: (storage: ConfigType<typeof storageConfig>) =>
      buildS3Client(storage, storage.endpoint),
  },
  {
    provide: S3_PUBLIC_CLIENT,
    inject: [storageConfig.KEY],
    useFactory: (storage: ConfigType<typeof storageConfig>) =>
      buildS3Client(storage, storage.publicEndpoint),
  },
];
