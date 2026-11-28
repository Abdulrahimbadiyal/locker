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
