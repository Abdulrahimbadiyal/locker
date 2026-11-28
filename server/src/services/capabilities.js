// Role -> allowed actions. Super can do everything; staff is a limited operator.
const STAFF = new Set(['view', 'operate', 'view_reports']);
const RETAILER = new Set([...STAFF, 'create_device', 'create_plan',
  'set_automation', 'set_app_policy', 'set_restrictions', 'sms_command', 'run_automation', 'manage_admins']);

// Note: license-key creation is super-only (enforced in the route); no retailer capability for it.
export const ROLES = ['super', 'retailer', 'staff'];

export function can(role, action) {
  if (role === 'super') return true;
  if (role === 'retailer') return RETAILER.has(action);
  if (role === 'staff') return STAFF.has(action);
  return false;
}

// Use AFTER requireAdmin.
export const requireCapability = (action) => (req, res, next) => {
  if (!can(req.admin?.role, action)) return res.status(403).json({ error: 'forbidden' });
  next();
};
