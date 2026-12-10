// Datas civis em UTC; cada competência mantém o dia original, limitado ao fim do mês.
export function addMonths(date, months) {
  const [year, month, day] = date.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const end = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, end));
  return target.toISOString().slice(0, 10);
}
