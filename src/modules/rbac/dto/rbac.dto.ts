import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

const NAME = /^[a-z][a-z0-9._-]{0,63}$/;

/** '  Editor ' → 'editor' ("normalized" in the spec) */
const normalize = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** '' → null (spec: "empty string becomes null") */
const emptyToNull = ({ value }: { value: unknown }): unknown =>
  value === '' ? null : value;

/** POST and PUT /admin/rbac/roles — one DTO: PUT is a full replacement */
export class RoleDto {
  @Transform(normalize)
  @Matches(NAME)
  name: string;

  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(500)
  description?: string | null;
}

export class PermissionDto extends RoleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(64)
  @ArrayUnique()
  @Matches(NAME, { each: true })
  actions: string[];
}

export class GrantDto {
  @IsUUID()
  roleId: string;

  @IsUUID()
  permissionId: string;

  /** Missing or [] → all_actions = true */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @ArrayUnique()
  @IsString({ each: true })
  actions?: string[];
}

export class SetUserRolesDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  roleIds: string[];
}
