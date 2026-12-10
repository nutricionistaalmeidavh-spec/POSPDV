import { $, load, act, feedback, button, locked, escape } from './ui.js';
async function json(path, data) {
  const r = await fetch(
    path,
    data === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
  );
  const j = await r.json();
  if (!r.ok) throw Error(j.error);
  return j;
}
async function devices() {
  const s = await load();
  renderUsers(s.users || []);
  $('devices').replaceChildren();
  for (const d of s.devices) {
    const row = document.createElement('div');
    row.className = 'detail-line';
    const label = document.createElement('span');
    label.textContent =
      d.name +
      ' · ' +
      (d.role === 'waiter' ? 'Garçom' : 'Cozinha') +
      ' · ' +
      (d.active ? 'Ativo' : 'Revogado');
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      button(
        'Nova credencial',
        locked(async () => {
          if (!confirm('Invalidar a credencial anterior?')) return;
          show((await act('device.rotate', { id: d.id })).token);
          await devices();
        }),
      ),
    );
    if (d.active)
      actions.append(
        button(
          'Revogar',
          locked(async () => {
            if (confirm('Revogar este acesso?')) {
              await act('device.disable', { id: d.id });
              await devices();
            }
          }),
          'danger',
        ),
      );
    row.append(label, actions);
    $('devices').append(row);
  }
}
function show(t) {
  $('token-box').hidden = false;
  $('token').value = t;
  $('pair-result').hidden = true;
  $('pair-result').textContent = '';
}
$('device-form').onsubmit = locked(async (e) => {
  const v = Object.fromEntries(new FormData(e.target));
  show((await act('device.save', v)).token);
  e.target.reset();
  await devices();
  feedback('Credencial criada.');
});
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('token').value);
    feedback('Credencial copiada.');
  } catch {
    $('token').select();
    feedback('Selecione e copie a credencial.');
  }
};
$('hide-token').onclick = () => {
  $('token').value = '';
  $('token-box').hidden = true;
  $('pair-result').hidden = true;
  $('pair-result').textContent = '';
};
async function lan() {
  const c = await json('/api/lan'),
    f = $('lan-form');
  f.elements.enabled.value = String(c.enabled);
  f.elements.port.value = c.port;
  $('lan-status').textContent =
    (c.running ? 'Servidor HTTPS ativo' : c.enabled ? 'Aguardando reinício' : 'Rede desativada') +
    ' · ' +
    (c.certificate
      ? c.certificate.expired
        ? 'Certificado VENCIDO'
        : 'Certificado válido até ' +
          new Date(c.certificate.validTo).toLocaleDateString('pt-BR') +
          ' (' +
          c.certificate.daysLeft +
          ' dias)'
      : 'Sem certificado');
  const cert = c.certificate,
    alertBox = $('cert-alert');
  alertBox.hidden = !(cert && (cert.expired || cert.expiringSoon));
  if (!alertBox.hidden) {
    $('cert-alert-title').textContent = cert.expired
      ? 'O certificado da rede local venceu'
      : 'O certificado da rede local vence em ' + cert.daysLeft + ' dias';
    $('cert-alert-text').textContent = cert.expired
      ? 'Tablets de garçom e telas da cozinha não conseguem conectar até a renovação.'
      : 'Depois do vencimento, tablets de garçom e telas da cozinha param de conectar. Renove com antecedência.';
  }
  $('cert-renew').onclick = locked(async () => {
    if (!confirm('Gerar um certificado novo? Será preciso reinstalá-lo nos tablets e telas da cozinha.'))
      return;
    await json('/api/lan', { enabled: c.enabled, port: c.port, generate: true });
    await lan();
    feedback('Certificado renovado. Reinicie o POSPDV e reinstale nos aparelhos.');
  });
  $('pair-address').replaceChildren(...c.addresses.map((ip) => new Option(ip, ip)));
  $('pair-link').disabled = !c.running || !c.addresses.length;
  $('addresses').innerHTML = c.addresses
    .map(
      (ip) =>
        '<p><b>' +
        escape(ip) +
        '</b><br>Garçom: https://' +
        escape(ip) +
        ':' +
        c.port +
        '/garcom.html<br>Cozinha: https://' +
        escape(ip) +
        ':' +
        c.port +
        '/cozinha-remota.html</p>',
    )
    .join('');
}
$('lan-form').onsubmit = locked(async (e) => {
  const f = e.target,
    v = new FormData(f),
    cert = f.elements.cert.files[0],
    key = f.elements.key.files[0],
    ca = f.elements.ca.files[0];
  if (!!cert !== !!key) throw Error('Selecione certificado e chave');
  await json('/api/lan', {
    enabled: v.get('enabled') === 'true',
    port: Number(v.get('port')),
    generate: v.has('generate'),
    ...(cert
      ? { cert: await cert.text(), key: await key.text(), ...(ca ? { ca: await ca.text() } : {}) }
      : {}),
  });
  f.elements.generate.checked = false;
  f.elements.cert.value = f.elements.key.value = f.elements.ca.value = '';
  await lan();
  feedback('Configuração salva. Reinicie o POSPDV.');
});
$('restore-form').onsubmit = locked(async (e) => {
  const f = e.target,
    file = f.elements.file.files[0];
  if (f.elements.confirm.value !== 'RESTAURAR') throw Error('Digite RESTAURAR');
  if (file.size > 256 * 1024 * 1024) throw Error('Arquivo acima de 256 MB');
  if (!confirm('Substituir toda a base por este backup?')) return;
  const b = JSON.parse(await file.text());
  await json('/api/restore', { backup: b, confirm: 'RESTAURAR' });
  f.reset();
  await devices();
  await hardware();
  feedback('Backup restaurado. Cópia anterior preservada.');
});
async function hardware() {
  const h = await json('/api/hardware');
  for (const k of ['printerIp', 'printerPort', 'scalePort', 'scaleBaud'])
    $('hardware-form').elements[k].value = h[k];
}
$('hardware-form').onsubmit = locked(async (e) => {
  const v = Object.fromEntries(new FormData(e.target));
  await act('settings.save', { ...v, printerPort: Number(v.printerPort), scaleBaud: Number(v.scaleBaud) });
  await hardware();
  feedback('Equipamentos configurados.');
});
async function cashierLimit() {
  const s = await load();
  $('cashier-form').elements.cashierDiscountPct.value = s?.settings?.cashierDiscountPct ?? 10;
}
$('cashier-form').onsubmit = locked(async (e) => {
  const v = Number(new FormData(e.target).get('cashierDiscountPct'));
  await act('settings.cashier', { cashierDiscountPct: v });
  await cashierLimit();
  feedback('Limite de desconto do caixa salvo.');
});
Promise.all([devices(), lan(), hardware(), cashierLimit()]).catch((e) => feedback(e.message, true));

function renderUsers(users) {
  $('local-users').replaceChildren();
  for (const u of users) {
    const row = document.createElement('div');
    row.className = 'detail-line';
    const label = document.createElement('span');
    label.textContent =
      u.name + ' · ' + u.username + ' · ' + u.role + ' · ' + (u.active ? 'Ativo' : 'Revogado');
    const a = document.createElement('div');
    a.className = 'actions';
    a.append(
      button('Alterar senha', () => {
        passwordUser = u.id;
        $('password-form').reset();
        $('password-dialog').showModal();
      }),
      button(
        u.active ? 'Revogar' : 'Ativar',
        locked(async () => {
          if (confirm('Alterar acesso de ' + u.name + '?')) {
            await act(u.active ? 'user.disable' : 'user.enable', { id: u.id });
            await devices();
          }
        }),
      ),
    );
    if (u.role === 'cashier')
      a.append(
        button(
          u.catalogAllowed ? 'Revogar edição do cardápio' : 'Autorizar edição do cardápio',
          locked(async () => {
            await act('user.catalogPermission', { id: u.id, allowed: !u.catalogAllowed });
            await devices();
            feedback('Permissão de cardápio atualizada.');
          }),
        ),
      );
    row.append(label, a);
    $('local-users').append(row);
  }
}
$('user-form').onsubmit = locked(async (e) => {
  await act('user.create', Object.fromEntries(new FormData(e.target)));
  e.target.reset();
  await devices();
  feedback('Usuário criado.');
});

let passwordUser;
$('password-close').onclick = () => $('password-dialog').close();
$('password-form').onsubmit = locked(async (e) => {
  await act('user.password', { id: passwordUser, password: new FormData(e.target).get('password') });
  $('password-dialog').close();
  await devices();
  feedback('Senha alterada.');
});

json('/api/backup/status')
  .then((status) => {
    $('auto-backup-status').textContent = status.latest
      ? 'Último backup automático: ' + status.latest + ' · ' + status.count + ' cópias locais'
      : 'Backup diário automático habilitado; nenhuma cópia registrada ainda.';
  })
  .catch((e) => {
    $('auto-backup-status').textContent = e.message;
  });

$('pair-link').onclick = locked(async () => {
  const result = await json('/api/pairing/create', {
    token: $('token').value,
    address: $('pair-address').value,
  });
  const output = $('pair-result');
  output.hidden = false;
  const field = document.createElement('input');
  field.readOnly = true;
  field.value = result.url;
  field.style.width = '100%';
  output.replaceChildren(
    document.createTextNode(
      'Link de uso único, válido por cinco minutos. Abra no dispositivo com o certificado instalado.',
    ),
    field,
  );
  try {
    await navigator.clipboard.writeText(result.url);
    feedback('Link de pareamento copiado.');
  } catch {
    field.select();
  }
});
