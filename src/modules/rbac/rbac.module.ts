import { Module } from '@nestjs/common';

import { PolicySnapshotService } from './policy-snapshot.service';
import { RbacAdminController } from './rbac-admin.controller';
import { RbacAdminService } from './rbac-admin.service';
import { RbacBootstrapService } from './rbac-bootstrap.service';

@Module({
  controllers: [RbacAdminController],
  providers: [RbacBootstrapService, PolicySnapshotService, RbacAdminService],
  exports: [PolicySnapshotService, RbacAdminService],
})
export class RbacModule {}
