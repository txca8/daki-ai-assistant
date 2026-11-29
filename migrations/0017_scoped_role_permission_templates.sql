-- Separate role templates by system. Legacy templates are retained for Bot compatibility.
ALTER TABLE role_permission_templates RENAME TO role_permission_templates_legacy;
CREATE TABLE role_permission_templates (
  system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
  role TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(system_scope, role)
);
INSERT INTO role_permission_templates(system_scope, role, permissions_json, updated_by, updated_at)
SELECT 'bot', role, permissions_json, updated_by, updated_at FROM role_permission_templates_legacy;
DROP TABLE role_permission_templates_legacy;
