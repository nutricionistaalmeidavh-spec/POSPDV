export const accountBalance = (account) =>
  account.amount - account.settlements.reduce((n, p) => n + p.amount, 0);

export function accountStatus(account, today) {
  if (account.cancelled) return 'cancelled';
  if (accountBalance(account) === 0) return 'settled';
  if (account.settlements.length) return 'partial';
  return account.due < today ? 'overdue' : 'upcoming';
}

export function filterAccounts(accounts, filters, today) {
  const q = filters.q?.trim().toLocaleLowerCase('pt-BR') || '';
  return accounts.filter(
    (a) =>
      (!filters.kind || filters.kind === a.kind) &&
      (!filters.status || filters.status === accountStatus(a, today)) &&
      (!filters.from || a.due >= filters.from) &&
      (!filters.to || a.due <= filters.to) &&
      (!q ||
        a.name.toLocaleLowerCase('pt-BR').includes(q) ||
        (a.costCenter || '').toLocaleLowerCase('pt-BR').includes(q)),
  );
}

export function financeBuckets(accounts, today) {
  const buckets = { overdue: [], upcoming: [], partial: [], settled: [], cancelled: [] };
  for (const account of accounts) buckets[accountStatus(account, today)].push(account);
  for (const rows of Object.values(buckets)) rows.sort((a, b) => a.due.localeCompare(b.due));
  return buckets;
}

export function projectedFlow(accounts) {
  const flow = { receivable: 0, payable: 0 };
  for (const account of accounts) {
    if (!account.cancelled) flow[account.kind] += accountBalance(account);
  }
  return { ...flow, net: flow.receivable - flow.payable };
}
