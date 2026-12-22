import { Module } from '@nestjs/common';

import { ConfigModule } from '@/core/config/config.module';
import { DatabaseModule } from '@/core/database/database.module';
import { HealthModule } from '@/core/health/health.module';
import { ThrottlerModule } from '@/core/throttler/throttler.module';

import { UsersModule } from '@/modules/users/users.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { SessionsModule } from '@/modules/auth/sessions/sessions.module';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { SECURITY_GUARDS } from '../security/security-guards';
import { RouteAuditService } from '../security/route-audit.service';
import { MailerModule } from '../mailer/mailer.module';
import { RbacModule } from '@/modules/rbac/rbac.module';
import { TransformationsModule } from '@/modules/transformations/transformations.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    HealthModule,
    ThrottlerModule,
    DiscoveryModule,
    UsersModule,
    AuthModule,
    SessionsModule,
    MailerModule,
    RbacModule,
    StorageModule,
    TransformationsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    ...SECURITY_GUARDS.map((useClass) => ({ provide: APP_GUARD, useClass })),
    RouteAuditService,
  ],
})
export class AppModule {}
