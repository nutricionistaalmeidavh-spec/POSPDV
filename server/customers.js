import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
import { phoneKey } from './canonical.js';
import { validCreditDay } from '../src/customer-account.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
export function addressesOf(c) {
  return c.addresses || (c.address ? [{ id: 'legacy', label: 'Principal', address: c.address }] : []);
}
export function rememberAddress(c, address, label = 'Entrega') {
  c.addresses = addressesOf(c).map((a) => ({ ...a }));
  if (address && !c.addresses.some((a) => a.address === address)) {
    check(c.addresses.length < 30, 'Limite de endereços atingido; remova um endereço antigo');
    c.addresses.push({ id: randomUUID(), label, address });
  }
  if (address) c.address = address;
}
export function customerOperation(s, action, p) {
  const c = s.customers.find((x) => x.id === p.id);
  if (action === 'customer.save') {
    check(
      text(p.name, 120) && typeof p.phone === 'string' && /^[+0-9 ().-]{8,40}$/.test(p.phone),
      'Cliente inválido',
    );
    const phone = phoneKey(p.phone);
    check(
      phone && !s.customers.some((x) => x.id !== p.id && phoneKey(x.phone) === phone),
      'Telefone inválido ou já cadastrado',
    );
    check(!p.id || c, 'Cliente não encontrado');
    const v = c || { id: randomUUID(), address: '', addresses: [] };
    Object.assign(v, { name: p.name.trim(), phone: p.phone.trim() });
    if (!c) s.customers.push(v);
    return v;
  }
  check(c, 'Cliente não encontrado');
  if (action === 'customer.creditDay') {
    check(p.creditDay === null || validCreditDay(p.creditDay), 'Informe um dia de vencimento de 1 a 28');
    if (p.creditDay === null) delete c.creditDay;
    else c.creditDay = p.creditDay;
    return c;
  }
  if (action === 'customer.addressSave') {
    check(text(p.label, 60) && text(p.address, 500), 'Endereço inválido');
    c.addresses = addressesOf(c).map((x) => ({ ...x }));
    const old = c.addresses.find((x) => x.id === p.addressId);
    check(!p.addressId || old, 'Endereço não encontrado');
    check(
      !c.addresses.some((x) => x.id !== p.addressId && x.address === p.address.trim()),
      'Endereço já cadastrado',
    );
    check(old || c.addresses.length < 30, 'Limite de 30 endereços');
    const v = { id: old?.id || randomUUID(), label: p.label.trim(), address: p.address.trim() };
    if (old) Object.assign(old, v);
    else c.addresses.push(v);
    if (p.primary === true || c.addresses.length === 1 || !c.addresses.some((x) => x.address === c.address))
      c.address = v.address;
    return c;
  }
  if (action === 'customer.addressRemove') {
    const items = addressesOf(c);
    check(
      items.some((x) => x.id === p.addressId),
      'Endereço não encontrado',
    );
    c.addresses = items.filter((x) => x.id !== p.addressId);
    if (!c.addresses.some((x) => x.address === c.address)) c.address = c.addresses[0]?.address || '';
    return c;
  }
  throw new RuleError('Operação de cliente desconhecida');
}
export function customerHistory(rows) {
  return rows.map((o) => ({
    id: o.id,
    number: o.number,
    channel: o.channel,
    status: o.status,
    at: o.paidAt || o.createdAt,
    total: o.total,
    returned: (o.returns || []).reduce((n, r) => n + r.amount, 0),
    items: o.items.map((i) => ({ name: i.name, qty: i.qty, total: i.total })),
  }));
}
