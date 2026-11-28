import { describe, it, expect } from 'vitest';
import { planPayload } from './EnrolDevice.jsx';

describe('planPayload', () => {
  it('converts rupees to paise integers', () => {
    expect(planPayload({ totalPrice: 12000, downPayment: 2000, instalmentAmount: 5000, months: 2, startDate: '2026-01-10' }))
      .toEqual({ totalPrice: 1200000, downPayment: 200000, instalmentAmount: 500000, months: 2, startDate: '2026-01-10' });
  });
});
