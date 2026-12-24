// Chaves canônicas: o mesmo dado digitado de formas diferentes resulta em uma única identidade.
export const textKey = (v) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('pt-BR');

// Telefone brasileiro: ignora máscara, +55 e o zero de discagem. Sem dígitos suficientes, não identifica.
export function phoneKey(v) {
  let digits = String(v ?? '').replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12 && digits.length <= 13) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length >= 11) digits = digits.replace(/^0+/, '');
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

// Reaproveita a grafia já usada ("Chapa") quando o texto novo só muda acento, caixa ou espaços.
export function canonicalLabel(known, value) {
  const label = String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const key = textKey(label);
  return known.find((x) => x && textKey(x) === key) || label;
}

export const BASE_STATIONS = ['Nenhum', 'Chapa', 'Fritura', 'Bebidas'];
export const stationsOf = (s) => [...BASE_STATIONS, ...(s.products || []).map((p) => p.station)];
export const categoriesOf = (s) => (s.products || []).map((p) => p.category).filter(Boolean);
