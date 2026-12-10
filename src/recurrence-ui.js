import { cents } from './ui-model.js';
import { money } from './api.js';

function plusMonths(date, n) {
  const [year, month, day] = date.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1 + n, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
export function installRecurrence(form, root, summary, generate) {
  const f = form.elements;
  function read() {
    return [...root.children].map((row) => ({
      amount: cents(row.querySelector('[data-amount]').value),
      due: row.querySelector('[data-due]').value,
      competence: row.querySelector('[data-competence]').value,
    }));
  }
  function updateTotal() {
    try {
      const total = f.customMonths.checked
        ? read().reduce((n, m) => n + m.amount, 0)
        : cents(f.amount.value) * Number(f.repeat.value);
      summary.textContent = 'Total previsto: ' + money(total);
    } catch {
      summary.textContent = 'Informe os valores de cada mês.';
    }
  }
  function generateRows() {
    root.hidden = !f.customMonths.checked;
    if (!f.customMonths.checked) {
      root.replaceChildren();
      updateTotal();
      return;
    }
    const n = Number(f.repeat.value);
    if (!Number.isInteger(n) || n < 1 || n > 60 || !f.due.value || !f.competence.value) return;
    root.replaceChildren();
    for (let i = 0; i < n; i++) {
      const row = document.createElement('fieldset');
      row.innerHTML =
        '<legend>Mês ' +
        (i + 1) +
        '</legend><div class="formrow">' +
        '<label class="field">Valor (R$)<input type="number" data-amount min=".01" step=".01" required /></label>' +
        '<label class="field">Vencimento<input type="date" data-due required /></label>' +
        '<label class="field">Competência<input type="date" data-competence required /></label></div>';
      row.querySelector('[data-amount]').value = f.amount.value;
      row.querySelector('[data-due]').value = plusMonths(f.due.value, i);
      row.querySelector('[data-competence]').value = plusMonths(f.competence.value, i);
      root.append(row);
    }
    updateTotal();
  }
  generate.onclick = () => {
    if (
      f.customMonths.checked &&
      root.children.length &&
      !confirm('Substituir os valores personalizados atuais?')
    )
      return;
    generateRows();
  };
  f.customMonths.onchange = generateRows;
  f.repeat.onchange = () => {
    if (
      f.customMonths.checked &&
      root.children.length &&
      !confirm('Regerar os meses e substituir a configuração atual?')
    ) {
      f.repeat.value = root.children.length;
      return;
    }
    generateRows();
  };
  form.addEventListener('input', updateTotal);
  return {
    reset() {
      root.replaceChildren();
      root.hidden = true;
      summary.textContent = '';
    },
    schedule() {
      if (!f.customMonths.checked) return undefined;
      const rows = read();
      if (rows.length !== Number(f.repeat.value)) throw Error('Gere os meses antes de salvar');
      return rows;
    },
  };
}
