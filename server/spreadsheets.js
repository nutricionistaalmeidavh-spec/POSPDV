import { createHash } from 'node:crypto';
import { excel } from './lazy.js';
import { execute, initial, RuleError } from './domain.js';

const MAX_ROWS = 10000;
const MAX_COLS = 50;
const MAX_FILE = 5 * 1024 * 1024;
const schemas = {
  products: [
    ['code', 'Código', ['sku', 'codigo']],
    ['name', 'Nome (obrigatório)', ['produto', 'nome', 'descricao']],
    ['price', 'Preço (R$) (obrigatório)', ['preco', 'valor', 'preco de venda']],
    ['cost', 'Preço de custo (R$)', ['custo', 'preco de custo', 'custo unitario']],
    ['stockQty', 'Quantidade (obrigatória)', ['quantidade', 'estoque', 'saldo']],
    ['saleUnit', 'Unidade de venda', ['unidade']],
    ['station', 'Estação de preparo', ['estacao', 'setor']],
    ['category', 'Categoria', ['categoria no caixa']],
  ],
  ingredients: [
    ['code', 'Código (obrigatório)', ['sku', 'codigo']],
    ['name', 'Nome (obrigatório)', ['ingrediente', 'nome']],
    ['unit', 'Unidade (obrigatória)', ['unidade']],
    ['qty', 'Quantidade (obrigatória)', ['quantidade', 'saldo', 'estoque']],
    ['min', 'Estoque mínimo', ['minimo']],
    ['cost', 'Custo (R$)', ['custo', 'preco de custo']],
    ['category', 'Categoria', []],
    ['supplier', 'Fornecedor', []],
  ],
};
const required = {
  products: ['name', 'price', 'stockQty'],
  ingredients: ['code', 'name', 'unit', 'qty'],
};
const fail = (message) => {
  throw new RuleError(message);
};
const schema = (type) => {
  if (!Object.hasOwn(schemas, type)) fail('Tipo de planilha inválido');
  return schemas[type];
};
const normal = (value) =>
  String(value ?? '')
    .replace(/\s*\(obrigatóri[oa]\)\s*$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const value = (v) => String(v ?? '').trim();
const copy = (v) => JSON.parse(JSON.stringify(v));
const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

function csvMatrix(source) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let quoted = false;
  const counts = { ';': 0, ',': 0, '\t': 0 };
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (ch === '\n' && !quoted) break;
    else if (!quoted && Object.hasOwn(counts, ch)) counts[ch]++;
  }
  const delimiter = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  const matrix = [];
  let row = [],
    cell = '',
    inQuotes = false,
    closed = false;
  const push = () => {
    row.push(cell);
    if (row.length > MAX_COLS) fail('Máximo de 50 colunas');
    cell = '';
    closed = false;
  };
  const line = () => {
    push();
    matrix.push(row);
    if (matrix.length > MAX_ROWS + 1) fail('Máximo de 10.000 linhas');
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
        closed = true;
      } else cell += ch;
    } else if (ch === delimiter) push();
    else if (ch === '\n') line();
    else if (ch === '"' && !cell && !closed) inQuotes = true;
    else if (closed && !/\s/.test(ch)) fail('CSV com aspas inválidas');
    else if (!closed) cell += ch;
  }
  if (inQuotes) fail('CSV com aspas não fechadas');
  if (cell || row.length || closed) line();
  return matrix;
}

function matrixData(matrix) {
  const headers = (matrix[0] || []).map(value);
  if (
    !headers.length ||
    headers.length > MAX_COLS ||
    headers.some((h) => !h || h.length > 160) ||
    new Set(headers).size !== headers.length
  )
    fail('Cabeçalhos ausentes, repetidos ou inválidos');
  if (matrix.length > MAX_ROWS + 1) fail('Máximo de 10.000 linhas');
  const rows = matrix.slice(1).map((row, i) => {
    if (row.slice(headers.length).some((v) => value(v))) fail('Dados sem cabeçalho na linha ' + (i + 2));
    return headers.map((_, j) => value(row[j]));
  });
  return { headers, rows };
}

// Rejeita arquivos compactados cujo tamanho expandido declarado excede o limite.
// ExcelJS não executa fórmulas; células não escalares são rejeitadas abaixo.
function guardZip(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) {
      end = i;
      break;
    }
  }
  if (end < 0) fail('Arquivo XLSX inválido');
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16),
    total = 0;
  if (count > 1000 || count === 65535 || offset > end) fail('Estrutura XLSX excede os limites');
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) fail('Estrutura XLSX inválida');
    total += buffer.readUInt32LE(offset + 24);
    if (total > 30 * 1024 * 1024) fail('Planilha compactada excede o limite');
    offset +=
      46 +
      buffer.readUInt16LE(offset + 28) +
      buffer.readUInt16LE(offset + 30) +
      buffer.readUInt16LE(offset + 32);
  }
  if (offset > end) fail('Estrutura XLSX inválida');
}

export async function readSheet({ format, content, sheetName } = {}) {
  if (typeof content !== 'string' || content.length > MAX_FILE * 1.34) fail('Arquivo excede 5 MB');
  const buffer = Buffer.from(content, 'base64');
  if (!buffer.length || buffer.length > MAX_FILE) fail('Arquivo vazio ou acima de 5 MB');
  if (format === 'csv') return { ...matrixData(csvMatrix(buffer.toString('utf8'))), sheets: [] };
  if (format !== 'xlsx') fail('Use CSV ou XLSX');
  guardZip(buffer);
  const workbook = new (excel().Workbook)();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    fail('Não foi possível ler o XLSX');
  }
  const sheets = workbook.worksheets.map((sheet) => sheet.name);
  const sheet = sheetName ? workbook.getWorksheet(sheetName) : workbook.worksheets[0];
  if (!sheet || sheet.rowCount > MAX_ROWS + 1 || sheet.columnCount > MAX_COLS)
    fail('Aba inexistente ou acima dos limites de linhas e colunas');
  const matrix = [];
  for (let i = 1; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    const cells = [];
    for (let j = 1; j <= sheet.columnCount; j++) {
      const cell = row.getCell(j);
      if (cell.value != null && !['number', 'string', 'boolean'].includes(typeof cell.value))
        fail('Use valores simples, sem fórmulas, na linha ' + i);
      cells.push(cell.value == null ? '' : cell.text);
    }
    matrix.push(cells);
  }
  return { ...matrixData(matrix), sheets, sheetName: sheet.name };
}

export function describeSheet(type, headers) {
  const used = new Set();
  const mapping = {};
  const fields = schema(type).map(([key, label, aliases]) => {
    const accepted = [key, label, ...aliases].map(normal);
    const index = headers.findIndex((header, i) => !used.has(i) && accepted.includes(normal(header)));
    if (index >= 0) {
      used.add(index);
      mapping[key] = index;
    }
    return { key, label, required: required[type].includes(key) };
  });
  return { fields, mapping };
}

function number(input, decimals, label, max = 100000) {
  let text = value(input)
    .replace(/^R\$\s*/i, '')
    .replace(/\s/g, '');
  if (text.includes(',')) {
    if (!/^\d+(?:\.\d{3})*,\d+$/.test(text)) fail(label + ' inválido');
    text = text.replace(/\./g, '').replace(',', '.');
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) fail(label + ' inválido');
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) fail(label + ': máximo de ' + decimals + ' casas decimais');
  const scale = 10 ** decimals;
  const n = Number(whole) * scale + Number(fraction.padEnd(decimals, '0'));
  if (!Number.isSafeInteger(n) || n > max * scale) fail(label + ' fora do limite');
  return n;
}
function payload(type, row, previous) {
  const name = value(row.name);
  const code = value(row.code);
  if (type === 'products') {
    const saleUnit = value(row.saleUnit) || previous?.saleUnit || 'un';
    return {
      ...(code || previous ? { code: code || previous.code } : {}),
      name,
      price: number(row.price, 2, 'Preço'),
      ...(value(row.cost) ? { cost: number(row.cost, 2, 'Preço de custo') } : {}),
      // Produto com ficha técnica ou sem controle continua sem quantidade própria.
      ...(value(row.stockQty)
        ? {
            stockQty:
              number(row.stockQty, saleUnit === 'kg' ? 3 : 0, 'Quantidade') / (saleUnit === 'kg' ? 1000 : 1),
          }
        : { stockMode: 'none' }),
      saleUnit,
      ...(value(row.station) ? { station: value(row.station) } : {}),
      ...(value(row.category) ? { category: value(row.category) } : {}),
      create: !previous,
    };
  }
  const unit = value(row.unit);
  const qty = number(row.qty, unit === 'un' ? 0 : 3, 'Quantidade') * (unit === 'un' ? 1000 : 1);
  const min = value(row.min)
    ? number(row.min, unit === 'un' ? 0 : 3, 'Estoque mínimo') * (unit === 'un' ? 1000 : 1)
    : (previous?.min ?? 0);
  return {
    code,
    name,
    unit,
    qty,
    min,
    cost: previous?.cost ?? (value(row.cost) ? number(row.cost, 2, 'Custo') : 0),
    category: value(row.category) || previous?.category || 'Geral',
    supplier: value(row.supplier) || previous?.supplier || '',
  };
}

function executeRow(s, type, data, actor, now) {
  const act = (action, input) => {
    const result = execute(s, action, input, now);
    s.events.at(-1).actor = actor;
    return result;
  };
  if (type === 'products') return act('product.save', data);
  const { qty, ...ingredient } = data;
  const item = act('ingredient.save', ingredient);
  if (item.qty !== qty)
    act('stock.move', { code: item.code, kind: 'adjust', qty, reason: 'Importação de planilha' });
  return item;
}

export function previewSheet(s, input) {
  const { type, mode = 'create', headers, rows } = input;
  schema(type);
  if (!['create', 'update', 'skip'].includes(mode)) fail('Política de importação inválida');
  if (!Array.isArray(headers) || !Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS)
    fail('Planilha sem dados ou acima do limite');
  const checked = matrixData([
    headers,
    ...rows.map((row) => {
      if (!Array.isArray(row)) fail('Linha inválida');
      return row;
    }),
  ]);
  const mapping = input.mapping ?? describeSheet(type, checked.headers).mapping;
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) fail('Mapeamento inválido');
  const known = new Set(schema(type).map(([key]) => key));
  const mapped = Object.entries(mapping).filter(([, index]) => index !== null && index !== '');
  if (
    mapped.some(
      ([key, index]) => !known.has(key) || !Number.isInteger(index) || index < 0 || index >= headers.length,
    ) ||
    new Set(mapped.map(([, index]) => index)).size !== mapped.length
  )
    fail('Colunas inválidas ou repetidas');
  const current = type === 'products' ? s.products : s.ingredients;
  const byCode = new Map(current.map((p) => [p.code, p]));
  const byName = new Map();
  for (const p of current) {
    const key = normal(p.name);
    byName.set(key, [...(byName.get(key) || []), p]);
  }
  const simulation = initial();
  simulation.products = copy(s.products);
  simulation.ingredients = copy(s.ingredients);
  simulation.batches = copy(s.batches);
  simulation.recipes = copy(s.recipes);
  const seen = new Set();
  const errors = [],
    plan = [],
    snapshots = [];
  for (const [index, cells] of checked.rows.entries()) {
    if (!cells.some(Boolean)) continue;
    const line = index + 2;
    try {
      const row = Object.fromEntries(mapped.map(([key, col]) => [key, cells[col]]));
      const code = value(row.code);
      const matches = byName.get(normal(row.name)) || [];
      const previous = code ? byCode.get(code) : matches[0];
      for (const key of required[type])
        if (!value(row[key]) && !(key === 'stockQty' && previous && previous.stockQty == null))
          fail(schema(type).find(([field]) => field === key)[1] + ': preenchimento obrigatório');
      if (!code && matches.length > 1) fail('Nome ambíguo; informe o código');
      if (mode === 'update' && !previous) fail('Registro não encontrado para atualização');
      if (mode === 'create' && previous) fail('Registro já cadastrado; use Atualizar existentes');
      const keys = [code || previous?.code ? 'code:' + (code || previous.code) : 'name:' + normal(row.name)];
      if (!code && !previous) keys.push('new-name:' + normal(row.name));
      if (keys.some((key) => seen.has(key))) fail('Registro duplicado na planilha');
      keys.forEach((key) => seen.add(key));
      if (mode === 'skip' && previous) {
        plan.push({ line, action: 'skip', name: row.name });
        continue;
      }
      const data = payload(type, row, previous);
      executeRow(simulation, type, data, 'preview', Date.now());
      snapshots.push(previous ? copy(previous) : null);
      plan.push({ line, action: previous ? 'update' : 'create', name: data.name, data });
    } catch (e) {
      errors.push({ line, message: e.message });
    }
  }
  if (!plan.length && !errors.length) fail('Planilha sem registros');
  return {
    errors,
    plan,
    token: hash([type, mode, plan, snapshots]),
    summary: {
      create: plan.filter((row) => row.action === 'create').length,
      update: plan.filter((row) => row.action === 'update').length,
      skip: plan.filter((row) => row.action === 'skip').length,
      invalid: errors.length,
    },
  };
}

export function applySheet(s, input, actor) {
  const preview = previewSheet(s, input);
  if (preview.errors.length) fail('Corrija os erros antes de confirmar');
  if (!input.token || preview.token !== input.token) fail('Dados alterados após a prévia; valide novamente');
  const now = Date.now();
  for (const row of preview.plan) if (row.action !== 'skip') executeRow(s, input.type, row.data, actor, now);
  s.events.push({
    action: 'spreadsheet.import',
    entity: input.type,
    actor,
    at: now,
    summary: preview.summary,
  });
  return preview.summary;
}

const csvCell = (v) => {
  let text = String(v ?? '');
  if (typeof v === 'string' && /^\s*[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
};
export async function exportSheet(s, { type, template = false, format = 'xlsx' }) {
  const fields = schema(type);
  const headers = fields.map(([, label]) => label);
  const records = template ? [] : type === 'products' ? s.products : s.ingredients;
  if (records.length > MAX_ROWS) fail('Exportação excede 10.000 registros; nenhum registro será omitido');
  const rows = records.map((item) =>
    fields.map(([key]) => {
      const v = item[key];
      if (v == null) return '';
      if (key === 'price' || key === 'cost') return v / 100;
      if (key === 'qty' || key === 'min') return v / 1000;
      return v;
    }),
  );
  const filename = 'POSPDV-' + (template ? 'modelo-' : '') + type + '.' + format;
  if (format === 'csv')
    return {
      filename,
      mime: 'text/csv; charset=utf-8',
      buffer: Buffer.from(
        '\uFEFF' + [headers, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n'),
      ),
    };
  if (format !== 'xlsx') fail('Formato inválido');
  const workbook = new (excel().Workbook)();
  const sheet = workbook.addWorksheet('Dados', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow(headers);
  sheet.addRows(rows);
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
  sheet.columns.forEach((column, i) => {
    column.width = Math.max(22, headers[i].length + 3);
    if (['price', 'cost'].includes(fields[i][0])) column.numFmt = '0.00';
  });
  const guide = workbook.addWorksheet('Instruções');
  guide.addRow(['Campos obrigatórios', ...required[type].map((key) => fields.find(([k]) => k === key)[1])]);
  guide.addRow(['Quantidade', 'Saldo absoluto, zero permitido. Não é uma entrada adicional.']);
  guide.addRow(['Atualização', 'Preserve o código original. Campos opcionais vazios mantêm o cadastro.']);
  guide.addRow([
    'Preço e custo',
    'Valores em reais. Custo de produto vazio mantém o cadastro. Custo existente de ingrediente não é alterado.',
  ]);
  guide.columns = [{ width: 26 }, { width: 80 }];
  return {
    filename,
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
}
