import { spawn } from 'node:child_process';
import { validatePrinterQueueName } from './windows-raw-printer.js';
const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$j=[Console]::In.ReadToEnd() | ConvertFrom-Json
$d=New-Object System.Drawing.Printing.PrintDocument
$d.PrinterSettings.PrinterName=[string]$j.queue
if(-not $d.PrinterSettings.IsValid){throw 'Fila inválida'}
$d.DocumentName='POSPDV - Comprovante nao fiscal'
$d.PrintController=New-Object System.Drawing.Printing.StandardPrintController
$d.DefaultPageSettings.PaperSize=New-Object System.Drawing.Printing.PaperSize('A4',827,1169)
$font=New-Object System.Drawing.Font('Consolas',9)
$script:offset=0
$lines=([string]$j.text).Split([char]10)
$d.add_PrintPage({
 param($sender,$e)
 $y=30
 while($script:offset -lt $lines.Length -and $y -lt 530){
  $line=$lines[$script:offset]
  $e.Graphics.DrawString($line,$font,[System.Drawing.Brushes]::Black,30,$y)
  $y+=14;$script:offset++
 }
 $e.HasMorePages=($script:offset -lt $lines.Length)
})
try{$d.Print()}finally{$font.Dispose();$d.Dispose()}
`;
function ps(script, data) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let out = '',
      err = '',
      done = false;
    const finish = (e, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      e ? reject(e) : resolve(v);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(Error('Tempo de resposta Windows excedido'));
    }, 15000);
    child.stdout.on('data', (b) => {
      out += b;
      if (out.length > 1000000) {
        child.kill();
        finish(Error('Resposta excessiva'));
      }
    });
    child.stderr.on('data', (b) => (err = (err + b).slice(-600)));
    child.once('error', finish);
    child.once('close', (code) => finish(code === 0 ? null : Error('Windows: ' + err), out));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(data));
  });
}
export async function windowsDocument(queue, text) {
  if (process.platform !== 'win32' || !validatePrinterQueueName(queue)) throw Error('Fila Windows inválida');
  return ps(script, {
    queue,
    text: String(text)
      .split('\n')
      .flatMap((s) => s.match(/.{1,90}/g) || [''])
      .join('\n'),
  });
}
export async function windowsPrinters() {
  if (process.platform !== 'win32') return [];
  const raw = await ps(
    "Add-Type -AssemblyName System.Drawing; $items=@([System.Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { $p=New-Object System.Drawing.Printing.PrinterSettings; $p.PrinterName=[string]$_; [pscustomobject]@{name=[string]$_; default=[bool]$p.IsDefaultPrinter} }) | Sort-Object @{Expression='default';Descending=$true},name; @($items | ForEach-Object { [string]$_.name }) | ConvertTo-Json -Compress",
    {},
  );
  const v = JSON.parse(raw.trim() || '[]');
  return Array.isArray(v) ? v : [v];
}
