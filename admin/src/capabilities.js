// Mirrors server/src/services/capabilities.js so the UI hides actions the role cannot perform.
const STAFF = new Set(['view', 'operate', 'view_reports']);
const RETAILER = new Set([...STAFF, 'create_device', 'create_plan',
  'set_automation', 'set_app_policy', 'set_restrictions', 'sms_command', 'run_automation', 'manage_admins']);

export function can(role, action) {
  if (role === 'super') return true;
  if (role === 'retailer') return RETAILER.has(action);
  if (role === 'staff') return STAFF.has(action);
  return false;
}
