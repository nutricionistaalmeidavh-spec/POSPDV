export const permissionGroups = {
  orders: [
    'order.open',
    'order.add',
    'order.remove',
    'order.undoRemove',
    'order.customer',
    'order.card',
    'order.waiter',
    'order.service',
    'order.send',
    'order.requestClose',
    'table.reserve',
    'table.transfer',
    'table.merge',
    'order.transferItem',
  ],
  discounts: ['order.discount', 'order.cancel'],
  payment: ['order.pay'],
  cash: ['cash.open', 'cash.move', 'cash.close'],
  customers: ['customer.save', 'customer.addressSave', 'customer.addressRemove'],
  delivery: ['delivery.create', 'delivery.details', 'delivery.advance', 'delivery.assign'],
  kitchen: ['kds.advance', 'kds.prioritize'],
  catalog: ['product.save', 'product.stock'],
};
export const validPermissions = (v) =>
  Array.isArray(v) && new Set(v).size === v.length && v.every((k) => Object.hasOwn(permissionGroups, k));
export const allowedGroup = (user, key) =>
  user?.role === 'admin' ||
  (Array.isArray(user?.permissions)
    ? user.permissions.includes(key)
    : key !== 'catalog' || user?.catalogAllowed === true);
