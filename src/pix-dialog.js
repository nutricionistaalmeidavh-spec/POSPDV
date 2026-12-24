import { copyText } from './platform.js';
import qrcode from './vendor/qrcode-generator.min.js';
import { buildPixPayload, pixPaymentCents } from './pix.js';
import { money } from './api.js';

export async function confirmPix(config, order, payments) {
  // O recebimento pode ser só parte da comanda; o servidor confere o valor com o saldo.
  const received = payments.reduce((n, p) => n + p.amount, 0);
  const amount = pixPaymentCents(received, payments);
  if (!amount || !config) return true;
  const payload = buildPixPayload(config, amount, 'POS' + order.number);
  const qr = qrcode(0, 'M');
  qr.addData(payload);
  qr.make();
  const d = document.createElement('dialog');
  d.innerHTML =
    '<form method="dialog"><h2>Receber via Pix</h2><p class="pix-value"></p><img alt="QR Code Pix" width="220" height="220" />' +
    '<label class="field">Pix copia e cola<textarea readonly rows="4"></textarea></label>' +
    '<button type="button" class="btn pix-copy">Copiar código</button>' +
    '<p>Confirme o recebimento no seu banco. O POSPDV não consulta nem confirma transações automaticamente.</p>' +
    '<div class="actions"><button value="cancel" class="btn">Voltar</button>' +
    '<button value="ok" class="btn success">Recebimento conferido</button></div></form>';
  d.querySelector('.pix-value').textContent = money(amount) + ' — ' + config.name;
  d.querySelector('img').src = qr.createDataURL(5, 20);
  const area = d.querySelector('textarea');
  area.value = payload;
  const copy = d.querySelector('.pix-copy');
  copy.onclick = async () => {
    try {
      await copyText(payload);
      copy.textContent = 'Código copiado';
    } catch {
      area.select();
      copy.textContent = 'Selecione e copie o código';
    }
  };
  document.body.append(d);
  return new Promise((resolve) => {
    d.addEventListener('close', () => {
      const accepted = d.returnValue === 'ok';
      d.remove();
      resolve(accepted);
    });
    d.showModal();
  });
}
