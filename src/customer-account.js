// Conta do cliente: agrupa as vendas fiado (contas `sale_credit`) por cliente cadastrado.
export const MAX_CREDIT_DAY = 28;
export const validCreditDay = (v) => Number.isInteger(v) && v >= 1 && v <= MAX_CREDIT_DAY;

const paidOf = (account) => account.settlements.reduce((n, x) => n + x.amount, 0);
const outstanding = (account) => account.amount - paidOf(account);
const isCredit = (account, customerId) =>
  account.category === 'sale_credit' && !account.cancelled && account.customerId === customerId;

// Compras do mês vencem no dia fixo do mês seguinte.
export function nextCreditDue(today, creditDay) {
  if (!validCreditDay(creditDay)) return today;
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month, creditDay)).toISOString().slice(0, 10);
}

export function openCredits(accounts, customerId) {
  return accounts
    .filter((a) => isCredit(a, customerId) && outstanding(a) > 0)
    .sort((a, b) => a.due.localeCompare(b.due) || a.createdAt - b.createdAt);
}

// Quita primeiro o vencimento mais antigo; a última conta alcançada pode ficar parcial.
export function allocateCredit(accounts, customerId, amount) {
  const parts = [];
  let left = amount;
  for (const account of openCredits(accounts, customerId)) {
    if (!left) break;
    const part = Math.min(left, outstanding(account));
    parts.push({ account, amount: part });
    left -= part;
  }
  return { parts, left };
}

export function customerStatement(accounts, customerId, today) {
  const sales = accounts
    .filter((a) => isCredit(a, customerId))
    .map((a) => ({
      id: a.id,
      name: a.name,
      at: a.createdAt,
      due: a.due,
      amount: a.amount,
      paid: paidOf(a),
      balance: outstanding(a),
      overdue: outstanding(a) > 0 && a.due < today,
    }))
    .sort((a, b) => b.at - a.at);
  // Um recebimento único pode quitar várias vendas; no extrato ele aparece uma vez só.
  const payments = new Map();
  for (const a of accounts.filter((x) => isCredit(x, customerId)))
    for (const x of a.settlements) {
      const key = x.batchId || x.id;
      const entry = payments.get(key) || { id: key, at: x.at, method: x.method, amount: 0, sales: 0 };
      entry.amount += x.amount;
      entry.sales++;
      payments.set(key, entry);
    }
  return {
    sales,
    payments: [...payments.values()].sort((a, b) => b.at - a.at),
    balance: sales.reduce((n, v) => n + v.balance, 0),
    overdue: sales.reduce((n, v) => n + (v.overdue ? v.balance : 0), 0),
    open: sales.filter((v) => v.balance > 0).length,
  };
}

// Sem busca, lista só quem deve; com busca, qualquer cliente cadastrado.
export function customerBalances(accounts, customers, today, query = '') {
  const q = query.trim().toLocaleLowerCase('pt-BR');
  const totals = new Map();
  for (const a of accounts) {
    if (a.category !== 'sale_credit' || a.cancelled) continue;
    const value = outstanding(a);
    if (value <= 0) continue;
    const t = totals.get(a.customerId) || { balance: 0, overdue: 0, open: 0 };
    t.balance += value;
    t.open++;
    if (a.due < today) t.overdue += value;
    totals.set(a.customerId, t);
  }
  return customers
    .map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone || '',
      creditDay: c.creditDay || null,
      ...(totals.get(c.id) || { balance: 0, overdue: 0, open: 0 }),
    }))
    .filter((c) => (q ? c.name.toLocaleLowerCase('pt-BR').includes(q) || c.phone.includes(q) : c.balance > 0))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name, 'pt-BR'));
}
