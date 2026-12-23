export interface Config {
  PORT: number;
  NODE_ENV: 'development' | 'production';

  CORS_ALLOWED_ORIGINS: string;
  LOGIN_CHALLENGE_HMAC_KEY: string;

  /**
   * Cookie secret
   */
  COOKIE_SECRET: string;

  /**
   * Health check options
   */
  HEALTH_CHECK_ENABLED?: boolean;

  /**
   * Throttler options
   */
  THROTTLE_GLOBAL_TTL?: number;
  THROTTLE_GLOBAL_LIMIT?: number;

  /**
   * File conversion: worker pool and quota
   */
  CONVERT_POOL_SIZE?: number;
  CONVERT_QUEUE_MAX?: number;
  CONVERT_TIMEOUT_MS?: number;
  CONVERT_WORKER_HEAP_MB?: number;
  CONVERT_QUOTA_TTL?: number;
  CONVERT_QUOTA_USER_LIMIT?: number;
  CONVERT_QUOTA_IP_LIMIT?: number;

  /**
   * PostgreSQL database options
   */
  POSTGRES_HOST: string;
  POSTGRES_PORT: number;
  POSTGRES_USER: string;
  POSTGRES_PASSWORD: string;
  POSTGRES_DB: string;
  POSTGRES_SYNCHRONIZE?: boolean;
  POSTGRES_LOGGING?: boolean;
  POSTGRES_MIGRATIONS_RUN?: boolean;

  /**
   * JWT options
   */
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;

  FRONTEND_URL: string;
  SMTP_HOST?: string;
  SMTP_PORT?: number;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
  SMTP_FROM?: string;
  REGISTRATION_CONFIRMATION_METHOD?: 'otp' | 'magic_link';
  REGISTRATION_EMAIL_CONFIRMATION_ENABLED?: boolean;
  LOGIN_CONFIRMATION_METHOD?: 'otp' | 'magic_link';
  LOGIN_EMAIL_CONFIRMATION_ENABLED?: boolean;
  RBAC_BOOTSTRAP_ADMIN_USER_ID?: string;

  /**
   * File storage
   */
  STORAGE_DRIVER: 'local' | 's3';
  STORAGE_LOCAL_ROOT?: string;
  S3_BUCKET?: string;
  S3_REGION?: string;
  S3_ENDPOINT?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  S3_FORCE_PATH_STYLE?: boolean;
}
