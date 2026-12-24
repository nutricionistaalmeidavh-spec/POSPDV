import { availableAt, MAIN } from './stock-logistics.js';
import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
import { finance } from './finance.js';
import { today } from './peripherals/batches.js';

const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const text = (v, max = 120) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const int = (v, min = 0) => Number.isSafeInteger(v) && v >= min && v <= 100000000;
const uuid = (v) => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const date = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !isNaN(Date.parse(v)) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const optional = (v, max) => {
  check(v == null || (typeof v === 'string' && v.length <= max), 'Campo inválido');
  return (v || '').trim();
};

export function purchasing(s, action, p, now, move) {
  if (action === 'supplier.save') {
    check(uuid(p.id) && text(p.name), 'Fornecedor inválido');
    const old = s.suppliers.find((v) => v.id === p.id);
    const value = {
      id: p.id,
      name: p.name.trim(),
      document: optional(p.document, 30),
      phone: optional(p.phone, 40),
      email: optional(p.email, 120),
      active: p.active !== false,
    };
    if (old) Object.assign(old, value);
    else s.suppliers.push(value);
    for (const i of s.ingredients) if (i.supplierId === p.id) i.supplier = value.name;
    return old || value;
  }
  const old = s.purchases.find((v) => v.id === p.id);
  if (action === 'purchase.save') {
    check(uuid(p.id) && (!old || old.status === 'draft'), 'Compra indisponível para edição');
    const supplier = s.suppliers.find((v) => v.id === p.supplierId && v.active);
    check(supplier && date(p.due) && date(p.competence), 'Fornecedor ou data inválida');
    check(Array.isArray(p.lines) && p.lines.length > 0 && p.lines.length <= 100, 'Informe os ingredientes');
    const codes = new Set();
    const lines = p.lines.map((line) => {
      check(line && typeof line === 'object', 'Item inválido');
      const ing = s.ingredients.find((v) => v.code === line.code);
      check(ing && !codes.has(line.code) && int(line.qty, 1) && int(line.cost), 'Ingrediente inválido');
      check(ing.unit !== 'un' || line.qty % 1000 === 0, 'Unidades exigem quantidade inteira');
      codes.add(line.code);
      const lot = optional(line.lot, 80);
      check(
        !lot ||
          (date(line.manufactured) &&
            date(line.expires) &&
            line.manufactured <= today(now) &&
            line.expires >= line.manufactured),
        'Datas do lote inválidas',
      );
      return {
        code: ing.code,
        name: ing.name,
        unit: ing.unit,
        qty: line.qty,
        cost: line.cost,
        total: Math.round((line.qty * line.cost) / 1000),
        lot,
        manufactured: lot ? line.manufactured : null,
        expires: lot ? line.expires : null,
      };
    });
    const total = lines.reduce((n, v) => n + v.total, 0);
    check(int(total, 1), 'Total da compra inválido');
    const value = {
      id: p.id,
      supplierId: supplier.id,
      supplierName: supplier.name,
      reference: optional(p.reference, 120),
      due: p.due,
      competence: p.competence,
      total,
      lines,
      status: 'draft',
      createdAt: old?.createdAt || now,
      updatedAt: now,
    };
    if (old) Object.assign(old, value);
    else s.purchases.push(value);
    return old || value;
  }
  check(old, 'Compra não encontrada');
  if (action === 'purchase.cancel') {
    check(old.status === 'draft' && text(p.reason, 500), 'Somente rascunhos podem ser cancelados');
    old.status = 'cancelled';
    old.cancelReason = p.reason.trim();
    old.cancelledAt = now;
    return old;
  }
  if (action === 'purchase.receive') {
    const receipts = old.receipts || [];
    if (p.receiptId != null) {
      check(uuid(p.receiptId), 'Identificador de recebimento inválido');
      const previous = receipts.find((r) => r.id === p.receiptId);
      if (previous) {
        check(JSON.stringify(previous.request) === JSON.stringify(p.lines ?? null), 'Reenvio divergente');
        return old;
      }
    } else if (old.status === 'received' && !p.lines) return old;
    check(['draft', 'partial'].includes(old.status), 'Compra indisponível');
    check(p.expectedUpdatedAt === old.updatedAt, 'Compra alterada; confira novamente');
    check(
      s.suppliers.some((v) => v.id === old.supplierId && v.active),
      'Fornecedor inativo',
    );
    check(
      !p.lines || (uuid(p.receiptId) && Array.isArray(p.lines) && p.lines.length > 0),
      'Recebimento inválido',
    );
    check(old.status !== 'partial' || uuid(p.receiptId), 'Identificador obrigatório');
    const received = (code) =>
      receipts.reduce((n, r) => n + (r.lines.find((l) => l.code === code)?.qty || 0), 0);
    const requested =
      p.lines ??
      old.lines.map((l) => ({ code: l.code, qty: l.qty - received(l.code) })).filter((l) => l.qty > 0);
    check(
      requested.length <= old.lines.length &&
        new Set(requested.map((l) => l?.code)).size === requested.length,
      'Itens repetidos',
    );
    const lines = requested.map((r) => {
      const line = old.lines.find((l) => l.code === r?.code);
      check(line && int(r.qty, 1), 'Item ou quantidade inválida');
      const before = received(line.code);
      check(before + r.qty <= line.qty, 'Quantidade acima do saldo a receber');
      const ing = s.ingredients.find((v) => v.code === line.code);
      check(ing && ing.unit === line.unit && int(ing.qty + r.qty), 'Saldo ou ingrediente inválido');
      check(ing.unit !== 'un' || r.qty % 1000 === 0, 'Unidades exigem quantidade inteira');
      if (line.lot) {
        check(line.expires >= today(now), 'Lote vencido: ' + line.lot);
        const existing = s.batches.find((b) => b.code === line.code && b.lot === line.lot);
        check(
          !existing ||
            (existing.purchaseId === old.id &&
              existing.cost === line.cost &&
              existing.manufactured === line.manufactured &&
              existing.expires === line.expires),
          'Lote já cadastrado com origem ou dados diferentes',
        );
      }
      const total =
        Math.round(((before + r.qty) * line.cost) / 1000) - Math.round((before * line.cost) / 1000);
      return { ...line, qty: r.qty, total };
    });
    check(lines.length > 0, 'Nada a receber');
    const total = lines.reduce((n, l) => n + l.total, 0);
    for (const line of lines) {
      if (line.lot) {
        let b = s.batches.find((x) => x.code === line.code && x.lot === line.lot);
        if (b) {
          move('stock.move', {
            code: line.code,
            kind: 'purchase',
            qty: line.qty,
            cost: line.cost,
            reason: 'Complemento do lote ' + line.lot,
          });
          b.qty += line.qty;
        } else {
          b = move('batch.receive', line);
          b.purchaseId = old.id;
        }
        line.batchId = b.id;
      } else {
        move('stock.move', {
          code: line.code,
          kind: 'purchase',
          qty: line.qty,
          cost: line.cost,
          reason: 'Recebimento de compra: ' + old.supplierName,
        });
      }
      const movement = s.movements.at(-1);
      movement.purchaseId = old.id;
      movement.supplierId = old.supplierId;
      if (p.receiptId) movement.receiptId = p.receiptId;
    }
    let accountId = null;
    if (total > 0) {
      const account = finance(
        s,
        'finance.create',
        {
          kind: 'payable',
          category: 'inventory',
          name: ('Compra: ' + old.supplierName).slice(0, 120),
          amount: total,
          due: old.due,
          competence: old.competence,
        },
        now,
      );
      account.purchaseId = old.id;
      account.supplierId = old.supplierId;
      if (p.receiptId) account.receiptId = p.receiptId;
      accountId = account.id;
      old.accountId = account.id;
    }
    old.receipts = [
      ...receipts,
      { id: p.receiptId || old.id, request: p.lines ?? null, lines, total, accountId, at: now },
    ];
    old.updatedAt = Math.max(now, old.updatedAt + 1);
    const complete = old.lines.every(
      (l) => received(l.code) + (lines.find((x) => x.code === l.code)?.qty || 0) === l.qty,
    );
    old.status = complete ? 'received' : 'partial';
    if (complete) old.receivedAt = now;
    return old;
  }
  if (action === 'purchase.return') {
    check(uuid(p.returnId) && text(p.reason, 500), 'Devolução inválida');
    const returns = old.returns || [];
    const signature = JSON.stringify({ receiptId: p.receiptId, lines: p.lines, reason: p.reason });
    const previous = returns.find((r) => r.id === p.returnId);
    if (previous) {
      check(previous.signature === signature, 'Reenvio de devolução divergente');
      return old;
    }
    const receipt = (old.receipts || []).find((r) => r.id === p.receiptId);
    check(
      receipt &&
        Array.isArray(p.lines) &&
        p.lines.length &&
        new Set(p.lines.map((l) => l?.code)).size === p.lines.length,
      'Recebimento inválido',
    );
    const lines = p.lines.map((r) => {
      const original = receipt.lines.find((l) => l.code === r?.code);
      check(original && int(r.qty, 1), 'Item ou quantidade inválida');
      const returned = returns
        .filter((x) => x.receiptId === receipt.id)
        .reduce((n, x) => n + (x.lines.find((l) => l.code === r.code)?.qty || 0), 0);
      check(returned + r.qty <= original.qty, 'Quantidade acima do saldo devolvível');
      const i = s.ingredients.find((x) => x.code === r.code);
      check(i && i.qty >= r.qty && (i.unit !== 'un' || r.qty % 1000 === 0), 'Estoque insuficiente');
      const batch = original.batchId ? s.batches.find((b) => b.id === original.batchId) : null;
      if (original.lot)
        check(
          batch && availableAt(s, MAIN, i.code, batch.id) >= r.qty,
          'Saldo livre do lote insuficiente no estoque principal',
        );
      else
        check(
          availableAt(s, MAIN, i.code, null) >= r.qty,
          'Saldo livre sem lote insuficiente no estoque principal',
        );
      const total =
        Math.round(((returned + r.qty) * original.total) / original.qty) -
        Math.round((returned * original.total) / original.qty);
      return { code: r.code, qty: r.qty, total, batchId: batch?.id || null, cost: original.cost };
    });
    const total = lines.reduce((n, l) => n + l.total, 0);
    const payable = receipt.accountId && s.accounts.find((a) => a.id === receipt.accountId && !a.cancelled);
    check(!total || payable, 'Conta do recebimento indisponível');
    const settled = payable?.settlements.reduce((n, x) => n + x.amount, 0) || 0;
    const offset = Math.min(total, (payable?.amount || 0) - settled);
    for (const l of lines) {
      const i = s.ingredients.find((x) => x.code === l.code);
      if (l.batchId) s.batches.find((b) => b.id === l.batchId).qty -= l.qty;
      i.qty -= l.qty;
      s.movements.push({
        id: randomUUID(),
        code: l.code,
        kind: 'supplier_return',
        delta: -l.qty,
        reason: p.reason.trim(),
        at: now,
        balance: i.qty,
        unitCost: l.cost,
        purchaseId: old.id,
        receiptId: receipt.id,
        returnId: p.returnId,
        batchId: l.batchId,
      });
    }
    if (offset) {
      payable.amount -= offset;
      payable.purchaseReturnOffset = (payable.purchaseReturnOffset || 0) + offset;
    }
    let refundAccountId = null;
    if (total > offset) {
      const refund = {
        id: randomUUID(),
        kind: 'receivable',
        category: 'inventory_return',
        name: ('Crédito fornecedor: ' + old.supplierName).slice(0, 120),
        amount: total - offset,
        due: old.due,
        competence: today(now),
        createdAt: now,
        settlements: [],
        cancelled: false,
        purchaseId: old.id,
        supplierId: old.supplierId,
        returnId: p.returnId,
      };
      s.accounts.push(refund);
      refundAccountId = refund.id;
    }
    old.returns = [
      ...returns,
      {
        id: p.returnId,
        receiptId: receipt.id,
        signature,
        lines,
        total,
        offset,
        refundAccountId,
        reason: p.reason.trim(),
        at: now,
      },
    ];
    old.updatedAt = Math.max(now, old.updatedAt + 1);
    return old;
  }
  throw new RuleError('Operação de compras desconhecida');
}
