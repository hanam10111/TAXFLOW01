-- Đợt 5: quyền xuất danh sách nhân viên. Cấp cho Super Admin / Admin của mọi tổ chức đã có (tổ chức tạo sau nhận qua SYSTEM_ROLES). Idempotent.
INSERT INTO permissions (key, module, action, description) VALUES
  ('employee:export', 'employee', 'export', 'Xuất danh sách nhân viên')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions ("roleId", "permissionId")
SELECT r.id, p.id FROM roles r JOIN permissions p ON (p.key = 'employee:export' AND r.key IN ('SUPER_ADMIN','ADMIN'))
WHERE r."isSystem" = true
ON CONFLICT DO NOTHING;
