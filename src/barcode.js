// EAN-8 / EAN-13, ISO/IEC 15420 digit patterns; no external dependencies.
const L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
const R = L.map((v) => v.replace(/[01]/g, (x) => (x === '0' ? '1' : '0')));
const G = R.map((v) => [...v].reverse().join(''));
const parity = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];
export function eanCheck(digits) {
  return (10 - ([...digits].reverse().reduce((s, d, i) => s + Number(d) * (i % 2 ? 1 : 3), 0) % 10)) % 10;
}
export function encodeEAN(code) {
  if (
    typeof code !== 'string' ||
    !/^\d+$/.test(code) ||
    ![8, 13].includes(code.length) ||
    eanCheck(code.slice(0, -1)) !== Number(code.at(-1))
  )
    return null;
  const d = [...code].map(Number);
  const left =
    code.length === 8
      ? d
          .slice(0, 4)
          .map((x) => L[x])
          .join('')
      : d
          .slice(1, 7)
          .map((x, i) => (parity[d[0]][i] === 'L' ? L[x] : G[x]))
          .join('');
  const right = d
    .slice(code.length === 8 ? 4 : 7)
    .map((x) => R[x])
    .join('');
  return '101' + left + '01010' + right + '101';
}

// Code 128 B ported from PDVNexus productLabels.ts.
const CODE128_PATTERNS = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
];
export function encodeCode128B(input) {
  const normalized = String(input ?? '').trim();
  if (!normalized) throw new Error('Informe um código para gerar a etiqueta.');
  const values = Array.from(normalized).map((character) => {
    const code = character.charCodeAt(0);
    if (code < 32 || code > 126) throw new Error('Code 128 aceita caracteres ASCII imprimíveis neste PDV.');
    return code - 32;
  });
  const startCode = 104;
  const checksum = (startCode + values.reduce((sum, code, index) => sum + code * (index + 1), 0)) % 103;
  const sequence = [startCode, ...values, checksum, 106];
  let bits = '';
  for (const code of sequence) {
    const pattern = CODE128_PATTERNS[code];
    let black = true;
    for (const widthText of pattern) {
      bits += (black ? '1' : '0').repeat(Number(widthText));
      black = !black;
    }
  }
  return bits;
}
