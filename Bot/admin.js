import { RBAC_PERMISSION_IDS, hasRbacPermission } from "./commands.js";

const LEGACY_PERMISSION_MAP = Object.freeze({
  admin: "dashboard.access", control: "dashboard.access", users: "users.read", moderation: "users.moderate", ai: "ai.read", admins: "admins.read", groups: "groups.read", stats: "stats.read", maintenance: "logs.read"
});
const ADMIN_ROLE_RANK = Object.freeze({ primary_owner: 1000, owner: 90, super_admin: 80, admin: 70, moderator: 60, support: 50, watcher: 40, translator: 20, member: 0, restricted: 0 });

export function createAdminPermissions({ OWNER_ID, getAdmin, isOwner }) {
  async function hasPermission(env, userId, permission) {
    if (await isOwner(env, userId)) return true;
    const admin = await getAdmin(env, userId);
    if (!admin) return false;
    let perms = {};
    try { perms = JSON.parse(admin.permissions_json || "{}"); } catch (_) {}
    if (perms.all === true) return true;
    const canonical = LEGACY_PERMISSION_MAP[permission] || permission;
    return hasRbacPermission({ role: admin.role, permissions: perms, permission: canonical, isPrimaryOwner: false });
  }
  function effectiveAdminPermissions(admin) {
    if (!admin) return [];
    let stored = {};
    try { stored = JSON.parse(admin.permissions_json || "{}"); } catch (_) {}
    if (stored.all === true) return [...RBAC_PERMISSION_IDS];
    return RBAC_PERMISSION_IDS.filter(permission => hasRbacPermission({ role: admin.role, permissions: stored, permission }));
  }
  async function canManageAdminTarget(env, actorId, targetId) {
    if (await isOwner(env, actorId)) return String(targetId) !== OWNER_ID;
    if (String(actorId) === String(targetId)) return false;
    const actor = await getAdmin(env, actorId);
    const target = await getAdmin(env, targetId);
    if (!actor || !target || target.role === "owner" || target.role === "primary_owner") return false;
    const actorRank = ADMIN_ROLE_RANK[actor.role] ?? 0;
    const targetRank = ADMIN_ROLE_RANK[target.role] ?? 0;
    if (actorRank <= targetRank) return false;
    const actorPermissions = new Set(effectiveAdminPermissions(actor));
    return effectiveAdminPermissions(target).every(permission => actorPermissions.has(permission));
  }
  return { hasPermission, effectiveAdminPermissions, canManageAdminTarget };
}
