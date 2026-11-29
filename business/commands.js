/* Independent command framework for the Telegram Business account. */
export const ADMIN_CATEGORIES = [["account", "أوامر الحساب"]];
export const ADMIN_COMMANDS = [
  { name: "businesshelp", category: "account", description: "عرض أوامر مساعد الحساب", usage: "/businesshelp", permission: "basic", labels: { ar: "مساعدة" } },
  { name: "businesscommands", category: "account", description: "عرض قائمة أوامر الحساب", usage: "/businesscommands", permission: "basic", labels: { ar: "الأوامر" } },
  { name: "businessinfo", category: "account", description: "عرض معلومات أمر", usage: "/businessinfo اسم_الأمر", permission: "basic", labels: { ar: "معلومات أمر" } }
];
export const CHAT_ONLY_COMMANDS = new Set(ADMIN_COMMANDS.map(c => c.name));
export const WEB_COMMANDS = new Set();
export function parseCommand(input, botUsername = "DakiSchuleBot") {
  const s = String(input || "").trim();
  const m = s.match(/^\/([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9_]+))?(?:\s+([\s\S]*))?$/);
  if (!m || (m[2] && m[2].toLowerCase() !== botUsername.toLowerCase())) return null;
  return { name: m[1].toLowerCase(), args: (m[3] || "").trim() };
}
export async function ensureTelegramCommands() { return false; }
export function listCommands({category, query} = {}) {
  const q=String(query||"").trim().toLowerCase();
  return ADMIN_COMMANDS.filter(c=>(!category||c.category===category)&&(!q||[c.name,c.description,c.usage].join(" ").toLowerCase().includes(q))).map(c=>({...c,web_enabled:false,chat_only:true}));
}
export function describeCommand(name) { return listCommands({query:String(name||"").replace(/^\//,"")}).find(c=>c.name===String(name||"").replace(/^\//,"").toLowerCase())||null; }
export function authorizeCommand(name) { return ADMIN_COMMANDS.some(c=>c.name===name)?{allowed:true,reason:"business_command"}:{allowed:false,reason:"unknown_command"}; }
export function createCommandSystem(deps = {}) {
  const execute = async (env,msg,business,actorId,command) => {
    const item=ADMIN_COMMANDS.find(c=>c.name===command?.name);
    if(!item)return false;
    const send=deps.sendMessage;
    if(typeof send!=="function")return false;
    const opts=typeof deps.replyOptions==="function"?deps.replyOptions(msg,business):{};
    let response;
    if(item.name==="businesshelp") response="أوامر مساعد الحساب:\n/businesshelp — المساعدة\n/businesscommands — قائمة الأوامر\n/businessinfo اسم_الأمر — معلومات الأمر";
    else if(item.name==="businesscommands") response="أوامر حساب Business المستقلة:\n\n"+ADMIN_COMMANDS.map(c=>`/${c.name} — ${c.description}`).join("\n");
    else { const d=describeCommand(command.args.split(/\s+/)[0]); response=d?`/${d.name}\n${d.description}\nالاستخدام: ${d.usage}`:"لم يتم العثور على الأمر. استخدم /businesscommands."; }
    await send(env,msg.chat.id,response,opts); return true;
  };
  return { execute, list:listCommands, describe:describeCommand, authorize:authorizeCommand };
}
export function listCommandsLegacy(){return listCommands();}
export function describeCommandLegacy(name){return describeCommand(name);}
export function authorizeCommandLegacy(name){return authorizeCommand(name);}
export const COMMAND_PERMISSIONS=Object.freeze(Object.fromEntries(ADMIN_COMMANDS.map(c=>[c.name,c.permission])));
export const COMMAND_VERSION="business-commands-1";
export const RBAC_ROLES = Object.freeze({
  owner: { label: { ar: "مالك مفوّض", en: "Delegated owner", de: "Beauftragter Eigentümer", fr: "Propriétaire délégué" }, permissions: ["dashboard.access", "dashboard.overview", "users.read", "users.moderate", "users.ban", "users.erase", "groups.read", "groups.manage", "groups.moderate", "groups.ban", "groups.mute", "groups.kick", "groups.messages.delete", "ai.read", "ai.manage", "ai.toggle", "stats.read", "logs.read", "backup.create", "backup.restore", "admins.read", "admins.manage", "roles.manage", "translations.manage", "security.manage", "commands.manage", "instructions.manage", "broadcast.send"] },
  super_admin: { label: { ar: "مشرف عام", en: "Super admin", de: "Superadministrator", fr: "Super administrateur" }, permissions: ["dashboard.access", "dashboard.overview", "users.read", "users.moderate", "users.ban", "groups.read", "groups.manage", "groups.moderate", "groups.ban", "groups.mute", "groups.kick", "groups.messages.delete", "ai.read", "ai.manage", "ai.toggle", "instructions.manage", "admins.manage", "roles.manage", "stats.read", "logs.read"] },
  admin: { label: { ar: "مشرف", en: "Administrator", de: "Administrator", fr: "Administrateur" }, permissions: ["dashboard.access", "dashboard.overview", "users.read", "users.moderate", "users.ban", "groups.read", "groups.moderate", "groups.ban", "groups.mute", "groups.kick", "groups.messages.delete", "ai.read", "instructions.manage", "stats.read"] },
  moderator: { label: { ar: "مشرف مجموعات", en: "Moderator", de: "Moderator", fr: "Modérateur" }, permissions: ["dashboard.access", "dashboard.overview", "groups.read", "groups.moderate", "groups.mute", "groups.kick", "groups.messages.delete", "stats.read"] },
  support: { label: { ar: "الدعم الفني", en: "Support", de: "Support", fr: "Assistance" }, permissions: ["dashboard.access", "dashboard.overview", "groups.read", "groups.mute", "stats.read", "users.read"] },
  watcher: { label: { ar: "مراقب / عضو مميز", en: "Watcher", de: "Beobachter", fr: "Observateur" }, permissions: ["dashboard.access", "dashboard.overview", "stats.read"] },
  translator: { label: { ar: "مترجم", en: "Translator", de: "Übersetzer", fr: "Traducteur" }, permissions: ["dashboard.access", "dashboard.overview", "translations.manage"] },
  member: { label: { ar: "عضو", en: "Member", de: "Mitglied", fr: "Membre" }, permissions: [] },
  restricted: { label: { ar: "مقيّد", en: "Restricted", de: "Eingeschränkt", fr: "Restreint" }, permissions: [] }
});
// Seven assignable dashboard levels. The immutable primary owner is never assignable.
// Watcher is an explicit alias of the read-only translator permission profile.
export const RBAC_ASSIGNABLE_ROLES = Object.freeze({
  owner: RBAC_ROLES.owner,
  super_admin: RBAC_ROLES.super_admin,
  admin: RBAC_ROLES.admin,
  moderator: RBAC_ROLES.moderator,
  support: RBAC_ROLES.support,
  watcher: RBAC_ROLES.watcher
});

export const RBAC_PERMISSION_LABELS = Object.freeze({
  "dashboard.access": { ar: "دخول لوحة التحكم", en: "Dashboard access", de: "Dashboard-Zugriff", fr: "Accès au tableau de bord" },
  "dashboard.overview": { ar: "عرض النظرة العامة", en: "View overview", de: "Übersicht anzeigen", fr: "Voir l’aperçu" },
  "users.read": { ar: "عرض المستخدمين", en: "View users", de: "Benutzer anzeigen", fr: "Voir les utilisateurs" },
  "users.moderate": { ar: "إشراف المستخدمين", en: "Moderate users", de: "Benutzer moderieren", fr: "Modérer les utilisateurs" },
  "users.erase": { ar: "حذف بيانات المستخدم", en: "Erase user data", de: "Benutzerdaten löschen", fr: "Effacer les données utilisateur" },
  "groups.read": { ar: "عرض المجموعات", en: "View groups", de: "Gruppen anzeigen", fr: "Voir les groupes" },
  "groups.manage": { ar: "إدارة المجموعات", en: "Manage groups", de: "Gruppen verwalten", fr: "Gérer les groupes" },
  "groups.moderate": { ar: "الإشراف على المجموعات", en: "Moderate groups", de: "Gruppen moderieren", fr: "Modérer les groupes" },
  "ai.read": { ar: "عرض إعدادات الذكاء الاصطناعي", en: "View AI settings", de: "KI-Einstellungen anzeigen", fr: "Voir les paramètres IA" },
  "ai.manage": { ar: "إدارة الذكاء الاصطناعي", en: "Manage AI", de: "KI verwalten", fr: "Gérer l’IA" },
  "stats.read": { ar: "عرض الإحصاءات", en: "View statistics", de: "Statistiken anzeigen", fr: "Voir les statistiques" },
  "logs.read": { ar: "عرض السجلات", en: "View logs", de: "Protokolle anzeigen", fr: "Voir les journaux" },
  "backup.create": { ar: "إنشاء نسخة احتياطية", en: "Create backup", de: "Backup erstellen", fr: "Créer une sauvegarde" },
  "backup.restore": { ar: "استعادة نسخة احتياطية", en: "Restore backup", de: "Backup wiederherstellen", fr: "Restaurer une sauvegarde" },
  "admins.read": { ar: "عرض المشرفين", en: "View administrators", de: "Administratoren anzeigen", fr: "Voir les administrateurs" },
  "admins.manage": { ar: "إدارة المشرفين", en: "Manage administrators", de: "Administratoren verwalten", fr: "Gérer les administrateurs" },
  "roles.manage": { ar: "إدارة الرتب", en: "Manage roles", de: "Rollen verwalten", fr: "Gérer les rôles" },
  "translations.manage": { ar: "إدارة الترجمات", en: "Manage translations", de: "Übersetzungen verwalten", fr: "Gérer les traductions" },
  "security.manage": { ar: "إدارة الأمان", en: "Manage security", de: "Sicherheit verwalten", fr: "Gérer la sécurité" },
  "commands.manage": { ar: "إدارة الأوامر", en: "Manage commands", de: "Befehle verwalten", fr: "Gérer les commandes" },
  "instructions.manage": { ar: "إدارة التعليمات", en: "Manage instructions", de: "Anweisungen verwalten", fr: "Gérer les instructions" },
  "broadcast.send": { ar: "إرسال الإذاعات", en: "Send broadcasts", de: "Rundnachrichten senden", fr: "Envoyer des diffusions" },
  "ai.toggle": { ar: "تشغيل وإيقاف الذكاء الاصطناعي", en: "Toggle AI", de: "KI ein-/ausschalten", fr: "Activer/désactiver l’IA" },
  "users.ban": { ar: "حظر مستخدم من النظام", en: "Ban users from the assistant", de: "Benutzer sperren", fr: "Bannir des utilisateurs" },
  "groups.ban": { ar: "حظر أعضاء المجموعات", en: "Ban group members", de: "Gruppenmitglieder sperren", fr: "Bannir des membres" },
  "groups.mute": { ar: "كتم أعضاء المجموعات", en: "Mute group members", de: "Gruppenmitglieder stummschalten", fr: "Rendre muets les membres" },
  "groups.kick": { ar: "طرد أعضاء المجموعات", en: "Kick group members", de: "Gruppenmitglieder entfernen", fr: "Expulser des membres" },
  "groups.messages.delete": { ar: "حذف رسائل المجموعات", en: "Delete group messages", de: "Gruppennachrichten löschen", fr: "Supprimer les messages" }
});
export const RBAC_PERMISSION_IDS = Object.freeze(Object.keys(RBAC_PERMISSION_LABELS));
export function rolePermissions(role) { return [...(RBAC_ROLES[role]?.permissions || [])]; }
export function permissionLabel(permission, language = "ar") { return RBAC_PERMISSION_LABELS[permission]?.[language] || RBAC_PERMISSION_LABELS[permission]?.en || permission; }
export function normalizePermissionSet(value) {
  const list = Array.isArray(value) ? value : Object.entries(value || {}).filter(([, enabled]) => enabled === true).map(([key]) => key);
  return [...new Set(list.filter(key => RBAC_PERMISSION_IDS.includes(key)))];
}
export function hasRbacPermission({ role = "member", permissions = {}, permission, isPrimaryOwner = false } = {}) {
  if (isPrimaryOwner) return true;
  if (!RBAC_PERMISSION_IDS.includes(permission)) return false;
  const explicit = normalizePermissionSet(permissions);
  // Explicit lists override role defaults, allowing deliberate restrictions.
  const hasExplicitList = Array.isArray(permissions) || Object.keys(permissions || {}).some(k => RBAC_PERMISSION_IDS.includes(k));
  const granted = hasExplicitList ? explicit : rolePermissions(role);
  return granted.includes(permission);
}

