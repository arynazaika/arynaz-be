import { S3Client } from '@aws-sdk/client-s3';
import { Global, Module } from '@nestjs/common';
import { resolve } from 'node:path';

import { ConfigService } from '@/core/config/config.service';

import { LocalStorageAdapter } from './local-storage.adapter';
import { S3StorageAdapter } from './s3-storage.adapter';
import { StorageCleanupWorker } from './storage-cleanup.worker';
import { StorageAdapter } from './storage.adapter';

@Global()
@Module({
  providers: [
    {
      provide: StorageAdapter,
      inject: [ConfigService],
      useFactory: (config: ConfigService): StorageAdapter => {
        if (config.get('STORAGE_DRIVER') === 's3') {
          const s3 = new S3Client({
            region: config.get('S3_REGION'),
            endpoint: config.get('S3_ENDPOINT') || undefined,
            forcePathStyle:
              String(config.get('S3_FORCE_PATH_STYLE')) === 'true',
            credentials: {
              accessKeyId: config.get('S3_ACCESS_KEY_ID'),
              secretAccessKey: config.get('S3_SECRET_ACCESS_KEY'),
            },
          });
          return new S3StorageAdapter(s3, config.get('S3_BUCKET'));
        }
        return new LocalStorageAdapter(
          resolve(config.get('STORAGE_LOCAL_ROOT')),
        );
      },
    },
    StorageCleanupWorker,
  ],
  exports: [StorageAdapter],
})
export class StorageModule {}
