-- Ordered migration 0007: full Aadhaar/PAN access is a separate permission.
INSERT INTO permissions (key, description)
VALUES ('kyc.view', 'View full Aadhaar/PAN identifiers')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r CROSS JOIN permissions p
WHERE p.key = 'kyc.view' AND r.name IN ('admin', 'manager', 'accountant')
ON CONFLICT (role_id, permission_id) DO NOTHING;
