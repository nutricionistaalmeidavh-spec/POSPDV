import {createServer} from 'node:http';
import {mkdirSync,createReadStream,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from './store.js';
import {board,RuleError} from './domain.js';
import {estimateCost} from './operations.js';
import {parseTokens,authenticate,waiterState,waiterCommand} from './waiter.js';
import {receipt,printRaw,readSerial} from './hardware.js';
import {createRealtime} from './realtime.js';
const root=fileURLToPath(new URL('../src/',import.meta.url)),dir=process.env.POSPDV_DATA_DIR||fileURLToPath(new URL('../data/',import.meta.url));mkdirSync(dir,{recursive:true});const store=createStore(resolve(dir,'pos.sqlite'));
const tokens=parseTokens(process.env.POSPDV_WAITERS),lan=process.env.POSPDV_LAN==='1';if(lan&&!tokens.length)throw Error('Configure credenciais de garçons antes de ativar LAN');
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
const remoteFiles=new Set(['/garcom.html','/garcom.js','/api.js','/operacao.css','/nexus.css','/realtime.js']);
const loopback=a=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(a);
const localHost=h=>/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(h||'');
async function body(req){if(!req.headers['content-type']?.startsWith('application/json'))throw new RuleError('JSON obrigatório');let raw='';for await(const c of req){raw+=c;if(raw.length>65536)throw new RuleError('Requisição grande demais');}try{return JSON.parse(raw);}catch{throw new RuleError('JSON inválido');}}
function validCommand(p){return p&&typeof p.action==='string'&&p.data&&typeof p.data==='object'&&!Array.isArray(p.data);}
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost'),path=url.pathname,local=loopback(req.socket.remoteAddress)&&localHost(req.headers.host);
 if(req.method==='POST'&&req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return json(res,403,{error:'Origem inválida'});
 if(path.startsWith('/api/waiter/')){const actor=authenticate(tokens,req.headers.authorization);if(!actor)return json(res,401,{error:'Credencial inválida'});
 if(path==='/api/waiter/state'&&req.method==='GET')return json(res,200,{...waiterState(store.read()),actor});
 if(path==='/api/waiter/command'&&req.method==='POST'){const p=await body(req);if(!validCommand(p))return json(res,400,{error:'Comando inválido'});const result=store.command(p.action,p.data,(s,a,d)=>waiterCommand(s,a,d,actor));realtime.changed();return json(res,200,{id:result.id,number:result.number});}return json(res,404,{error:'Não encontrado'});}
 if(!local&&!remoteFiles.has(path))return json(res,403,{error:'Área administrativa disponível apenas no caixa local'});
 if(path==='/api/state'&&req.method==='GET'){const s=store.read();return json(res,200,{...s,board:board(s),costs:Object.fromEntries(s.products.map(p=>[p.code,estimateCost(s,p.code)]))});}
 if(path==='/api/command'&&req.method==='POST'){const p=await body(req);if(!validCommand(p))return json(res,400,{error:'Comando inválido'});const result=store.command(p.action,p.data);realtime.changed();return json(res,200,{result});}
 if(path==='/api/hardware'&&req.method==='GET')return json(res,200,{printer:!!process.env.POSPDV_PRINTER_IP,scale:!!process.env.POSPDV_SCALE_PORT});
 if(path==='/api/hardware/weight'&&req.method==='POST'){await body(req);try{return json(res,200,{weight:await readSerial(process.env.POSPDV_SCALE_PORT,Number(process.env.POSPDV_SCALE_BAUD||9600))});}catch(e){return json(res,422,{error:e.message});}}
 if(path==='/api/hardware/print'&&req.method==='POST'){const p=await body(req),o=store.read().orders.find(o=>o.id===p?.id);if(!o)return json(res,404,{error:'Comanda não encontrada'});try{return json(res,200,await printRaw(process.env.POSPDV_PRINTER_IP,receipt(o),Number(process.env.POSPDV_PRINTER_PORT||9100)));}catch(e){return json(res,422,{error:e.message});}}
 if(req.method!=='GET'&&req.method!=='HEAD')return json(res,405,{error:'Método inválido'});
 const file=resolve(root,'.'+decodeURIComponent(path==='/'?'/index.html':path));if(!file.startsWith(resolve(root)+sep)||!mime[extname(file)])return json(res,404,{error:'Não encontrado'});let stat;try{stat=statSync(file);}catch{return json(res,404,{error:'Não encontrado'});}if(!stat.isFile())return json(res,404,{error:'Não encontrado'});
 res.writeHead(200,{'Content-Type':mime[extname(file)],'X-Content-Type-Options':'nosniff','Content-Length':stat.size,'Cache-Control':'no-cache'});if(req.method==='HEAD')return res.end();createReadStream(file).pipe(res);
 }catch(e){if(!res.headersSent)json(res,e instanceof RuleError?422:500,{error:e instanceof RuleError?e.message:'Falha interna'});else res.end();if(!(e instanceof RuleError))console.error(e);}
});
const realtime=createRealtime(server,{tokens,lan,initialRevision:store.read().events.length});
server.listen(Number(process.env.PORT||3210),lan?'0.0.0.0':'127.0.0.1',()=>console.log('POSPDV: http://127.0.0.1:'+server.address().port+(lan?' | LAN habilitada (rede privada confiável)':'')));function shutdown(){realtime.close();server.close(()=>{store.close();process.exit(0);});}process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
