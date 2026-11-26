import { Module } from '@nestjs/common';
import { RbacBootstrapService } from './rbac-bootstrap.service';

@Module({
  providers: [RbacBootstrapService],
})
export class RbacModule {}
