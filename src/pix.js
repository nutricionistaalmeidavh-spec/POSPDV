const invalid = () => {
  throw new Error('Chave Pix inválida para o tipo selecionado.');
};
function cpfValid(s) {
  if (!/^\d{11}$/.test(s) || /^(\d)\1+$/.test(s)) return false;
  for (let n = 9; n <= 10; n++) {
    const sum = [...s.slice(0, n)].reduce((a, c, i) => a + Number(c) * (n + 1 - i), 0);
    if (Number(s[n]) !== ((sum * 10) % 11) % 10) return false;
  }
  return true;
}
function cnpjValid(s) {
  if (!/^[A-Z0-9]{12}\d{2}$/.test(s) || /^(\d)\1+$/.test(s)) return false;
  for (let n = 12; n <= 13; n++) {
    const weights = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = [...s.slice(0, n)].reduce((a, c, i) => a + (c.charCodeAt(0) - 48) * weights[i], 0);
    const rest = sum % 11;
    if (Number(s[n]) !== (rest < 2 ? 0 : 11 - rest)) return false;
  }
  return true;
}
function merchant(value, max, label) {
  const text = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 $%*+\-./:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.length > max)
    throw new Error(label + ' deve ter de 1 a ' + max + ' caracteres após normalização.');
  return text;
}
export function normalizePixConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Configuração Pix inválida.');
  const type = input.type;
  let key = typeof input.key === 'string' ? input.key.trim() : '';
  if (type === 'cpf') {
    key = key.replace(/[.\-\s]/g, '');
    if (!cpfValid(key)) invalid();
  } else if (type === 'cnpj') {
    key = key.toUpperCase().replace(/[.\/\-\s]/g, '');
    if (!cnpjValid(key)) invalid();
  } else if (type === 'phone') {
    key = key.replace(/[\s().\-]/g, '');
    if (/^\d{10,11}$/.test(key)) key = '+55' + key;
    if (!/^\+[1-9]\d{7,14}$/.test(key)) invalid();
  } else if (type === 'email') {
    key = key.toLowerCase();
    if (
      key.length > 77 ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(key)
    )
      invalid();
  } else if (type === 'random') {
    key = key.toLowerCase();
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)) invalid();
  } else invalid();
  return {
    type,
    key,
    name: merchant(input.name, 25, 'Nome do recebedor'),
    city: merchant(input.city, 15, 'Cidade'),
  };
}
function tlv(id, value) {
  if (value.length > 99) throw new Error('Campo Pix excede o limite do BR Code.');
  return id + String(value.length).padStart(2, '0') + value;
}
export function crc16(value) {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(value)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
export function buildPixPayload(config, amountCents, txid = '***') {
  const pix = normalizePixConfig(config);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 999999999999)
    throw new Error('Valor Pix inválido.');
  if (txid !== '***' && !/^[A-Za-z0-9]{1,25}$/.test(txid)) throw new Error('Identificador Pix inválido.');
  const amount = Math.floor(amountCents / 100) + '.' + String(amountCents % 100).padStart(2, '0');
  const payload =
    tlv('00', '01') +
    tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', pix.key)) +
    tlv('52', '0000') +
    tlv('53', '986') +
    tlv('54', amount) +
    tlv('58', 'BR') +
    tlv('59', pix.name) +
    tlv('60', pix.city) +
    tlv('62', tlv('05', txid)) +
    '6304';
  return payload + crc16(payload);
}

export function pixPaymentCents(total, payments) {
  if (
    !Number.isSafeInteger(total) ||
    !Array.isArray(payments) ||
    !payments.length ||
    !payments.every(
      (p) =>
        ['cash', 'pix', 'credit', 'debit', 'other', 'fiado'].includes(p.method) &&
        Number.isSafeInteger(p.amount) &&
        p.amount >= 0,
    ) ||
    payments.reduce((sum, p) => sum + p.amount, 0) !== total
  )
    throw Error('Pagamento deve corresponder ao total');
  return payments.filter((p) => p.method === 'pix').reduce((sum, p) => sum + p.amount, 0);
}
