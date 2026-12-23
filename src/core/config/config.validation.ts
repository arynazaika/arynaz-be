import Joi from 'joi';

import { Config } from './config.types';

const whenSmtp = (schema: Joi.Schema) =>
  schema.when('SMTP_HOST', { is: Joi.exist(), then: Joi.required() });

const whenS3 = (schema: Joi.Schema) =>
  schema.when('STORAGE_DRIVER', { is: 's3', then: Joi.required() });

export const configValidationSchema = Joi.object<Config>({
  PORT: Joi.number().port().required(),
  NODE_ENV: Joi.string().valid('development', 'production').required(),

  CORS_ALLOWED_ORIGINS: Joi.string().required(),
  LOGIN_CHALLENGE_HMAC_KEY: Joi.string().min(32).required(),

  /**
   * Cookie secret
   */
  COOKIE_SECRET: Joi.string().required(),

  /**
   * Health check options
   */
  HEALTH_CHECK_ENABLED: Joi.boolean().optional().default(false),

  /**
   * Throttler options
   */
  THROTTLE_GLOBAL_TTL: Joi.number().optional().default(10000),
  THROTTLE_GLOBAL_LIMIT: Joi.number().optional().default(10),

  /**
   * File conversion: worker pool and quota
   */
  CONVERT_POOL_SIZE: Joi.number().integer().min(1).default(2),
  CONVERT_QUEUE_MAX: Joi.number().integer().min(1).default(10),
  CONVERT_TIMEOUT_MS: Joi.number().integer().min(1000).default(30000),
  CONVERT_WORKER_HEAP_MB: Joi.number().integer().min(64).default(1024),
  CONVERT_QUOTA_TTL: Joi.number().integer().min(1000).default(60000),
  CONVERT_QUOTA_USER_LIMIT: Joi.number().integer().min(1).default(10),
  CONVERT_QUOTA_IP_LIMIT: Joi.number().integer().min(1).default(30),

  /**
   * PostgreSQL database options
   */
  POSTGRES_HOST: Joi.string().hostname().required(),
  POSTGRES_PORT: Joi.number().port().required(),
  POSTGRES_USER: Joi.string().required(),
  POSTGRES_PASSWORD: Joi.string().required(),
  POSTGRES_DB: Joi.string().required(),
  POSTGRES_SYNCHRONIZE: Joi.boolean().optional().default(false),
  POSTGRES_LOGGING: Joi.boolean().optional().default(false),
  POSTGRES_MIGRATIONS_RUN: Joi.boolean().optional().default(false),

  /**
   * JWT options
   */
  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_REFRESH_SECRET: Joi.string().min(32).required(),
  JWT_ISSUER: Joi.string().required(),
  JWT_AUDIENCE: Joi.string().required(),

  FRONTEND_URL: Joi.string().uri().required(),
  SMTP_HOST: Joi.string().hostname().empty('').optional(),
  SMTP_PORT: Joi.number().port().empty('').default(587),
  SMTP_USER: whenSmtp(Joi.string().empty('')),
  SMTP_PASSWORD: whenSmtp(Joi.string().empty('')),
  SMTP_FROM: whenSmtp(Joi.string().email().empty('')),
  REGISTRATION_CONFIRMATION_METHOD: Joi.string()
    .valid('otp', 'magic_link')
    .default('otp'),
  REGISTRATION_EMAIL_CONFIRMATION_ENABLED: Joi.boolean().default(true),
  LOGIN_CONFIRMATION_METHOD: Joi.string()
    .valid('otp', 'magic_link')
    .default('otp'),
  LOGIN_EMAIL_CONFIRMATION_ENABLED: Joi.boolean().default(false),
  RBAC_BOOTSTRAP_ADMIN_USER_ID: Joi.string().uuid().empty('').optional(),

  STORAGE_DRIVER: Joi.string()
    .valid('local', 's3')
    .default('local')
    .when('NODE_ENV', { is: 'production', then: Joi.valid('s3') }),
  STORAGE_LOCAL_ROOT: Joi.string().default('./storage'),
  S3_BUCKET: whenS3(Joi.string()),
  S3_REGION: whenS3(Joi.string()),
  S3_ENDPOINT: Joi.string().uri().empty('').optional(),
  S3_ACCESS_KEY_ID: whenS3(Joi.string()),
  S3_SECRET_ACCESS_KEY: whenS3(Joi.string()),
  S3_FORCE_PATH_STYLE: Joi.boolean().default(false),
});
