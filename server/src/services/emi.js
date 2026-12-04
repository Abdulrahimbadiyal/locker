function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1 + n, d));
  return base.toISOString().slice(0, 10);
}

export function buildSchedule({ totalPrice, downPayment, instalmentAmount, months, startDate }) {
  const financed = totalPrice - downPayment;
  const rows = [];
  let allocated = 0;
  for (let seq = 1; seq <= months; seq++) {
    const isLast = seq === months;
    const amount = isLast ? financed - allocated : instalmentAmount;
    allocated += amount;
    rows.push({ seq, dueDate: addMonths(startDate, seq), amount });
  }
  return rows;
}

export function isOverdue(inst, now = new Date()) {
  if (inst.paid_at) return false;
  return new Date(inst.due_date + 'T00:00:00Z') < now;
}

export function anyOverdue(instalments, now = new Date()) {
  return instalments.some(i => isOverdue(i, now));
}

export function shouldAutoUnlock({ deviceStatus, instalments, now = new Date() }) {
  return deviceStatus === 'locked' && !anyOverdue(instalments, now);
}

// EMI generator. All money in integer paise. The loan is price - advance (+ the processing
// fee when it is financed rather than paid upfront).
//   none     : zero interest, principal split evenly
//   flat     : interest on the whole principal for the whole term, split evenly
//   reducing : standard EMI formula, interest on the remaining balance each month
export function quote({ price, downPayment = 0, annualRatePct = 0, months, processingFee = 0, feeFinanced = false,
  interestType, startDate }) {
  const ints = [price, downPayment, months, processingFee];
  if (!ints.every(Number.isInteger) || ints.some(n => n < 0)) throw new Error('amounts must be whole, non-negative paise');
  if (months < 1 || months > 120) throw new Error('months must be 1..120');
  if (typeof annualRatePct !== 'number' || !Number.isFinite(annualRatePct) || annualRatePct < 0 || annualRatePct > 100) throw new Error('interest rate must be 0..100');
  if (downPayment > price) throw new Error('advance cannot exceed the price');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '')) throw new Error('startDate must be YYYY-MM-DD');
  const type = annualRatePct === 0 ? 'none' : (interestType === 'flat' ? 'flat' : 'reducing');
  const principal = price - downPayment + (feeFinanced ? processingFee : 0);
  if (principal <= 0) throw new Error('nothing left to finance');
  const rows = [];
  let balance = principal;
  if (type === 'reducing') {
    const r = annualRatePct / 1200, f = Math.pow(1 + r, months);
    const emi = Math.round(principal * r * f / (f - 1));
    for (let seq = 1; seq <= months; seq++) {
      const interest = Math.round(balance * r);
      const princ = seq === months ? balance : Math.min(balance, emi - interest);
      balance -= princ;
      rows.push({ seq, dueDate: addMonths(startDate, seq), amount: princ + interest, principal: princ, interest, balance });
    }
  } else {
    const interestTotal = type === 'flat' ? Math.round(principal * annualRatePct / 100 * months / 12) : 0;
    const pEach = Math.floor(principal / months), iEach = Math.floor(interestTotal / months);
    let iLeft = interestTotal;
    for (let seq = 1; seq <= months; seq++) {
      const last = seq === months;
      const princ = last ? balance : pEach, interest = last ? iLeft : iEach;
      balance -= princ; iLeft -= interest;
      rows.push({ seq, dueDate: addMonths(startDate, seq), amount: princ + interest, principal: princ, interest, balance });
    }
  }
  const interestTotal = rows.reduce((s, x) => s + x.interest, 0);
  const upfront = downPayment + (feeFinanced ? 0 : processingFee);
  return { price, downPayment, processingFee, feeFinanced: !!feeFinanced, annualRatePct, interestType: type, months, startDate,
    principal, emi: rows[0].amount, interestTotal, totalRepayable: principal + interestTotal,
    upfront, totalCost: upfront + principal + interestTotal, rows };
}
