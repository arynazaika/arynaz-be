import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';

import { NoOwnership, RequirePermission } from '@/core/security/decorators';

import {
  GrantDto,
  PermissionDto,
  RoleDto,
  SetUserRolesDto,
} from './dto/rbac.dto';
import { RbacAdminService } from './rbac-admin.service';

const Id = (name: string) => Param(name, ParseUUIDPipe);

/** One class-level decorator covers all 14 endpoints */
@Controller('admin/rbac')
@RequirePermission('rbac', 'manage')
@NoOwnership()
export class RbacAdminController {
  constructor(private readonly rbac: RbacAdminService) {}

  // --- roles ---
  @Get('roles')
  listRoles() {
    return this.rbac.listRoles();
  }

  @Post('roles')
  createRole(@Body() dto: RoleDto) {
    return this.rbac.createRole(dto);
  }

  @Put('roles/:roleId')
  updateRole(@Id('roleId') roleId: string, @Body() dto: RoleDto) {
    return this.rbac.updateRole(roleId, dto);
  }

  @Delete('roles/:roleId')
  @HttpCode(204)
  async deleteRole(@Id('roleId') roleId: string) {
    await this.rbac.deleteRole(roleId);
  }

  // --- permissions ---
  @Get('permissions')
  listPermissions() {
    return this.rbac.listPermissions();
  }

  @Post('permissions')
  createPermission(@Body() dto: PermissionDto) {
    return this.rbac.createPermission(dto);
  }

  @Put('permissions/:permissionId')
  updatePermission(@Id('permissionId') id: string, @Body() dto: PermissionDto) {
    return this.rbac.updatePermission(id, dto);
  }

  @Delete('permissions/:permissionId')
  @HttpCode(204)
  async deletePermission(@Id('permissionId') id: string) {
    await this.rbac.deletePermission(id);
  }

  // --- grants ---
  @Get('grants')
  listGrants() {
    return this.rbac.listGrants();
  }

  @Post('grants')
  createGrant(@Body() dto: GrantDto) {
    return this.rbac.createGrant(dto);
  }

  @Put('grants/:grantId')
  updateGrant(@Id('grantId') id: string, @Body() dto: GrantDto) {
    return this.rbac.updateGrant(id, dto);
  }

  @Delete('grants/:grantId')
  @HttpCode(204)
  async deleteGrant(@Id('grantId') id: string) {
    await this.rbac.deleteGrant(id);
  }

  // --- user roles ---
  @Get('users/:userId/roles')
  getUserRoles(@Id('userId') userId: string) {
    return this.rbac.getUserRoles(userId);
  }

  @Put('users/:userId/roles')
  setUserRoles(@Id('userId') userId: string, @Body() dto: SetUserRolesDto) {
    return this.rbac.setUserRoles(userId, dto.roleIds);
  }
}
