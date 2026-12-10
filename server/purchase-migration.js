// Reconstitui apenas recebimentos completos anteriores ao controle de parcelas.
// Nunca movimenta estoque, liquida contas ou inventa vínculos de lote.
export function migrateLegacyPurchases(s) {
  const changed = { purchases: false, accounts: false, movements: false };
  for (const p of s.purchases || []) {
    if (p.status !== 'received' || p.receipts !== undefined) continue;
    const a = s.accounts.find((v) => v.id === p.accountId && v.purchaseId === p.id);
    const lines = [];
    const movements = [];
    let reason = '';
    if (!a || a.cancelled || a.kind !== 'payable' || a.amount !== p.total || a.receiptId)
      reason = 'Conta original ausente ou divergente';
    if (
      !Number.isSafeInteger(p.receivedAt) ||
      !p.lines?.length ||
      p.lines.reduce((n, l) => n + l.total, 0) !== p.total
    )
      reason = 'Dados originais do recebimento incompletos';
    for (const l of p.lines || []) {
      const matches = s.movements.filter(
        (m) => m.purchaseId === p.id && m.code === l.code && m.kind === 'purchase' && m.delta === l.qty,
      );
      const batches = l.lot
        ? s.batches.filter((b) => b.purchaseId === p.id && b.code === l.code && b.lot === l.lot)
        : [];
      if (matches.length !== 1 || matches[0].receiptId || (l.lot && batches.length !== 1)) {
        reason = 'Origem da movimentação ou lote não comprovada';
        break;
      }
      lines.push({ ...l, batchId: batches[0]?.id || null });
      movements.push(matches[0]);
    }
    if (reason) {
      if (p.migrationWarning !== reason) {
        p.migrationWarning = reason;
        changed.purchases = true;
      }
      continue;
    }
    p.receipts = [{ id: p.id, request: null, lines, total: p.total, accountId: a.id, at: p.receivedAt }];
    delete p.migrationWarning;
    a.receiptId = p.id;
    for (const m of movements) m.receiptId = p.id;
    changed.purchases = changed.accounts = changed.movements = true;
  }
  return Object.keys(changed).filter((k) => changed[k]);
}
