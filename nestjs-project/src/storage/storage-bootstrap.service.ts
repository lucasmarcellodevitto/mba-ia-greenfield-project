import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { S3_SERVER_CLIENT } from './storage.clients';
import { isS3Error } from './storage.errors';

const ABORT_INCOMPLETE_UPLOAD_DAYS = 7;

@Injectable()
export class StorageBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StorageBootstrapService.name);

  constructor(
    @Inject(S3_SERVER_CLIENT) private readonly client: S3Client,
    @Inject(storageConfig.KEY)
    private readonly storage: ConfigType<typeof storageConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureBucket();
    if (this.storage.manageBucketRules) {
      await this.applyBucketRules();
    }
  }

  private async ensureBucket(): Promise<void> {
    const Bucket = this.storage.bucket;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket }));
      return;
    } catch (error) {
      if (!isS3Error(error, 'NotFound', 'NoSuchBucket')) throw error;
    }

    try {
      await this.client.send(new CreateBucketCommand({ Bucket }));
      this.logger.log(`Created bucket ${Bucket}`);
    } catch (error) {
      if (!isS3Error(error, 'BucketAlreadyOwnedByYou')) throw error;
    }
  }

  private async applyBucketRules(): Promise<void> {
    const Bucket = this.storage.bucket;
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: [this.storage.corsAllowedOrigin],
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedHeaders: ['*'],
              ExposeHeaders: ['ETag'],
            },
          ],
        },
      }),
    );
    await this.client.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: 'abort-incomplete-multipart-uploads',
              Status: 'Enabled',
              Filter: { Prefix: '' },
              AbortIncompleteMultipartUpload: {
                DaysAfterInitiation: ABORT_INCOMPLETE_UPLOAD_DAYS,
              },
            },
          ],
        },
      }),
    );
  }
}
