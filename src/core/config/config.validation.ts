import Joi from 'joi';

import { Config } from './config.types';

const whenSmtp = (schema: Joi.Schema) =>
  schema.when('SMTP_HOST', { is: Joi.exist(), then: Joi.required() });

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
  RBAC_BOOTSTRAP_ADMIN_USER_ID: Joi.string().uuid().empty('').optional(),
});
