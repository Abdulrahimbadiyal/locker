import { describe, it, expect } from 'vitest';
import { can } from './capabilities.js';

describe('ui capability gating', () => {
  it('staff keeps operate/view but loses sensitive actions', () => {
    for (const a of ['view', 'operate', 'view_reports']) expect(can('staff', a)).toBe(true);
    for (const a of ['create_device', 'create_plan', 'set_app_policy', 'set_restrictions', 'sms_command', 'set_automation', 'manage_admins', 'manage_license_keys'])
      expect(can('staff', a)).toBe(false);
  });
  it('retailer can manage staff but not license keys', () => {
    expect(can('retailer', 'manage_admins')).toBe(true);
    expect(can('retailer', 'manage_license_keys')).toBe(false);
  });
  it('super can do everything; unknown role nothing', () => {
    expect(can('super', 'manage_license_keys')).toBe(true);
    expect(can(undefined, 'view')).toBe(false);
  });
});
