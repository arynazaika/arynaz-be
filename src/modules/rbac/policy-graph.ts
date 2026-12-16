import { PERMISSION_CATALOG } from '@/core/security/permission-catalog';

/** Raw rows of the RBAC tables, read in one REPEATABLE READ transaction */
export interface PolicyRows {
  version: string;
  roles: { id: string; name: string }[];
  permissions: { id: string; name: string }[];
  actions: { id: string; permission_id: string; name: string }[];
  grants: {
    id: string;
    role_id: string;
    permission_id: string;
    all_actions: boolean;
  }[];
  grantActions: { grant_id: string; permission_action_id: string }[];
  userRoles: { user_id: string; role_id: string }[];
}

export interface RoleNode {
  id: string;
  name: string;
}

export interface PermissionNode {
  id: string;
  name: string;
  actions: ReadonlyMap<string, string>;
}

export interface GrantNode {
  id: string;
  roleId: string;
  permissionId: string;
  allActions: boolean;
  actionIds: ReadonlySet<string>;
}

/** Full in-memory copy of the RBAC policy */
export interface PolicyGraph {
  roles: ReadonlyMap<string, RoleNode>;
  permissions: ReadonlyMap<string, PermissionNode>;
  grants: ReadonlyMap<string, GrantNode>;
  userRoles: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface BuiltPolicy {
  version: number;
  graph: PolicyGraph;
  /** userId → {'users@read', ...}; users without permissions are absent */
  permissionsByUser: ReadonlyMap<string, ReadonlySet<string>>;
  /** Catalog entries missing from the DB: not an integrity error, see below */
  catalogDrift: string[];
}

export class PolicyIntegrityError extends Error {
  constructor(readonly problems: string[]) {
    super(`RBAC policy graph is invalid: ${problems.join('; ')}`);
    this.name = 'PolicyIntegrityError';
  }
}

/**
 * Builds the policy graph from raw rows and checks its integrity.
 * Throws PolicyIntegrityError if the graph is broken.
 *
 * Only checks what valid admin operations can never produce: a failed
 * check blocks every protected route (including /admin/rbac) with 503,
 * so a check that an admin could trip would lock everyone out.
 * That is why catalog drift is only reported, not treated as an error.
 */
export function buildPolicy(rows: PolicyRows): BuiltPolicy {
  const problems: string[] = [];

  const version = Number(rows.version);
  if (!Number.isSafeInteger(version) || version < 0) {
    problems.push(`invalid policy version ${rows.version}`);
  }

  // --- roles ---
  const roles = new Map<string, RoleNode>();
  const roleNames = new Set<string>();
  for (const r of rows.roles) {
    if (roles.has(r.id)) problems.push(`duplicate role id ${r.id}`);
    if (roleNames.has(r.name)) problems.push(`duplicate role name ${r.name}`);
    roles.set(r.id, { id: r.id, name: r.name });
    roleNames.add(r.name);
  }

  // --- permissions and their actions ---
  const actionsByPermission = new Map<string, Map<string, string>>();
  const permissions = new Map<string, PermissionNode>();
  const permissionNames = new Set<string>();
  for (const p of rows.permissions) {
    if (permissions.has(p.id)) problems.push(`duplicate permission id ${p.id}`);
    if (permissionNames.has(p.name)) {
      problems.push(`duplicate permission name ${p.name}`);
    }
    const actions = new Map<string, string>();
    actionsByPermission.set(p.id, actions);
    permissions.set(p.id, { id: p.id, name: p.name, actions });
    permissionNames.add(p.name);
  }

  /** actionId → permissionId */
  const actionOwner = new Map<string, string>();
  for (const a of rows.actions) {
    const actions = actionsByPermission.get(a.permission_id);
    if (!actions) {
      problems.push(
        `action ${a.id} refers to missing permission ${a.permission_id}`,
      );
      continue;
    }
    if ([...actions.values()].includes(a.name)) {
      problems.push(
        `duplicate action ${a.name} in permission ${a.permission_id}`,
      );
    }
    actions.set(a.id, a.name);
    actionOwner.set(a.id, a.permission_id);
  }

  // --- grants ---
  const grants = new Map<string, GrantNode & { actionIds: Set<string> }>();
  const grantPairs = new Set<string>();
  for (const g of rows.grants) {
    if (!roles.has(g.role_id)) {
      problems.push(`grant ${g.id} refers to missing role ${g.role_id}`);
    }
    if (!permissions.has(g.permission_id)) {
      problems.push(
        `grant ${g.id} refers to missing permission ${g.permission_id}`,
      );
    }
    const pair = `${g.role_id}/${g.permission_id}`;
    if (grantPairs.has(pair)) problems.push(`duplicate grant for ${pair}`);
    grantPairs.add(pair);
    grants.set(g.id, {
      id: g.id,
      roleId: g.role_id,
      permissionId: g.permission_id,
      allActions: g.all_actions,
      actionIds: new Set(),
    });
  }

  for (const ga of rows.grantActions) {
    const grant = grants.get(ga.grant_id);
    if (!grant) {
      problems.push(`grant action refers to missing grant ${ga.grant_id}`);
      continue;
    }
    const owner = actionOwner.get(ga.permission_action_id);
    if (!owner) {
      problems.push(
        `grant ${grant.id} refers to missing action ${ga.permission_action_id}`,
      );
      continue;
    }
    // Foreign keys cannot enforce this one: the action must belong
    // to the same permission as the grant itself.
    if (owner !== grant.permissionId) {
      problems.push(
        `grant ${grant.id} on permission ${grant.permissionId} holds action ${ga.permission_action_id} of permission ${owner}`,
      );
      continue;
    }
    grant.actionIds.add(ga.permission_action_id);
  }

  // --- user roles ---
  const userRoles = new Map<string, Set<string>>();
  for (const ur of rows.userRoles) {
    if (!roles.has(ur.role_id)) {
      problems.push(`user ${ur.user_id} has missing role ${ur.role_id}`);
      continue;
    }
    let set = userRoles.get(ur.user_id);
    if (!set) userRoles.set(ur.user_id, (set = new Set()));
    set.add(ur.role_id);
  }

  if (problems.length > 0) throw new PolicyIntegrityError(problems);

  // --- effective permissions ---
  /** roleId → {'users@read', ...} */
  const permissionsByRole = new Map<string, Set<string>>();
  for (const g of grants.values()) {
    const permission = permissions.get(g.permissionId)!;
    let set = permissionsByRole.get(g.roleId);
    if (!set) permissionsByRole.set(g.roleId, (set = new Set()));
    for (const [actionId, action] of permission.actions) {
      if (g.allActions || g.actionIds.has(actionId)) {
        set.add(`${permission.name}@${action}`);
      }
    }
  }

  const permissionsByUser = new Map<string, Set<string>>();
  for (const [userId, roleIds] of userRoles) {
    const set = new Set<string>();
    for (const roleId of roleIds) {
      for (const key of permissionsByRole.get(roleId) ?? []) set.add(key);
    }
    if (set.size > 0) permissionsByUser.set(userId, set);
  }

  // --- catalog drift (reported, not fatal) ---
  const catalogDrift: string[] = [];
  const byName = new Map([...permissions.values()].map((p) => [p.name, p]));
  for (const [perm, actions] of Object.entries(PERMISSION_CATALOG)) {
    const node = byName.get(perm);
    const present = new Set(node?.actions.values() ?? []);
    for (const action of actions) {
      if (!present.has(action)) catalogDrift.push(`${perm}@${action}`);
    }
  }

  return {
    version,
    graph: { roles, permissions, grants, userRoles },
    permissionsByUser,
    catalogDrift,
  };
}
