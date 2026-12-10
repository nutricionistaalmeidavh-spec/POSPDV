import {createServer} from 'node:http';
import {mkdirSync,createReadStream,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStore} from './store.js';
import {board,RuleError} from './domain.js';
const root=fileURLToPath(new URL('../src/',import.meta.url)), dir=fileURLToPath(new URL('../data/',import.meta.url));mkdirSync(dir,{recursive:true});const store=createStore(resolve(dir,'pos.sqlite'));
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost'); const path=url.pathname;
 if(path==='/api/state'&&req.method==='GET'){const s=store.read();return json(res,200,{...s,board:board(s)});}
 if(path==='/api/command'&&req.method==='POST'){
 if(req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return json(res,403,{error:'Origem inválida'});
 if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'JSON obrigatório'});
 let body='';for await(const chunk of req){body+=chunk;if(body.length>65536)return json(res,413,{error:'Requisição grande demais'});}
 let p;try{p=JSON.parse(body);}catch{return json(res,400,{error:'JSON inválido'});}
 if(!p||typeof p.action!=='string'||!p.data||typeof p.data!=='object'||Array.isArray(p.data))return json(res,400,{error:'Comando inválido'});
 return json(res,200,{result:store.command(p.action,p.data)});
 }
 if(req.method!=='GET'&&req.method!=='HEAD')return json(res,405,{error:'Método inválido'});
 const file=resolve(root,'.'+decodeURIComponent(path==='/'?'/index.html':path));if(!file.startsWith(resolve(root)+sep)||!mime[extname(file)])return json(res,404,{error:'Não encontrado'});
 let stat;try{stat=statSync(file);}catch{return json(res,404,{error:'Não encontrado'});}if(!stat.isFile())return json(res,404,{error:'Não encontrado'});
 res.writeHead(200,{'Content-Type':mime[extname(file)],'X-Content-Type-Options':'nosniff','Content-Length':stat.size});if(req.method==='HEAD')return res.end();createReadStream(file).pipe(res);
 }catch(e){if(!res.headersSent)json(res,e instanceof RuleError?422:500,{error:e instanceof RuleError?e.message:'Falha interna'});else res.end();if(!(e instanceof RuleError))console.error(e);}
});
server.listen(Number(process.env.PORT||3210),'127.0.0.1',()=>console.log('POSPDV: http://127.0.0.1:'+server.address().port));process.on('SIGINT',()=>server.close(()=>{store.close();process.exit(0);}));
