// OFX 1.x (SGML) e 2.x (XML), sem rede. Valores em centavos e identidade FITID.
export function parseOfx(raw) {
  if (typeof raw !== 'string' || raw.length > 500000) throw Error('Arquivo OFX inválido ou muito grande');
  const blocks = [...raw.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)];
  if (!blocks.length || blocks.length > 2000) throw Error('Extrato sem transações ou acima do limite');
  const accounts = [...raw.matchAll(/<(?:BANKACCTFROM|CCACCTFROM)>/gi)];
  if (accounts.length > 1) throw Error('Importe um extrato por conta');
  const tag = (s, key) => s.match(new RegExp('<' + key + '>\\s*([^<\\r\\n]+)', 'i'))?.[1].trim() || '';
  const seen = new Set();
  return blocks.map(([, b]) => {
    const fitid = tag(b, 'FITID');
    const stamp = tag(b, 'DTPOSTED').slice(0, 8);
    const date = stamp.slice(0, 4) + '-' + stamp.slice(4, 6) + '-' + stamp.slice(6, 8);
    const number = tag(b, 'TRNAMT');
    if (
      !fitid ||
      fitid.length > 160 ||
      seen.has(fitid) ||
      !/^\d{8}$/.test(stamp) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      !/^[+-]?\d+(?:\.\d{1,2})?$/.test(number)
    )
      throw Error('Transação OFX inválida ou duplicada');
    const amount = Math.round(Number(number) * 100);
    if (!Number.isSafeInteger(amount) || !amount || Math.abs(amount) > 100000000)
      throw Error('Valor OFX inválido');
    seen.add(fitid);
    return { fitid, date, amount, description: (tag(b, 'NAME') + ' ' + tag(b, 'MEMO')).trim().slice(0, 250) };
  });
}
