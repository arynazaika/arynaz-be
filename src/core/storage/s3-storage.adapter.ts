import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { Readable } from 'node:stream';

import { AppException } from '../errors/app-exception';
import { StorageAdapter } from './storage.adapter';

export class S3StorageAdapter extends StorageAdapter {
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
  ) {
    super();
  }

  async put(key: string, body: Readable, contentType: string): Promise<void> {
    await new Upload({
      client: this.s3,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      },
    }).done();
  }

  async get(key: string): Promise<Readable> {
    try {
      const res = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      // In Node.js the SDK returns the body as a Readable (with SDK mixins).
      if (!(res.Body instanceof Readable)) {
        throw new Error(`S3 object "${key}" has no readable body`);
      }
      return res.Body;
    } catch (err) {
      if (err instanceof NoSuchKey) throw new AppException('not_found', 404);
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}
