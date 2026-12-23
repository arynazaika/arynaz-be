export const PERMISSION_CATALOG = {
  users: [
    'read',
    'read_any',
    'update',
    'update_any',
    'delete',
    'delete_any',
    'list',
    'block',
  ],
  transformations: [
    'convert',
    'history',
    'history_any',
    'download',
    'download_any',
  ],
  rbac: ['manage'],
} as const;

export type PermissionName = keyof typeof PERMISSION_CATALOG;

/** ActionOf<'rbac'> = 'manage' */
export type ActionOf<P extends PermissionName> =
  (typeof PERMISSION_CATALOG)[P][number];

/** 'users@read' | 'users@read_any' | ... | 'rbac@manage' */
export type PermissionKey = {
  [P in PermissionName]: `${P}@${ActionOf<P>}`;
}[PermissionName];
