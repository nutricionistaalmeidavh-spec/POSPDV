import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { execute, board, RuleError } from './domain.js';
import { waiterCommand, waiterState } from './waiter.js';
import { privatePrinter } from './hardware.js';
import { printOperation } from './peripherals/queue.js';
import { serviceCreditPayouts, serviceModes } from './service.js';
import { normalizePixConfig } from '../src/pix.js';
import { normalizeFees } from '../src/checkout-model.js';
import { validCreditDay } from '../src/customer-account.js';
import { normalizePromotions } from '../src/promotions.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const hash = (t) => createHash('sha256').update(t).digest('hex');
export function authenticateDevice(s, token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 128) return null;
  const h = Buffer.from(hash(token), 'hex');
  return (
    s.devices.find(
      (d) =>
        d.active &&
        typeof d.hash === 'string' &&
        d.hash.length === 64 &&
        timingSafeEqual(Buffer.from(d.hash, 'hex'), h),
    ) || null
  );
}
export function publicDevices(s) {
  return s.devices.map(({ hash, ...d }) => d);
}
export function deviceState(s, role) {
  if (role === 'waiter') return waiterState(s);
  if (role === 'kitchen')
    return {
      board: board(s),
      // Média de preparo calculada sobre os últimos 1000 tickets, sem enviar o histórico inteiro.
      tickets: s.tickets.slice(-1000).map((t) => ({ id: t.id, station: t.station, prepMs: t.prepMs })),
      products: [...new Set(s.products.map((p) => p.station))].map((station) => ({ station })),
    };
  throw new RuleError('Perfil inválido');
}
export function deviceCommand(s, a, p, device, now = Date.now()) {
  check(device?.active, 'Credencial indisponível');
  if (device.role === 'waiter') return waiterCommand(s, a, p, device.name, now, device.id);
  check(
    device.role === 'kitchen' && ['kds.advance', 'kds.prioritize'].includes(a),
    'Operação não autorizada',
  );
  const v = execute(s, a, p, now);
  s.events.at(-1).actor = device.name;
  return v;
}
export function deviceOperation(s, a, p, now) {
  if (a === 'settings.adminControls') {
    check(
      Number.isSafeInteger(p.commissionBps) &&
        p.commissionBps >= 0 &&
        p.commissionBps <= 10000 &&
        typeof p.cashCloseApproval === 'boolean',
      'Configuração inválida',
    );
    s.settings.commissionBps = p.commissionBps;
    s.settings.cashCloseApproval = p.cashCloseApproval;
    return { id: 'admin-controls' };
  }
  if (a === 'settings.publicMenu') {
    check(typeof p.enabled === 'boolean', 'Configuração inválida');
    s.settings.publicMenu = p.enabled;
    return { publicMenu: p.enabled };
  }
  if (a === 'settings.promotions') {
    try {
      s.settings = { ...s.settings, promotions: normalizePromotions(p.rules, s.products) };
    } catch (e) {
      throw new RuleError(e.message);
    }
    return { promotions: s.settings.promotions };
  }
  if (a === 'settings.paymentFees') {
    try {
      s.settings = { ...s.settings, paymentFees: normalizeFees(p.config) };
    } catch (e) {
      throw new RuleError(e.message);
    }
    return { paymentFees: s.settings.paymentFees };
  }
  if (a === 'settings.pix') {
    try {
      s.settings = { ...s.settings, pix: p.config === null ? null : normalizePixConfig(p.config) };
    } catch (e) {
      throw new RuleError(e.message);
    }
    return { pix: s.settings.pix };
  }
  if (a === 'settings.business') {
    check(
      typeof p.name === 'string' &&
        p.name.trim().length > 0 &&
        p.name.length <= 80 &&
        typeof p.phone === 'string' &&
        p.phone.length <= 40 &&
        typeof p.address === 'string' &&
        p.address.length <= 200,
      'Dados do estabelecimento inválidos',
    );
    check(
      typeof p.logo === 'string' &&
        (p.logo === '' ||
          (p.logo.length <= 45000 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(p.logo))),
      'Logo inválido ou acima do limite',
    );
    check(['orange', 'amber', 'terracotta'].includes(p.theme), 'Tema inválido');
    s.settings = {
      ...s.settings,
      business: {
        name: p.name.trim(),
        phone: p.phone.trim(),
        address: p.address.trim(),
        logo: p.logo,
        theme: p.theme,
      },
    };
    return s.settings.business;
  }
  if (a === 'settings.service') {
    check(
      Number.isInteger(p.serviceBps) && p.serviceBps >= 0 && p.serviceBps <= 10000,
      'Percentual inválido',
    );
    const serviceMode = p.serviceMode ?? s.settings.serviceMode ?? 'individual';
    check(serviceModes.includes(serviceMode), 'Rateio inválido');
    const serviceCreditPayout = p.serviceCreditPayout ?? s.settings.serviceCreditPayout ?? 'received';
    check(serviceCreditPayouts.includes(serviceCreditPayout), 'Regra de repasse inválida');
    s.settings = { ...s.settings, serviceBps: p.serviceBps, serviceMode, serviceCreditPayout };
    return { serviceBps: p.serviceBps, serviceMode, serviceCreditPayout };
  }
  if (a === 'settings.creditDay') {
    check(p.creditDay === null || validCreditDay(p.creditDay), 'Informe um dia de vencimento de 1 a 28');
    s.settings = { ...s.settings, creditDay: p.creditDay };
    return { creditDay: p.creditDay };
  }
  if (a === 'settings.analytics') {
    check(
      p.variableBps === null ||
        (Number.isInteger(p.variableBps) && p.variableBps >= 0 && p.variableBps <= 10000),
      'Percentual inválido',
    );
    s.settings = { ...s.settings, variableBps: p.variableBps };
    return { variableBps: p.variableBps };
  }
  if (a === 'settings.backup') {
    check(
      typeof p.autoBackup === 'boolean' &&
        Number.isInteger(p.backupRetention) &&
        p.backupRetention >= 7 &&
        p.backupRetention <= 90,
      'Política de backup inválida',
    );
    s.settings = { ...s.settings, autoBackup: p.autoBackup, backupRetention: p.backupRetention };
    return { autoBackup: p.autoBackup, backupRetention: p.backupRetention };
  }
  if (a === 'settings.save') {
    check(
      typeof p.printerIp === 'string' &&
        (!p.printerIp || privatePrinter(p.printerIp)) &&
        Number.isInteger(p.printerPort) &&
        p.printerPort >= 1 &&
        p.printerPort <= 65535,
      'Impressora inválida',
    );
    check(
      typeof p.scalePort === 'string' &&
        (!p.scalePort || /^(COM[1-9][0-9]{0,2}|\/dev\/tty[A-Za-z0-9_-]+)$/i.test(p.scalePort)) &&
        [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(p.scaleBaud),
      'Balança inválida',
    );
    s.settings = {
      ...s.settings,
      printerIp: p.printerIp,
      printerPort: p.printerPort,
      scalePort: p.scalePort,
      scaleBaud: p.scaleBaud,
    };
    // O IP informado aqui precisa valer de verdade: cria ou atualiza a impressora do caixa.
    if (p.printerIp) {
      const known = s.printers.find((x) => x.transport === 'tcp' && x.host === p.printerIp);
      const current =
        known || s.printers.find((x) => x.active && x.purpose === 'receipt' && x.transport === 'tcp');
      if (current) Object.assign(current, { host: p.printerIp, port: p.printerPort });
      else if (!s.printers.some((x) => x.active && x.purpose === 'receipt'))
        printOperation(
          s,
          'printer.save',
          {
            name: 'Impressora do caixa',
            transport: 'tcp',
            host: p.printerIp,
            port: p.printerPort,
            paper: '80mm',
            purpose: 'receipt',
          },
          now,
        );
    }
    return s.settings;
  }
  if (a === 'settings.multiCash') {
    check(typeof p.enabled === 'boolean', 'Política de caixas inválida');
    check(!s.shifts.some((sh) => sh.closedAt == null), 'Feche todos os caixas antes de alterar a política');
    check(p.lan === undefined || typeof p.lan === 'boolean', 'Política LAN inválida');
    s.settings = { ...s.settings, multiCash: p.enabled, cashLan: p.enabled && p.lan === true };
    return { multiCash: p.enabled, cashLan: s.settings.cashLan };
  }
  if (a === 'settings.blindCashClose') {
    check(typeof p.enabled === 'boolean', 'Política de fechamento inválida');
    s.settings = { ...s.settings, blindCashClose: p.enabled };
    return { blindCashClose: p.enabled };
  }
  if (a === 'settings.cashier') {
    check(
      Number.isInteger(p.cashierDiscountPct) && p.cashierDiscountPct >= 0 && p.cashierDiscountPct <= 100,
      'Limite de desconto inválido (0–100%)',
    );
    s.settings = { ...s.settings, cashierDiscountPct: p.cashierDiscountPct };
    return s.settings;
  }
  if (a === 'settings.peripherals') {
    check(
      ['toledo', 'filizola', 'request', 'stream', 'ramuza-generic', 'systel'].includes(p.protocol) &&
        [1, 10, 100, 1000].includes(p.divisor) &&
        [7, 8].includes(p.dataBits) &&
        [1, 2].includes(p.stopBits) &&
        ['none', 'even', 'odd'].includes(p.parity) &&
        [
          'weight',
          'price',
          'extended',
          'legacy',
          'legacy-weight',
          'nexus2-weight',
          'nexus2-price',
          'off',
        ].includes(p.labelMode),
      'Configuração inválida',
    );
    check(
      [0, 1].includes(p.drawerPin) &&
        Number.isInteger(p.drawerOn) &&
        p.drawerOn >= 1 &&
        p.drawerOn <= 250 &&
        Number.isInteger(p.drawerOff) &&
        p.drawerOff >= 1 &&
        p.drawerOff <= 250,
      'Pulso inválido',
    );
    s.settings = {
      ...s.settings,
      scaleProtocol: p.protocol,
      scaleDivisor: p.divisor,
      scaleDataBits: p.dataBits,
      scaleStopBits: p.stopBits,
      scaleParity: p.parity,
      labelMode: p.labelMode,
      drawerPin: p.drawerPin,
      drawerOn: p.drawerOn,
      drawerOff: p.drawerOff,
      drawerCashier: p.drawerCashier === true,
      drawerAuto: p.drawerAuto === true,
      reprintCashier: p.reprintCashier === true,
    };
    return s.settings;
  }
  if (a === 'device.save') {
    check(
      typeof p.name === 'string' &&
        p.name.trim() &&
        p.name.length <= 120 &&
        ['waiter', 'kitchen'].includes(p.role),
      'Usuário ou perfil inválido',
    );
    const token = randomBytes(32).toString('hex');
    const d = {
      id: randomUUID(),
      name: p.name.trim(),
      role: p.role,
      active: true,
      hash: hash(token),
      createdAt: now,
    };
    s.devices.push(d);
    const { hash: _, ...v } = d;
    return { ...v, token };
  }
  const d = s.devices.find((x) => x.id === p.id);
  check(d, 'Usuário não encontrado');
  if (a === 'device.rotate') {
    const token = randomBytes(32).toString('hex');
    d.hash = hash(token);
    d.active = true;
    const { hash: _, ...v } = d;
    return { ...v, token };
  }
  if (a === 'device.disable') {
    d.active = false;
    const { hash: _, ...v } = d;
    return v;
  }
  throw new RuleError('Operação desconhecida');
}
