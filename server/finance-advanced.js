import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
import { addMonths } from './recurrence.js';
import { parseOfx } from '../src/ofx.js';

const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const text = (v, max = 120) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const cents = (v, min = 1) => Number.isSafeInteger(v) && v >= min && v <= 100000000;
const civil = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const uuid = (v) => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const day = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
const outstanding = (a) => a.amount - a.settlements.reduce((n, x) => n + x.amount, 0);
export function bankBalance(s, id) {
  const b = s.bankAccounts.find((x) => x.id === id);
  return (
    b.opening +
    s.bankEntries.filter((x) => x.bankId === id && x.status === 'confirmed').reduce((n, x) => n + x.amount, 0)
  );
}
export function advancedFinance(s, action, p, now, finance) {
  const bank = (id) => {
    const b = s.bankAccounts.find((x) => x.id === id && x.active);
    check(b, 'Conta bancária indisponível');
    return b;
  };
  if (action === 'finance.bankSave') {
    check(uuid(p.id) && text(p.name, 80) && ['bank', 'card', 'wallet'].includes(p.type), 'Conta inválida');
    const old = s.bankAccounts.find((x) => x.id === p.id);
    check(Number.isSafeInteger(p.opening) && Math.abs(p.opening) <= 100000000, 'Saldo inicial inválido');
    check(!old || old.opening === p.opening, 'Saldo inicial não pode ser reescrito');
    const v = { id: p.id, name: p.name.trim(), type: p.type, opening: p.opening, active: p.active !== false };
    if (old) Object.assign(old, v);
    else s.bankAccounts.push(v);
    return old || v;
  }
  if (action === 'finance.costCenterSave') {
    check(uuid(p.id) && text(p.name, 80), 'Centro de custo inválido');
    const old = s.costCenters.find((x) => x.id === p.id);
    check(
      !s.costCenters.some((x) => x.id !== p.id && x.name.toLowerCase() === p.name.trim().toLowerCase()),
      'Centro já cadastrado',
    );
    check(!old || old.name === p.name.trim(), 'Preserve o nome histórico; desative e crie outro centro');
    const v = { id: p.id, name: p.name.trim(), active: p.active !== false };
    if (old) Object.assign(old, v);
    else s.costCenters.push(v);
    return old || v;
  }
  if (action === 'finance.ofxImport') {
    bank(p.bankId);
    const entries = parseOfx(p.raw);
    const added = [];
    for (const e of entries) {
      const old = s.bankEntries.find((x) => x.bankId === p.bankId && x.fitid === e.fitid);
      check(!old || (old.amount === e.amount && old.date === e.date), 'FITID divergente do extrato anterior');
      if (!old)
        added.push({ ...e, id: randomUUID(), bankId: p.bankId, status: 'pending', source: 'ofx', at: now });
    }
    s.bankEntries.push(...added);
    return { id: p.bankId, imported: added.length, skipped: entries.length - added.length };
  }
  if (action === 'finance.bankTransfer') {
    check(
      uuid(p.id) && cents(p.amount) && civil(p.date) && p.from !== p.to && text(p.reason, 250),
      'Transferência inválida',
    );
    const previous = s.bankEntries.filter((x) => x.transferId === p.id);
    if (previous.length) {
      check(
        previous.some((x) => x.bankId === p.from && x.amount === -p.amount) &&
          previous.some((x) => x.bankId === p.to && x.amount === p.amount),
        'Transferência divergente',
      );
      return { id: p.id };
    }
    bank(p.from);
    bank(p.to);
    for (const [bankId, amount] of [
      [p.from, -p.amount],
      [p.to, p.amount],
    ]) {
      s.bankEntries.push({
        id: randomUUID(),
        transferId: p.id,
        bankId,
        amount,
        date: p.date,
        description: p.reason.trim(),
        source: 'transfer',
        status: 'confirmed',
        at: now,
      });
    }
    return { id: p.id };
  }
  if (action === 'finance.reconcile') {
    const e = s.bankEntries.find((x) => x.id === p.id && x.source === 'ofx');
    check(e, 'Transação não encontrada');
    if (e.status === 'confirmed') {
      check(e.accountId === p.accountId && e.matchedEntryId === p.matchedEntryId, 'Transação já conciliada');
      return e;
    }
    check(e.status === 'pending', 'Transação indisponível');
    bank(e.bankId);
    if (p.matchedEntryId) {
      const other = s.bankEntries.find(
        (x) =>
          x.id === p.matchedEntryId &&
          x.status === 'confirmed' &&
          x.source === 'transfer' &&
          x.bankId === e.bankId &&
          x.amount === e.amount &&
          !x.statementId,
      );
      check(other, 'Transferência não corresponde ao extrato');
      other.statementId = e.id;
      Object.assign(e, { status: 'matched', matchedEntryId: other.id, reconciledAt: now });
      return e;
    }
    const a = s.accounts.find((x) => x.id === p.accountId);
    check(
      a &&
        !a.cancelled &&
        a.category !== 'service' &&
        (a.kind === 'receivable' ? e.amount > 0 : e.amount < 0),
      'Conta incompatível',
    );
    const amount = Math.abs(e.amount);
    const existing =
      p.settlementId &&
      a.settlements.find(
        (x) => x.id === p.settlementId && !x.bankEntryId && x.method !== 'cash' && x.amount === amount,
      );
    if (p.settlementId) check(existing, 'Liquidação existente incompatível');
    if (!existing) {
      check(
        amount <= outstanding(a),
        'Valor superior ao saldo; selecione liquidação existente ou divida o lançamento',
      );
      finance(s, 'finance.settle', { id: a.id, amount, method: 'other' }, now);
    }
    const settlement = existing || a.settlements.at(-1);
    settlement.bankEntryId = e.id;
    settlement.bankId = e.bankId;
    Object.assign(e, {
      status: 'confirmed',
      accountId: a.id,
      settlementId: settlement.id,
      reconciledAt: now,
    });
    return e;
  }
  if (action === 'finance.recurrenceSave') {
    check(
      uuid(p.id) && text(p.name) && cents(p.amount) && civil(p.start) && civil(p.competence),
      'Regra inválida',
    );
    check(
      ['payable', 'receivable'].includes(p.kind) &&
        (p.kind === 'payable'
          ? ['operating', 'inventory', 'investment', 'other'].includes(p.category)
          : ['other_income', 'other'].includes(p.category)),
      'Categoria inválida',
    );
    check(
      p.costCenter == null || (typeof p.costCenter === 'string' && p.costCenter.length <= 80),
      'Centro inválido',
    );
    const old = s.recurringRules.find((x) => x.id === p.id);
    const v = {
      id: p.id,
      name: p.name.trim(),
      kind: p.kind,
      category: p.category,
      amount: p.amount,
      start: p.start,
      competence: p.competence,
      costCenter: p.costCenter?.trim() || '',
      active: true,
      nextIndex: 0,
    };
    if (old) {
      check(
        old.start === v.start &&
          old.competence === v.competence &&
          old.kind === v.kind &&
          old.category === v.category,
        'Preserve o início e a categoria da regra',
      );
      Object.assign(old, { name: v.name, amount: v.amount, costCenter: v.costCenter });
    } else s.recurringRules.push(v);
    return old || v;
  }
  if (action === 'finance.recurrenceStatus') {
    const rule = s.recurringRules.find((x) => x.id === p.id);
    check(rule && typeof p.active === 'boolean', 'Regra inválida');
    rule.active = p.active;
    return rule;
  }
  if (action === 'finance.recurrenceGenerate') {
    const until = p.until ?? day(now);
    check(civil(until) && until <= addMonths(day(now), 12), 'Limite de geração inválido');
    let count = 0;
    for (const r of s.recurringRules.filter((x) => x.active)) {
      while (addMonths(r.start, r.nextIndex) <= until && count < 1200) {
        const due = addMonths(r.start, r.nextIndex);
        const key = r.id + ':' + r.nextIndex;
        if (!s.accounts.some((a) => a.ruleOccurrence === key)) {
          const a = finance(
            s,
            'finance.create',
            {
              kind: r.kind,
              category: r.category,
              name: r.name,
              amount: r.amount,
              due,
              competence: addMonths(r.competence, r.nextIndex),
              costCenter: r.costCenter,
            },
            now,
          );
          a.ruleOccurrence = key;
          a.recurringRuleId = r.id;
        }
        r.nextIndex++;
        count++;
      }
    }
    return { id: 'recurrences', generated: count };
  }
  if (action === 'finance.interest') {
    const a = s.accounts.find((x) => x.id === p.id);
    check(
      a &&
        !a.cancelled &&
        !['service', 'sale_credit'].includes(a.category) &&
        cents(p.amount) &&
        text(p.reason, 250) &&
        uuid(p.requestId),
      'Acréscimo inválido',
    );
    const previous = s.accounts.find((x) => x.interestRequestId === p.requestId);
    if (previous) {
      check(previous.interestSourceId === a.id && previous.amount === p.amount, 'Acréscimo divergente');
      return previous;
    }
    const entry = finance(
      s,
      'finance.create',
      {
        kind: a.kind,
        category: a.kind === 'payable' ? 'operating' : 'other_income',
        name: ('Juros/multa: ' + a.name).slice(0, 120),
        amount: p.amount,
        due: p.due,
        competence: p.competence,
        costCenter: a.costCenter,
      },
      now,
    );
    Object.assign(entry, { interestSourceId: a.id, interestRequestId: p.requestId, reason: p.reason.trim() });
    return entry;
  }
  throw new RuleError('Operação financeira desconhecida');
}
