// Código de barras do cupom da balança: 14 números, para qualquer leitor, sem parecer produto (8, 12 ou 13)
// nem etiqueta pesável (13, começando por 2). Os dois últimos conferem a leitura.
const rest = (digits) => [...digits].reduce((n, d) => (n * 10 + Number(d)) % 97, 0);
const check = (body) => String(98 - rest(body + '00')).padStart(2, '0');
export function comandaCode(number) {
  if (!Number.isSafeInteger(number) || number < 1 || number > 9999999999) throw Error('Comanda inválida');
  const body = '99' + String(number).padStart(10, '0');
  return body + check(body);
}
export function readComandaCode(value) {
  const code = String(value ?? '').trim();
  if (!/^99\d{12}$/.test(code) || check(code.slice(0, 12)) !== code.slice(12)) return null;
  return Number(code.slice(2, 12)) || null;
}
