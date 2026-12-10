import {state,command,money,escape} from './api.js';
export const $=id=>document.getElementById(id);
export {money,escape};
export function feedback(message,error=false){const dialog=document.querySelector('dialog[open]');let el=dialog?.querySelector('.dialog-feedback');if(dialog&&!el){el=document.createElement('p');el.className='dialog-feedback';el.setAttribute('role','alert');dialog.prepend(el);}el=el||$('feedback');el.hidden=false;el.textContent=message;el.classList.toggle('error',error);}
export async function load(){try{const s=await state();$('connection').textContent='Servidor local conectado';return s;}catch(e){$('connection').textContent='Sem conexão';throw e;}}
export async function act(name,data){return command(name,data);}
export function metric(label,value,hot=false){return '<div class="metric'+(hot?' hot':'')+'"><span>'+escape(label)+'</span><strong>'+escape(value)+'</strong></div>';}
export function openCash(id){sessionStorage.setItem('pospdv-order',id);location.href='index.html';}
export function button(label,handler,style=''){const b=document.createElement('button');b.type='button';b.className='btn '+style;b.textContent=label;b.onclick=handler;return b;}
export function locked(fn){let busy=false;return async(...args)=>{if(args[0]?.type==='submit')args[0].preventDefault();if(busy)return;busy=true;try{await fn(...args);}catch(e){feedback(e.message,true);}finally{busy=false;}};}
