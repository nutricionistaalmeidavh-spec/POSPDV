import { encodeEAN, encodeCode128B } from './barcode.js';
export function labelBits(code) {
  return encodeEAN(code) || encodeCode128B(code);
}
export function printLabels({ name, code, lines = [], width = 60, height = 40, copies = 1 }) {
  if (
    !Number.isInteger(copies) ||
    copies < 1 ||
    copies > 100 ||
    !Number.isFinite(width) ||
    width < 30 ||
    width > 100 ||
    !Number.isFinite(height) ||
    height < 25 ||
    height > 100
  )
    throw Error('Dimensões ou quantidade inválidas');
  const bits = labelBits(code),
    quiet = 10,
    frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;right:0;bottom:0';
  document.body.append(frame);
  const doc = frame.contentDocument,
    win = frame.contentWindow;
  try {
    doc.open();
    doc.write(
      '<!doctype html><html><head><meta charset="utf-8"><title>POSPDV — Etiquetas</title></head><body></body></html>',
    );
    doc.close();
    const style = doc.createElement('style');
    style.textContent =
      '@page{size:' +
      width +
      'mm ' +
      height +
      'mm;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif;color:#000}.label{width:' +
      width +
      'mm;height:' +
      height +
      'mm;padding:1.5mm;display:flex;flex-direction:column;justify-content:space-between;break-after:page;overflow:hidden}.label:last-child{break-after:auto}.name{font-size:9pt;font-weight:bold;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.meta{font-size:7pt;line-height:1.1}.barcode{width:100%;min-height:8mm;max-height:13mm;display:block}.code{text-align:center;font:6pt monospace;overflow-wrap:anywhere}';
    doc.head.append(style);
    for (let i = 0; i < copies; i++) {
      const label = doc.createElement('section');
      label.className = 'label';
      const title = doc.createElement('div');
      title.className = 'name';
      title.textContent = name;
      label.append(title);
      const info = doc.createElement('div');
      info.className = 'meta';
      for (const l of lines) {
        const row = doc.createElement('div');
        row.textContent = l;
        info.append(row);
      }
      label.append(info);
      const ns = 'http://www.w3.org/2000/svg',
        svg = doc.createElementNS(ns, 'svg');
      svg.setAttribute('class', 'barcode');
      svg.setAttribute('viewBox', '0 0 ' + (bits.length + quiet * 2) + ' 48');
      svg.setAttribute('preserveAspectRatio', 'none');
      for (let j = 0; j < bits.length; j++)
        if (bits[j] === '1') {
          const bar = doc.createElementNS(ns, 'rect');
          bar.setAttribute('x', String(j + quiet));
          bar.setAttribute('y', '0');
          bar.setAttribute('width', '1');
          bar.setAttribute('height', '48');
          svg.append(bar);
        }
      label.append(svg);
      const number = doc.createElement('div');
      number.className = 'code';
      number.textContent = code;
      label.append(number);
      doc.body.append(label);
    }
    win.addEventListener('afterprint', () => frame.remove(), { once: true });
    win.focus();
    win.print();
    setTimeout(() => frame.remove(), 60000);
  } catch (e) {
    frame.remove();
    throw e;
  }
}
