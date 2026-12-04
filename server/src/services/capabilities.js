// Role -> allowed actions. Super can do everything; staff is a limited operator.
// On top of the role, the super admin can grant individual team members extra actions.
const STAFF = new Set(['view', 'operate', 'view_reports']);
const RETAILER = new Set([...STAFF, 'create_device', 'create_plan',
  'set_automation', 'set_app_policy', 'set_restrictions', 'sms_command', 'run_automation', 'manage_admins']);

// What the super admin may hand to a team member. release_device = remove the client app
// from a phone; view_kyc = read full PAN/Aadhaar; all_retailers = work across every store.
export const GRANTABLE = ['release_device', 'view_kyc', 'create_device', 'create_plan', 'set_app_policy',
  'set_restrictions', 'sms_command', 'all_retailers'];

// Note: license-key creation is super-only (enforced in the route); no retailer capability for it.
export const ROLES = ['super', 'retailer', 'staff'];

export function can(role, action, permissions = []) {
  if (role === 'super') return true;
  if (Array.isArray(permissions) && permissions.includes(action) && GRANTABLE.includes(action)) return true;
  if (role === 'retailer') return RETAILER.has(action);
  if (role === 'staff') return STAFF.has(action);
  return false;
}

export function capabilitiesOf(role, permissions = []) {
  const all = [...new Set([...RETAILER, ...GRANTABLE, 'manage_license_keys', 'manage_team'])];
  return all.filter(a => can(role, a, permissions));
}

// Use AFTER requireAdmin.
export const requireCapability = (action) => (req, res, next) => {
  if (!can(req.admin?.role, action, req.admin?.permissions)) return res.status(403).json({ error: 'forbidden' });
  next();
};
