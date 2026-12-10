import {createHash} from 'node:crypto';import {RuleError} from './domain.js';
const arrays=['products','tables','orders','tickets','events','ingredients','recipes','movements','drivers','zones','customers','shifts','cashMoves','accounts','devices','users'];
const digest=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
const assert=(v,m)=>{if(!v)throw new RuleError(m);};
const num=v=>Number.isSafeInteger(v)&&v>=0;
export function backup(s){return {format:'POSPDV_BACKUP',version:1,createdAt:new Date().toISOString(),checksum:digest(s),state:s};}
export function validateBackup(b){
 assert(b?.format==='POSPDV_BACKUP'&&b.version===1&&b.state&&b.checksum===digest(b.state),'Arquivo ou checksum inválido');const s=b.state;
 assert(s.version===3&&num(s.nextOrder)&&s.nextOrder>=1&&arrays.every(k=>Array.isArray(s[k]))&&s.settings&&typeof s.settings==='object'&&!Array.isArray(s.settings),'Estrutura de backup inválida');
 for(const k of arrays)assert(s[k].every(v=>v&&typeof v==='object'&&!Array.isArray(v)),'Registro inválido: '+k);
 const unique=(a,k)=>a.every(x=>typeof x[k]==='string'&&x[k].length)&&new Set(a.map(x=>x[k])).size===a.length;
 assert(unique(s.products,'code')&&unique(s.tables,'id')&&unique(s.orders,'id')&&unique(s.ingredients,'code')&&unique(s.devices,'id')&&unique(s.accounts,'id')&&unique(s.shifts,'id'),'Chaves inválidas ou duplicadas');
 assert(s.products.every(p=>num(p.price)&&typeof p.name==='string'&&Array.isArray(p.groups)&&Array.isArray(p.components)),'Produtos inválidos');
 assert(s.orders.every(o=>num(o.number)&&o.number<s.nextOrder&&['open','paid','cancelled','merged'].includes(o.status)&&Array.isArray(o.items)&&Array.isArray(o.payments)&&num(o.total)&&num(o.subtotal)&&num(o.discount)&&o.items.every(i=>num(i.total)&&Number.isFinite(i.qty)&&i.qty>0&&Array.isArray(i.options)&&Array.isArray(i.components))),'Comandas inválidas');
 assert(s.ingredients.every(i=>num(i.qty)&&num(i.cost)&&num(i.min))&&s.accounts.every(a=>num(a.amount)&&Array.isArray(a.settlements)&&a.settlements.every(x=>num(x.amount)))&&s.shifts.filter(x=>x.closedAt==null).length<=1,'Estoque ou financeiro inválido');
 assert(s.users.every(u=>['admin','cashier'].includes(u.role)&&typeof u.username==='string'&&/^[a-f0-9]{128}$/.test(u.passwordHash)&&/^[a-f0-9]{32}$/.test(u.salt))&&(!s.users.length||s.users.some(u=>u.role==='admin'&&u.active)),'Usuários inválidos');
 assert(s.devices.every(d=>['waiter','kitchen'].includes(d.role)&&typeof d.hash==='string'&&/^[a-f0-9]{64}$/.test(d.hash)),'Credenciais inválidas');
 return structuredClone(s);
}
