import { act, button, locked, money, feedback } from './ui.js';
import { parseOfx } from './ofx.js';
import { cents, brDate } from './ui-model.js';
import { promptDialog } from './dialogs.js';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
function line(root, name, ...controls) {
  const row = document.createElement('div');
  row.className = 'detail-line';
  const label = document.createElement('span');
  label.textContent = name;
  row.append(label, ...controls);
  root.append(row);
}
function heading(root, text) {
  const h = document.createElement('h3');
  h.textContent = text;
  root.append(h);
}
function empty(root, text) {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  root.append(p);
}
async function choose(rows, title, label) {
  if (!rows.length) throw Error('Nenhum registro disponível');
  const v = await promptDialog(title + '\n' + rows.map((r, i) => i + 1 + ' — ' + label(r)).join('\n'));
  if (!v) return null;
  const selected = rows[Number(v) - 1];
  if (!selected) throw Error('Seleção inválida');
  return selected;
}
export function renderAdvancedFinance(root, s, refresh) {
  root.replaceChildren();
  heading(root, 'Gestão financeira avançada');
  const run = (label, handler) =>
    button(
      label,
      locked(async () => {
        if ((await handler()) === false) return;
        await refresh();
        feedback('Operação registrada.');
      }),
    );
  const banks = (s.bankAccounts || []).filter((b) => b.active);
  const entries = s.bankEntries || [];
  root.append(
    run('Nova conta bancária', async () => {
      const name = await promptDialog('Nome da conta');
      if (!name) return false;
      const opening = await promptDialog('Saldo inicial em reais (pode ser negativo)', '0', {
        inputMode: 'decimal',
      });
      if (opening == null) return false;
      const n = Number(opening.replace(',', '.'));
      if (!Number.isFinite(n)) throw Error('Saldo inválido');
      await act('finance.bankSave', {
        id: crypto.randomUUID(),
        name,
        opening: Math.round(n * 100),
        type: 'bank',
      });
    }),
  );
  for (const b of s.bankAccounts || []) {
    const total =
      b.opening +
      entries.filter((e) => e.bankId === b.id && e.status === 'confirmed').reduce((n, e) => n + e.amount, 0);
    line(
      root,
      b.name + ' · saldo conciliado ' + money(total) + (b.active ? '' : ' · Inativa'),
      run(b.active ? 'Desativar' : 'Ativar', () => act('finance.bankSave', { ...b, active: !b.active })),
    );
  }
  root.append(
    run('Transferência entre contas', async () => {
      const from = await choose(banks, 'Origem', (b) => b.name);
      if (!from) return false;
      const to = await choose(
        banks.filter((b) => b.id !== from.id),
        'Destino',
        (b) => b.name,
      );
      if (!to) return false;
      const raw = await promptDialog('Valor em reais', '', { inputMode: 'decimal' });
      if (!raw) return false;
      const reason = await promptDialog('Descrição da transferência');
      if (!reason) return false;
      await act('finance.bankTransfer', {
        id: crypto.randomUUID(),
        from: from.id,
        to: to.id,
        amount: cents(raw.replace(',', '.')),
        date: today(),
        reason,
      });
    }),
  );
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.ofx,.qfx';
  file.hidden = true;
  root.append(
    file,
    button('Importar OFX', () => file.click()),
  );
  file.onchange = locked(async () => {
    const bank = await choose(banks, 'Conta do extrato', (b) => b.name);
    if (!bank || !file.files[0]) return;
    const raw = await file.files[0].text();
    const preview = parseOfx(raw);
    const total = preview.reduce((n, e) => n + e.amount, 0);
    if (
      !confirm(
        preview.length + ' transações · líquido ' + money(total) + '. Importar sem liquidar automaticamente?',
      )
    )
      return;
    await act('finance.ofxImport', { bankId: bank.id, raw });
    await refresh();
  });
  heading(root, 'Conciliação pendente');
  const pending = entries.filter((x) => x.status === 'pending');
  if (!pending.length)
    empty(root, 'Nenhuma transação bancária aguardando conciliação. Importe um extrato OFX para começar.');
  for (const e of pending) {
    const matches = (s.accounts || []).filter(
      (a) =>
        !a.cancelled && a.category !== 'service' && (a.kind === 'receivable' ? e.amount > 0 : e.amount < 0),
    );
    line(
      root,
      brDate(e.date) + ' · ' + e.description + ' · ' + money(e.amount),
      run('Conciliar', async () => {
        const a = await choose(matches, 'Selecione o lançamento', (a) => a.name + ' · ' + money(a.amount));
        if (!a) return false;
        const prior = a.settlements.filter(
          (p) => !p.bankEntryId && p.method !== 'cash' && p.amount === Math.abs(e.amount),
        );
        let settlementId;
        if (prior.length && confirm('Vincular uma liquidação já registrada?')) {
          const v = await choose(
            prior,
            'Liquidação',
            (p) => new Date(p.at).toLocaleDateString('pt-BR') + ' ' + money(p.amount),
          );
          if (!v) return false;
          settlementId = v.id;
        }
        if (!confirm('Confirmar conciliação de ' + money(e.amount) + '?')) return false;
        await act('finance.reconcile', { id: e.id, accountId: a.id, settlementId });
      }),
      run('Vincular transferência', async () => {
        const other = await choose(
          entries.filter(
            (x) =>
              x.source === 'transfer' && !x.statementId && x.bankId === e.bankId && x.amount === e.amount,
          ),
          'Transferência',
          (x) => x.description,
        );
        if (!other) return false;
        await act('finance.reconcile', { id: e.id, matchedEntryId: other.id });
      }),
    );
  }
  heading(root, 'Centros de custo');
  root.append(
    run('Novo centro de custo', async () => {
      const name = await promptDialog('Nome do centro de custo');
      if (!name) return false;
      await act('finance.costCenterSave', { id: crypto.randomUUID(), name });
    }),
  );
  if (!(s.costCenters || []).length) empty(root, 'Nenhum centro de custo cadastrado.');
  for (const c of s.costCenters || [])
    line(
      root,
      c.name,
      run(c.active ? 'Desativar' : 'Ativar', () =>
        act('finance.costCenterSave', { ...c, active: !c.active }),
      ),
    );
  heading(root, 'Recorrências mensais (sem data de término)');
  root.append(
    run('Nova regra mensal', async () => {
      const name = await promptDialog('Descrição');
      if (!name) return false;
      const raw = await promptDialog('Valor em reais', '', { inputMode: 'decimal' });
      if (!raw) return false;
      const start = await promptDialog('Primeiro vencimento (AAAA-MM-DD)', today());
      if (!start) return false;
      const payable = confirm('Conta a pagar? OK = pagar; Cancelar = receber');
      await act('finance.recurrenceSave', {
        id: crypto.randomUUID(),
        name,
        amount: cents(raw.replace(',', '.')),
        start,
        competence: start,
        kind: payable ? 'payable' : 'receivable',
        category: payable ? 'operating' : 'other_income',
      });
    }),
    run('Gerar competências até hoje', () => act('finance.recurrenceGenerate', {})),
  );
  for (const r of s.recurringRules || [])
    line(
      root,
      r.name + ' · ' + money(r.amount) + ' · ' + (r.active ? 'Ativa' : 'Pausada'),
      run(r.active ? 'Pausar' : 'Retomar', () =>
        act('finance.recurrenceStatus', { id: r.id, active: !r.active }),
      ),
      run('Editar próximos valores', async () => {
        const raw = await promptDialog('Novo valor em reais', (r.amount / 100).toFixed(2), {
          inputMode: 'decimal',
        });
        if (!raw) return false;
        await act('finance.recurrenceSave', { ...r, amount: cents(raw.replace(',', '.')) });
      }),
    );
  root.append(
    run('Registrar juros ou multa', async () => {
      const a = await choose(
        (s.accounts || []).filter((x) => !x.cancelled && !['service', 'sale_credit'].includes(x.category)),
        'Conta original',
        (a) => a.name,
      );
      if (!a) return false;
      const raw = await promptDialog('Valor do acréscimo em reais', '', { inputMode: 'decimal' });
      if (!raw) return false;
      const reason = await promptDialog('Motivo');
      if (!reason) return false;
      await act('finance.interest', {
        id: a.id,
        requestId: crypto.randomUUID(),
        amount: cents(raw.replace(',', '.')),
        due: today(),
        competence: today(),
        reason,
      });
    }),
  );
}
