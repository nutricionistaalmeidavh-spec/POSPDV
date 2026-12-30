import { copyText, openExternal } from './platform.js';
import { permissionGroups } from './permissions.js';
import { installPromotions } from './promotion-ui.js';
import qrcode from './vendor/qrcode-generator.min.js';
import { $, load, act, feedback, button, locked, escape } from './ui.js';
import { confirmDialog, promptDialog } from './dialogs.js';
import { reveal } from './tabs.js';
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
  $('pair-result').replaceChildren();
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
    await copyText($('token').value);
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
  $('pair-result').replaceChildren();
};
// Segundo computador: enquanto há código na tela, acompanha até o outro conectar ou o prazo vencer.
let terminalTimer = null;
function renderTerminals(v) {
  clearTimeout(terminalTimer);
  $('terminal-code-box').hidden = !v.pending;
  if (v.pending) {
    $('terminal-code-value').textContent = v.pending.code.slice(0, 3) + ' ' + v.pending.code.slice(3);
    const minutes = Math.max(1, Math.ceil((v.pending.expires - Date.now()) / 60000));
    $('terminal-code-time').textContent =
      'Vale por mais ' + minutes + (minutes === 1 ? ' minuto' : ' minutos') + ' e só pode ser usado uma vez.';
    const known = v.terminals.length;
    terminalTimer = setTimeout(async () => {
      try {
        const next = await secondComputer();
        if (next.terminals.length > known) feedback('Computador conectado.');
      } catch (e) {
        feedback(e.message, true);
      }
    }, 3000);
  }
  $('terminal-list').replaceChildren(
    ...v.terminals.map((x) => {
      const row = document.createElement('div');
      row.className = 'detail-line';
      const label = document.createElement('span');
      label.textContent =
        x.name +
        ' · ' +
        (x.lastSeen && Date.now() - x.lastSeen < 60000
          ? 'Em uso'
          : x.lastSeen
            ? 'Visto às ' +
              new Date(x.lastSeen).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
            : 'Conectado em ' + new Date(x.createdAt).toLocaleDateString('pt-BR'));
      row.append(
        label,
        button(
          'Remover',
          locked(async () => {
            const sure = await confirmDialog(
              x.name + ' deixa de acessar o sistema e a vaga fica livre para outro computador.',
              { title: 'Remover computador?', ok: 'Remover', cancel: 'Cancelar' },
            );
            if (!sure) return;
            await json('/api/terminals/remove', { id: x.id });
            await secondComputer();
            feedback('Computador removido.');
          }),
          'danger',
        ),
      );
      return row;
    }),
  );
}
async function secondComputer() {
  const v = await json('/api/terminals');
  renderTerminals(v);
  return v;
}
$('terminal-code').onclick = locked(async () => {
  await json('/api/terminals/code', {});
  await secondComputer();
});
json('/api/auth/status')
  .then((s) => {
    $('second-main').hidden = s.terminal === true;
    $('second-remote').hidden = s.terminal !== true;
    return s.terminal ? null : secondComputer();
  })
  .catch((e) => feedback(e.message, true));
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
  $('setup-status').textContent = c.running
    ? 'Rede local em execução. Cadastre os dispositivos que deseja conectar.'
    : c.enabled
      ? 'Rede configurada. Reinicie o POSPDV para ativar.'
      : 'Rede desativada. Use o assistente para conectar dispositivos.';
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
  $('service-form').elements.servicePercent.value = (s?.settings?.serviceBps ?? 0) / 100;
  $('service-form').elements.serviceMode.value = s?.settings?.serviceMode || 'individual';
  $('service-form').elements.serviceCreditPayout.value = s?.settings?.serviceCreditPayout || 'received';
}
$('service-form').onsubmit = locked(async (e) => {
  const f = new FormData(e.target);
  await act('settings.service', {
    serviceBps: Math.round(Number(f.get('servicePercent')) * 100),
    serviceMode: f.get('serviceMode'),
    serviceCreditPayout: f.get('serviceCreditPayout'),
  });
  await cashierLimit();
  feedback('Taxa de serviço salva.');
});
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
      u.name +
      ' · ' +
      u.username +
      ' · ' +
      { admin: 'Administrador', manager: 'Gerente', cashier: 'Caixa' }[u.role] +
      ' · ' +
      (u.active ? 'Ativo' : 'Revogado');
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
    if (['cashier', 'manager'].includes(u.role))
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
    if (['cashier', 'manager'].includes(u.role)) a.append(button('Permissões', () => editPermissions(u)));
    if (u.active)
      a.append(
        button(
          'Gerar chave de recuperação offline',
          locked(async () => {
            if (!confirm('Gerar chave de uso único e invalidar a anterior? Guarde-a fora do computador.'))
              return;
            const result = await act('user.recoveryGenerate', { id: u.id });
            const dialog = document.createElement('dialog');
            const p = document.createElement('p');
            p.textContent = 'Chave exibida uma única vez. Guarde em local seguro.';
            const key = document.createElement('input');
            key.readOnly = true;
            key.value = result.code;
            key.style.width = '100%';
            dialog.append(
              p,
              key,
              button(
                'Copiar',
                locked(async () => {
                  await copyText(key.value);
                }),
              ),
              button('Fechar', () => dialog.close()),
            );
            document.body.append(dialog);
            dialog.addEventListener('close', () => dialog.remove(), { once: true });
            dialog.showModal();
          }),
        ),
      );
    row.append(label, a);
    $('local-users').append(row);
  }
}
function editPermissions(u) {
  const dialog = document.createElement('dialog'),
    form = document.createElement('form');
  const h = document.createElement('h2');
  h.textContent = 'Permissões de ' + u.name;
  form.append(h);
  const names = {
    orders: 'Comandas e mesas',
    discounts: 'Descontos e cancelamentos',
    payment: 'Receber pagamentos',
    cash: 'Operações de caixa',
    customers: 'Cadastro de clientes',
    delivery: 'Delivery',
    kitchen: 'Cozinha',
    catalog: 'Editar catálogo',
  };
  const fields = Object.keys(permissionGroups).map((k) => {
    const field = document.createElement('input');
    field.type = 'checkbox';
    field.checked = u.permissions ? u.permissions.includes(k) : k !== 'catalog' || u.catalogAllowed;
    const label = document.createElement('label');
    label.className = 'field';
    label.append(field, document.createTextNode(names[k]));
    form.append(label);
    return [k, field];
  });
  const save = document.createElement('button');
  save.textContent = 'Salvar permissões';
  save.className = 'btn primary';
  form.append(
    save,
    button('Cancelar', () => dialog.close()),
  );
  form.onsubmit = locked(async () => {
    await act('user.permissions', {
      id: u.id,
      permissions: fields.filter(([, f]) => f.checked).map(([k]) => k),
    });
    dialog.close();
    await devices();
  });
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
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

let setupStep = 0,
  setupMode = 'network';
const setup = $('setup-dialog');
function openSection(id) {
  const form = $(id);
  reveal(form);
  const panel = form.closest('.collapsible-panel');
  if (panel?.querySelector('.collapse-body')?.hidden) panel.querySelector('.collapse-toggle').click();
  form.scrollIntoView({ block: 'center', behavior: 'smooth' });
  form.querySelector('input:not([type="hidden"]),select,button')?.focus();
}
async function renderSetup() {
  $('setup-back').disabled = setupStep === 0;
  $('setup-next').textContent = setupStep === 2 ? 'Concluir' : 'Avançar';
  $('setup-title').textContent =
    (setupMode === 'network' ? 'Conectar dispositivo' : 'Configurar equipamento') +
    ' · ' +
    (setupStep + 1) +
    '/3';
  const content = $('setup-content');
  content.replaceChildren();
  const p = document.createElement('p');
  content.append(p);
  if (setupMode === 'network') {
    const c = await json('/api/lan');
    if (setupStep === 0) {
      p.textContent = c.running
        ? 'Rede local ativa. Confirme que o aparelho está no mesmo Wi-Fi.'
        : 'Ative a rede e gere o certificado se ainda não houver um. Reinicie o aplicativo após salvar.';
      content.append(
        button('Abrir configuração de rede', () => {
          setup.close();
          openSection('lan-form');
        }),
      );
    } else if (setupStep === 1) {
      p.textContent =
        'Crie uma credencial individual para o garçom ou cozinha. Copie a credencial e guarde em local seguro; ela não é exibida novamente.';
      content.append(
        button('Cadastrar terminal', () => {
          setup.close();
          openSection('device-form');
        }),
      );
    } else {
      p.textContent = c.running
        ? 'Servidor HTTPS em execução. Instale o certificado público no aparelho e abra um dos endereços abaixo. A conexão no aparelho deve ser confirmada nele.'
        : 'O servidor HTTPS ainda não está em execução. Ative a rede, reinicie o POSPDV e volte ao assistente.';
      for (const ip of c.addresses)
        for (const role of ['garcom.html', 'cozinha-remota.html']) {
          const url = 'https://' + ip + ':' + c.port + '/' + role;
          const line = document.createElement('div');
          line.className = 'group';
          const text = document.createElement('p');
          text.textContent = url;
          const copy = button('Copiar endereço', async () => {
            try {
              await copyText(url);
              copy.textContent = 'Copiado';
            } catch {
              text.tabIndex = 0;
              text.focus();
            }
          });
          line.append(text, qrImage(url), copy);
          content.append(line);
        }
      const cert = document.createElement('a');
      cert.href = '/api/lan/certificate';
      cert.className = 'btn';
      cert.textContent = 'Baixar certificado público';
      if (c.hasCertificate) content.append(cert);
    }
  } else {
    if (setupStep === 0) {
      p.textContent =
        'Conecte a impressora à rede local ou a balança à porta serial. Consulte o IP e a porta no equipamento.';
    } else if (setupStep === 1) {
      p.textContent =
        'Informe os dados da impressora e da balança. O teste de impressão e leitura pode ser feito na tela de equipamentos.';
      content.append(
        button('Abrir configuração', () => {
          setup.close();
          openSection('hardware-form');
        }),
      );
    } else {
      p.textContent =
        'Valide a impressão e o peso na tela de equipamentos, com o dispositivo físico conectado.';
      const link = document.createElement('a');
      link.className = 'btn primary';
      link.href = 'equipamentos.html';
      link.textContent = 'Abrir testes de equipamentos';
      content.append(link);
    }
  }
}
function startSetup(mode) {
  setupMode = mode;
  setupStep = 0;
  setup.showModal();
  renderSetup().catch((e) => {
    $('setup-content').textContent = e.message;
  });
}
$('setup-network').onclick = () => startSetup('network');
$('setup-hardware').onclick = () => startSetup('hardware');
$('setup-close').onclick = () => setup.close();
$('setup-back').onclick = locked(async () => {
  setupStep = Math.max(0, setupStep - 1);
  await renderSetup();
});
$('setup-next').onclick = locked(async () => {
  if (setupStep === 2) setup.close();
  else {
    setupStep++;
    await renderSetup();
  }
});

function qrImage(url) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const img = document.createElement('img');
  img.className = 'lan-qr';
  img.alt = 'QR Code para abrir ' + url;
  img.src = qr.createDataURL(5, 20);
  return img;
}
let logo = '';
function showLogo() {
  $('business-logo').hidden = !logo;
  if (logo) $('business-logo').src = logo;
  else $('business-logo').removeAttribute('src');
}
async function backupHistory() {
  const status = await json('/api/backup/automatic');
  const root = $('backup-history');
  root.replaceChildren();
  if (status.lastError) {
    const error = document.createElement('p');
    error.setAttribute('role', 'alert');
    error.textContent = status.lastError;
    root.append(error);
  }
  for (const name of status.files) {
    const a = document.createElement('a');
    a.href = '/api/backup/automatic/file?name=' + encodeURIComponent(name);
    a.className = 'btn';
    a.textContent = name.slice(7, 17);
    root.append(a);
  }
  if (!status.files.length) root.append('Nenhuma cópia automática registrada.');
  for (const name of status.nativeFiles || []) {
    const a = document.createElement('a');
    a.href = '/api/backup/automatic/file?name=' + encodeURIComponent(name);
    a.className = 'btn';
    a.textContent = 'SQLite · ' + name.slice(7, 17);
    root.append(
      a,
      button(
        'Conferir e restaurar',
        locked(async () => {
          const preview = await json('/api/restore/native', { name, preview: true });
          if (
            (await promptDialog(
              'Cópia ' +
                name +
                '\nProdutos: ' +
                preview.products +
                '\nComandas: ' +
                preview.orders +
                '\nContas: ' +
                preview.accounts +
                '\nSubstituir a base? Digite RESTAURAR.',
            )) !== 'RESTAURAR'
          )
            return;
          await json('/api/restore/native', { name, checksum: preview.checksum, confirm: 'RESTAURAR' });
          await confirmDialog('Cópia restaurada. A base anterior foi preservada. Entre novamente.', {
            title: 'Restauração concluída',
            ok: 'Entrar novamente',
            cancel: 'Fechar',
          });
          location.replace('/login.html');
        }),
        'danger',
      ),
    );
  }
}
const renderPromotions = installPromotions(async (render = true) => {
  if (!render) return load();
  await extraSettings();
});
async function extraSettings() {
  const s = await load(),
    settings = s.settings || {},
    business = settings.business || {};
  const f = $('business-form').elements;
  f.name.value = business.name || 'Matriz';
  f.phone.value = business.phone || '';
  f.address.value = business.address || '';
  f.theme.value = business.theme || 'orange';
  logo = business.logo || '';
  showLogo();
  $('auto-backup-form').elements.enabled.checked = settings.autoBackup !== false;
  $('auto-backup-form').elements.retention.value = settings.backupRetention || 14;
  $('analytics-form').elements.enabled.checked = settings.variableBps != null;
  $('analytics-form').elements.percent.value = (settings.variableBps || 0) / 100;
  renderPromotions(s);
  $('admin-controls').elements.commission.value = (settings.commissionBps || 0) / 100;
  $('admin-controls').elements.closeApproval.checked = settings.cashCloseApproval === true;
  $('public-menu-enabled').checked = settings.publicMenu === true;
  $('multi-cash-form').elements.enabled.checked = settings.multiCash === true;
  $('multi-cash-form').elements.lan.checked = settings.cashLan === true;
  $('blind-cash-form').elements.enabled.checked = settings.blindCashClose === true;
  const fees = settings.paymentFees || {};
  renderCreditPlans(fees.creditPlans || []);
  for (const method of ['credit', 'debit']) {
    const f = $('payment-fees-form').elements;
    f[method + 'Bps'].value = (fees[method]?.bps || 0) / 100;
    f[method + 'Fixed'].value = (fees[method]?.fixed || 0) / 100;
    f[method + 'Passed'].checked = !!fees[method]?.passed;
  }
  const pix = settings.pix;
  for (const key of ['type', 'key', 'name', 'city'])
    $('pix-form').elements[key].value = pix?.[key] || (key === 'type' ? 'cpf' : '');
  await backupHistory();
}
$('admin-controls').onsubmit = locked(async (e) => {
  const fields = e.target.elements;
  await act('settings.adminControls', {
    commissionBps: Math.round(Number(fields.commission.value) * 100),
    cashCloseApproval: fields.closeApproval.checked,
  });
  await extraSettings();
  feedback('Controles salvos.');
});
$('admin-diagnostics').onclick = locked(async () => {
  const data = await json('/api/admin/diagnostics');
  const root = $('admin-output');
  const pre = document.createElement('pre');
  pre.textContent = JSON.stringify(data, null, 2);
  root.replaceChildren(pre);
  root.append(
    button(
      'Copiar diagnóstico',
      locked(async () => copyText(pre.textContent)),
    ),
  );
});
$('admin-audit').onclick = locked(async () => {
  const q = await promptDialog('Buscar por operação, usuário ou entidade (vazio = todas)', '');
  if (q === null) return;
  const root = $('admin-output'),
    list = document.createElement('div');
  let next = null;
  const more = button(
    'Mais registros',
    locked(async () => page()),
  );
  async function page() {
    const data = await json(
      '/api/admin/audit?q=' + encodeURIComponent(q) + (next === null ? '' : '&before=' + next),
    );
    for (const e of data.rows) {
      const row = document.createElement('p');
      row.textContent =
        new Date(e.at).toLocaleString('pt-BR') +
        ' · ' +
        (e.actor || 'Sistema') +
        ' · ' +
        e.action +
        ' · ' +
        (e.entity || '') +
        (e.approvedBy ? ' · Aprovado por ' + e.approvedBy : '');
      list.append(row);
    }
    next = data.next;
    more.hidden = next === null;
  }
  root.replaceChildren(list, more);
  await page();
  root.append(
    button(
      'Copiar registros exibidos',
      locked(async () => copyText(list.innerText)),
    ),
  );
});
$('public-menu-save').onclick = locked(async () => {
  await act('settings.publicMenu', { enabled: $('public-menu-enabled').checked });
  await extraSettings();
  feedback('Cardápio configurado.');
});
$('public-menu-qr').onclick = locked(async () => {
  const s = await load();
  if (!s.settings.publicMenu) throw Error('Ative a consulta primeiro');
  const lan = await json('/api/lan');
  if (!lan.enabled || !lan.running) throw Error('Ative a rede HTTPS local e reinicie o servidor primeiro');
  if (!lan.addresses.length) throw Error('Nenhum IP local disponível na rede Wi-Fi.');
  const address = await promptDialog(
    'IP local do servidor (mesma rede Wi-Fi):\n' + lan.addresses.join('\n'),
    lan.addresses[0],
  );
  if (address === null) return;
  if (!lan.addresses.includes(address)) throw Error('Selecione um IP local deste servidor.');
  const table = await promptDialog(
    'Mesa (número na lista, vazio = cardápio geral)\n' +
      s.tables.map((t, i) => i + 1 + ' — ' + t.name).join('\n'),
    '',
  );
  if (table === null) return;
  const t = table ? s.tables[Number(table) - 1] : null;
  if (table && !t) throw Error('Mesa inválida');
  const url =
    'https://' + address + ':' + lan.port + '/cardapio' + (t ? '?mesa=' + encodeURIComponent(t.id) : '');
  const a = document.createElement('a');
  a.href = url;
  a.textContent = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  if (globalThis.pospdvDesktop)
    a.onclick = (event) => {
      event.preventDefault();
      openExternal(url).catch((error) => feedback(error.message, true));
    };
  $('public-menu-result').replaceChildren(qrImage(url), a);
});
$('multi-cash-form').onsubmit = locked(async (e) => {
  const f = e.target.elements;
  if (f.lan.checked && !f.enabled.checked)
    throw Error('Ative caixas independentes para permitir terminais LAN');
  await act('settings.multiCash', { enabled: f.enabled.checked, lan: f.lan.checked });
  await extraSettings();
  feedback('Política de caixas salva.');
});
$('blind-cash-form').onsubmit = locked(async (e) => {
  await act('settings.blindCashClose', { enabled: e.target.elements.enabled.checked });
  await extraSettings();
  feedback('Política salva para os próximos turnos.');
});
function renderCreditPlans(plans) {
  const root = $('credit-plan-fields');
  root.replaceChildren();
  for (let n = 2; n <= 12; n++) {
    const row = document.createElement('fieldset');
    row.dataset.installments = String(n);
    row.innerHTML =
      '<legend>' +
      n +
      'x</legend><div class="formrow">' +
      '<label><input type="checkbox" data-enabled /> Disponível</label>' +
      '<label class="field">Taxa/juros (%)<input type="number" data-bps min="0" max="100" step=".01" required /></label>' +
      '<label class="field">Fixo (R$)<input type="number" data-fixed min="0" step=".01" required /></label>' +
      '<label><input type="checkbox" data-passed /> Repassar</label></div>';
    const plan = plans.find((v) => v.installments === n);
    row.querySelector('[data-enabled]').checked = !!plan;
    row.querySelector('[data-bps]').value = (plan?.bps || 0) / 100;
    row.querySelector('[data-fixed]').value = (plan?.fixed || 0) / 100;
    row.querySelector('[data-passed]').checked = !!plan?.passed;
    root.append(row);
  }
}
$('payment-fees-form').onsubmit = locked(async (e) => {
  const f = e.target.elements;
  const config = Object.fromEntries(
    ['credit', 'debit'].map((method) => [
      method,
      {
        bps: Math.round(Number(f[method + 'Bps'].value) * 100),
        fixed: Math.round(Number(f[method + 'Fixed'].value) * 100),
        passed: f[method + 'Passed'].checked,
      },
    ]),
  );
  config.creditPlans = [...$('credit-plan-fields').children]
    .filter((r) => r.querySelector('[data-enabled]').checked)
    .map((r) => ({
      installments: Number(r.dataset.installments),
      bps: Math.round(Number(r.querySelector('[data-bps]').value) * 100),
      fixed: Math.round(Number(r.querySelector('[data-fixed]').value) * 100),
      passed: r.querySelector('[data-passed]').checked,
    }));
  await act('settings.paymentFees', { config });
  await extraSettings();
  feedback('Taxas salvas.');
});
$('pix-form').onsubmit = locked(async (e) => {
  await act('settings.pix', { config: Object.fromEntries(new FormData(e.target)) });
  await extraSettings();
  feedback('Chave Pix salva.');
});
$('pix-disable').onclick = locked(async () => {
  if (!confirm('Desativar geração de QR Code Pix?')) return;
  await act('settings.pix', { config: null });
  await extraSettings();
  feedback('QR Code Pix desativado.');
});
$('business-form').elements.logo.onchange = locked(async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5000000)
    throw Error('Selecione uma imagem de até 5 MB');
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 180 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  logo = canvas.toDataURL('image/webp', 0.72);
  if (logo.length > 45000) {
    logo = '';
    throw Error('Imagem muito complexa; tente outra.');
  }
  showLogo();
});
$('remove-logo').onclick = () => {
  logo = '';
  $('business-form').elements.logo.value = '';
  showLogo();
};
$('business-form').onsubmit = locked(async (e) => {
  const f = e.target.elements;
  const business = await act('settings.business', {
    name: f.name.value,
    phone: f.phone.value,
    address: f.address.value,
    logo,
    theme: f.theme.value,
  });
  document.dispatchEvent(new CustomEvent('pospdv-business', { detail: business }));
  feedback('Identidade salva.');
});
$('analytics-form').onsubmit = locked(async (e) => {
  const f = e.target.elements;
  await act('settings.analytics', {
    variableBps: f.enabled.checked ? Math.round(Number(f.percent.value) * 100) : null,
  });
  feedback('Critérios de BI salvos.');
});
$('auto-backup-form').onsubmit = locked(async (e) => {
  const f = e.target.elements;
  await act('settings.backup', { autoBackup: f.enabled.checked, backupRetention: Number(f.retention.value) });
  await backupHistory();
  feedback('Política de backup salva.');
});
$('backup-now').onclick = locked(async () => {
  await json('/api/backup/automatic', {});
  await backupHistory();
  feedback(
    'Cópia de hoje criada com os dados de ' +
      new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) +
      '. A cópia anterior de hoje foi substituída.',
  );
});
extraSettings().catch((e) => feedback(e.message, true));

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
    qrImage(result.url),
  );
  try {
    await copyText(result.url);
    feedback('Link de pareamento copiado.');
  } catch {
    field.select();
  }
});
