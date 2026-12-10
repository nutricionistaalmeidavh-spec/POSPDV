import {createServer} from 'node:http';import {createServer as createHttps} from 'node:https';
import {mkdirSync,createReadStream,statSync} from 'node:fs';import {resolve,extname,sep} from 'node:path';import {fileURLToPath} from 'node:url';
import {createStore} from './store.js';import {board,RuleError} from './domain.js';import {estimateCost} from './operations.js';import {parseTokens,authenticate,waiterState,waiterCommand} from './waiter.js';import {receipt,printRaw,readSerial,openDrawer} from './hardware.js';import {createRealtime} from './realtime.js';import {authenticateDevice,deviceState,deviceCommand,publicDevices} from './devices.js';import {report,shiftSummary} from './finance.js';import {pdf,spreadsheet} from './reports.js';import {lanConfig,publicLan,saveLan} from './lan.js';
const root=fileURLToPath(new URL('../src/',import.meta.url)),dir=process.env.POSPDV_DATA_DIR||fileURLToPath(new URL('../data/',import.meta.url));mkdirSync(dir,{recursive:true});const store=createStore(resolve(dir,'pos.sqlite'));
const tokens=parseTokens(process.env.POSPDV_WAITERS),cfg=lanConfig(dir);
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
const download=(res,data,type,name)=>{res.writeHead(200,{'Content-Type':type,'Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(data);};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
const remoteFiles=new Set(['/garcom.html','/garcom.js','/cozinha-remota.html','/cozinha-remota.js','/kds.js','/api.js','/operacao.css','/nexus.css','/realtime.js']);
const loopback=a=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(a);const localHost=h=>/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(h||'');
async function body(req,limit=65536){if(!req.headers['content-type']?.startsWith('application/json'))throw new RuleError('JSON obrigatório');let raw='',size=0;for await(const c of req){size+=c.length;if(size>limit)throw new RuleError('Requisição grande demais');raw+=c;}try{return JSON.parse(raw);}catch{throw new RuleError('JSON inválido');}}
function validCommand(p){return p&&typeof p.action==='string'&&p.data&&typeof p.data==='object'&&!Array.isArray(p.data);}
const hubs=[];const changed=()=>hubs.forEach(h=>h.changed());
const verifyDevice=(token,role)=>{const d=authenticateDevice(store.read(),token);return d?.role===role?d:null;};
const settings=()=>{const s=store.read().settings;return {printerIp:s.printerIp??process.env.POSPDV_PRINTER_IP??'',printerPort:s.printerPort??Number(process.env.POSPDV_PRINTER_PORT||9100),scalePort:s.scalePort??process.env.POSPDV_SCALE_PORT??'',scaleBaud:s.scaleBaud??Number(process.env.POSPDV_SCALE_BAUD||9600)};};
function reportFor(s,url){const from=url.searchParams.get('from'),to=url.searchParams.get('to');if(!/^\d{4}-\d{2}-\d{2}$/.test(from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(to||''))throw new RuleError('Informe o período');return report(s,Date.parse(from+'T00:00:00-03:00'),Date.parse(to+'T00:00:00-03:00')+86400000,from,to);}
function handler(secure=false){return async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost'),path=url.pathname,local=!secure&&loopback(req.socket.remoteAddress)&&localHost(req.headers.host),origin=(secure?'https://':'http://')+req.headers.host;
 if(req.method==='POST'&&req.headers.origin&&req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
 if(path.startsWith('/api/waiter/')||path.startsWith('/api/kitchen/')){
  const role=path.startsWith('/api/kitchen/')?'kitchen':'waiter',raw=req.headers.authorization||'',token=raw.startsWith('Bearer ')?raw.slice(7):'',device=verifyDevice(token,role),legacy=role==='waiter'&&!secure&&local?authenticate(tokens,raw):null;
  if(!device&&!legacy)return json(res,401,{error:'Credencial inválida'});
  if(path==='/api/'+role+'/state'&&req.method==='GET')return json(res,200,{...deviceState(store.read(),role),actor:device?.name||legacy});
  if(path==='/api/'+role+'/command'&&req.method==='POST'){const p=await body(req);if(!validCommand(p))return json(res,400,{error:'Comando inválido'});const result=store.command(p.action,p.data,(s,a,d)=>device?deviceCommand(s,a,d,authenticateDevice(s,token)):waiterCommand(s,a,d,legacy));changed();return json(res,200,{id:result.id,number:result.number});}return json(res,404,{error:'Não encontrado'});
 }
 if(!local&&!remoteFiles.has(path))return json(res,403,{error:'Área administrativa disponível apenas no caixa local'});
 if(path==='/api/state'&&req.method==='GET'){const s=store.read();return json(res,200,{...s,devices:publicDevices(s),board:board(s),costs:Object.fromEntries(s.products.map(p=>[p.code,estimateCost(s,p.code)])),shiftSummaries:s.shifts.map(sh=>({id:sh.id,...shiftSummary(s,sh)}))});}
 if(path==='/api/command'&&req.method==='POST'){const p=await body(req);if(!validCommand(p))return json(res,400,{error:'Comando inválido'});const result=store.command(p.action,p.data);changed();return json(res,200,{result});}
 if(path==='/api/report'&&req.method==='GET')return json(res,200,reportFor(store.read(),url));
 if(path==='/api/report.pdf'&&req.method==='GET')return download(res,await pdf(reportFor(store.read(),url)),'application/pdf','POSPDV-relatorio.pdf');
 if(path==='/api/report.xlsx'&&req.method==='GET')return download(res,await spreadsheet(reportFor(store.read(),url)),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','POSPDV-relatorio.xlsx');
 if(path==='/api/backup'&&req.method==='GET')return download(res,JSON.stringify(store.exportBackup()),'application/json','POSPDV-backup.json');
 if(path==='/api/restore'&&req.method==='POST'){const p=await body(req,50*1024*1024);if(p.confirm!=='RESTAURAR')throw new RuleError('Confirmação obrigatória');const result=store.restoreBackup(p.backup);changed();return json(res,200,{restored:true,recovery:result.recovery});}
 if(path==='/api/lan'&&req.method==='GET')return json(res,200,{...publicLan(dir),running:!!remote?.listening});
 if(path==='/api/lan'&&req.method==='POST'){try{return json(res,200,{...saveLan(dir,await body(req)),restartRequired:true});}catch(e){return json(res,422,{error:e.message});}}
 if(path==='/api/lan/certificate'&&req.method==='GET'){const c=lanConfig(dir);if(!c.cert)return json(res,404,{error:'Certificado não gerado'});return download(res,c.cert,'application/x-pem-file','POSPDV-local.crt');}
 if(path==='/api/hardware'&&req.method==='GET'){const s=settings();return json(res,200,{...s,printer:!!s.printerIp,scale:!!s.scalePort});}
 if(path==='/api/hardware/weight'&&req.method==='POST'){await body(req);const s=settings();try{return json(res,200,{weight:await readSerial(s.scalePort,s.scaleBaud)});}catch(e){return json(res,422,{error:e.message});}}
 if(path==='/api/hardware/drawer'&&req.method==='POST'){await body(req);const s=settings();try{return json(res,200,await openDrawer(s.printerIp,s.printerPort));}catch(e){return json(res,422,{error:e.message});}}
 if(path==='/api/hardware/print'&&req.method==='POST'){const p=await body(req),o=store.read().orders.find(o=>o.id===p?.id),s=settings();if(!o)return json(res,404,{error:'Comanda não encontrada'});try{return json(res,200,await printRaw(s.printerIp,receipt(o),s.printerPort));}catch(e){return json(res,422,{error:e.message});}}
 if(req.method!=='GET'&&req.method!=='HEAD')return json(res,405,{error:'Método inválido'});
 const file=resolve(root,'.'+decodeURIComponent(path==='/'?'/index.html':path));if(!file.startsWith(resolve(root)+sep)||!mime[extname(file)])return json(res,404,{error:'Não encontrado'});let stat;try{stat=statSync(file);}catch{return json(res,404,{error:'Não encontrado'});}if(!stat.isFile())return json(res,404,{error:'Não encontrado'});
 res.writeHead(200,{'Content-Type':mime[extname(file)],'X-Content-Type-Options':'nosniff','Content-Length':stat.size,'Cache-Control':'no-cache','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'});if(req.method==='HEAD')return res.end();createReadStream(file).pipe(res);
 }catch(e){if(!res.headersSent)json(res,e instanceof RuleError?422:500,{error:e instanceof RuleError?e.message:'Falha interna'});else res.end();if(!(e instanceof RuleError))console.error(e);}
};}
const server=createServer(handler());let remote=null;
hubs.push(createRealtime(server,{tokens,verifyDevice,initialRevision:store.read().events.length}));
if(cfg.enabled&&cfg.cert&&cfg.key){remote=createHttps({cert:cfg.cert,key:cfg.key,minVersion:'TLSv1.2'},handler(true));hubs.push(createRealtime(remote,{verifyDevice,lan:true,secure:true,initialRevision:store.read().events.length}));remote.on('error',e=>console.error('LAN TLS:',e.message));remote.listen(cfg.port,'0.0.0.0');}
server.listen(Number(process.env.PORT||3210),'127.0.0.1',()=>console.log('POSPDV: http://127.0.0.1:'+server.address().port));
function shutdown(){hubs.forEach(h=>h.close());remote?.close();server.close(()=>{store.close();process.exit(0);});}process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
