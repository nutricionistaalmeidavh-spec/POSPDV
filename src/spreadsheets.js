import { $, feedback, locked } from './ui.js';

async function request(action, data) {
  const response = await fetch('/api/spreadsheets/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Falha na planilha');
  return result;
}
function csvDownload(errors) {
  const safe = (v) => {
    let text = String(v);
    if (/^\s*[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const data = [['Linha', 'Erro'], ...errors.map((e) => [e.line, e.message])];
  const url = URL.createObjectURL(
    new Blob(['\uFEFF' + data.map((row) => row.map(safe).join(';')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'POSPDV-erros-importacao.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function fileContent(file) {
  if (file.size > 5 * 1024 * 1024) throw Error('Arquivo acima de 5 MB');
  const format = file.name.split('.').at(-1).toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) throw Error('Use CSV ou XLSX');
  const data = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return { format, content: btoa(binary) };
}
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
export function installSpreadsheets(type, refresh) {
  const opener = $('spreadsheet-open');
  if (!opener) return;
  const endpoint = '/api/spreadsheets/export?type=' + encodeURIComponent(type);
  const dialog = element('dialog');
  dialog.style.cssText = 'width:min(960px,94vw);max-height:90vh;overflow:auto';
  dialog.innerHTML =
    '<h2>Planilhas operacionais</h2><p class="muted">Importe ou edite dados em lote. Revise a prévia antes de salvar.</p>' +
    '<div class="actions"><a class="btn" data-template>Baixar modelo Excel</a><a class="btn" data-xlsx>Exportar Excel</a>' +
    '<a class="btn" data-csv>Exportar CSV</a><button type="button" class="btn" data-edit>Editar planilha atual</button></div>' +
    '<p class="muted" data-required></p><label class="field">Arquivo Excel ou CSV<input type="file" accept=".xlsx,.csv" data-file /></label>' +
    '<div data-tabs></div><label class="field">Registros existentes<select data-mode><option value="create">Somente novos</option>' +
    '<option value="update">Atualizar existentes</option><option value="skip">Ignorar existentes e criar novos</option></select></label>' +
    '<div data-mapping></div><div data-grid></div><div class="actions"><button type="button" class="btn primary" data-preview disabled>Gerar prévia</button></div>' +
    '<div data-result aria-live="polite"></div><div class="actions"><button type="button" class="btn" data-close>Fechar</button></div>';
  document.body.append(dialog);
  const q = (name) => dialog.querySelector('[data-' + name + ']');
  q('template').href = endpoint + '&template=1';
  q('xlsx').href = endpoint;
  q('csv').href = endpoint + '&format=csv';
  q('required').textContent =
    type === 'products'
      ? 'Obrigatórios: nome, preço (R$) e quantidade. Zero permitido; quantidade negativa não.'
      : 'Obrigatórios: código, nome, unidade e quantidade. O saldo informado é absoluto.';
  let file = null,
    sheet = null,
    revision = 0,
    busy = false;
  function invalidate() {
    revision++;
    q('result').replaceChildren();
    q('preview').disabled = !sheet || busy;
  }
  function mapping() {
    return Object.fromEntries(
      [...q('mapping').querySelectorAll('select')].map((select) => [
        select.name,
        select.value === '' ? null : Number(select.value),
      ]),
    );
  }
  function render(data) {
    sheet = data;
    q('tabs').replaceChildren();
    if (data.sheets.length > 1) {
      const label = element('label', 'Aba da planilha', 'field');
      const select = element('select');
      for (const name of data.sheets) select.add(new Option(name, name));
      select.value = data.sheetName;
      select.onchange = locked(() => inspect(select.value));
      label.append(select);
      q('tabs').append(label);
    }
    q('mapping').replaceChildren(element('h3', 'Mapeamento de colunas'));
    const controls = element('div', undefined, 'formrow');
    for (const field of data.fields) {
      const label = element('label', field.label, 'field');
      const select = element('select');
      select.name = field.key;
      select.add(new Option('Não importar', ''));
      data.headers.forEach((name, index) => select.add(new Option(name, String(index))));
      select.value = data.mapping[field.key] ?? '';
      select.onchange = invalidate;
      label.append(select);
      controls.append(label);
    }
    q('mapping').append(controls);
    const editable = data.rows.length <= 500 && data.rows.length * data.headers.length <= 10000;
    q('grid').replaceChildren(
      element('h3', editable ? 'Planilha editável' : 'Amostra — edite lotes grandes no Excel'),
      element('p', data.rows.length + ' linhas. O saldo é absoluto, não uma entrada adicional.', 'muted'),
    );
    const wrap = element('div', undefined, 'listbox');
    wrap.style.cssText = 'max-height:300px;overflow:auto';
    const table = element('table');
    const header = element('tr');
    header.append(element('th', 'Linha'));
    for (const name of data.headers) header.append(element('th', name));
    const head = element('thead');
    head.append(header);
    table.append(head);
    const tbody = element('tbody');
    data.rows.slice(0, editable ? 500 : 10).forEach((row, i) => {
      const tr = element('tr');
      tr.append(element('td', String(i + 2)));
      row.forEach((cell, j) => {
        const td = element('td');
        if (editable) {
          const input = element('input');
          input.value = cell;
          input.setAttribute('aria-label', data.headers[j] + ', linha ' + (i + 2));
          input.oninput = () => {
            sheet.rows[i][j] = input.value;
            invalidate();
          };
          td.append(input);
        } else td.textContent = cell;
        tr.append(td);
      });
      tbody.append(tr);
    });
    table.append(tbody);
    wrap.append(table);
    q('grid').append(wrap);
    invalidate();
  }
  async function inspect(sheetName) {
    if (!file) return;
    sheet = null;
    invalidate();
    q('mapping').replaceChildren();
    q('grid').replaceChildren();
    const token = revision;
    const data = await request('inspect', { ...file, type, sheetName });
    if (token === revision) render(data);
  }
  q('file').onchange = locked(async () => {
    const picked = q('file').files[0];
    if (!picked) return;
    file = await fileContent(picked);
    await inspect();
  });
  q('mode').onchange = invalidate;
  q('edit').onclick = locked(async () => {
    const response = await fetch(endpoint);
    if (!response.ok) throw Error('Não foi possível exportar os dados');
    file = await fileContent(new File([await response.blob()], 'dados.xlsx'));
    q('mode').value = 'update';
    await inspect();
  });
  q('preview').onclick = locked(async () => {
    if (!sheet || busy) return;
    busy = true;
    invalidate();
    const token = revision;
    const payload = {
      type,
      mode: q('mode').value,
      headers: sheet.headers,
      rows: sheet.rows,
      mapping: mapping(),
    };
    try {
      const preview = await request('preview', payload);
      if (token !== revision) return;
      const { summary, errors, rows } = preview;
      const result = q('result');
      result.append(
        element(
          'p',
          summary.create +
            ' novos · ' +
            summary.update +
            ' atualizações · ' +
            summary.skip +
            ' ignorados · ' +
            summary.invalid +
            ' inválidos',
        ),
      );
      if (errors.length) {
        const list = element('ul');
        for (const error of errors.slice(0, 100))
          list.append(element('li', 'Linha ' + error.line + ': ' + error.message));
        result.append(list);
        const button = element('button', 'Exportar todos os erros CSV', 'btn');
        button.type = 'button';
        button.onclick = () => csvDownload(errors);
        result.append(button);
        return;
      }
      const list = element('ul');
      for (const row of rows.slice(0, 20))
        list.append(
          element(
            'li',
            'Linha ' +
              row.line +
              ': ' +
              row.name +
              ' — ' +
              { create: 'Novo', update: 'Atualizar', skip: 'Ignorar' }[row.action],
          ),
        );
      result.append(list);
      const commit = element('button', 'Confirmar importação', 'btn primary');
      commit.type = 'button';
      commit.onclick = locked(async () => {
        if (token !== revision || busy) return;
        busy = true;
        commit.disabled = true;
        try {
          await request('commit', { ...payload, token: preview.token });
          invalidate();
          dialog.close();
          await refresh();
          feedback('Planilha importada com sucesso.');
        } finally {
          busy = false;
          commit.disabled = false;
          q('preview').disabled = !sheet;
        }
      });
      result.append(commit);
    } finally {
      busy = false;
      q('preview').disabled = !sheet;
    }
  });
  opener.onclick = () => dialog.showModal();
  q('close').onclick = () => dialog.close();
}
