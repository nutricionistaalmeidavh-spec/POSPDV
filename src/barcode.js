// EAN-8 / EAN-13, ISO/IEC 15420 digit patterns; no external dependencies.
const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const R=L.map(v=>v.replace(/[01]/g,x=>x==='0'?'1':'0'));const G=R.map(v=>[...v].reverse().join(''));
const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
export function eanCheck(digits){return (10-[...digits].reverse().reduce((s,d,i)=>s+Number(d)*(i%2?1:3),0)%10)%10;}
export function encodeEAN(code){if(typeof code!=='string'||!/^\d+$/.test(code)||![8,13].includes(code.length)||eanCheck(code.slice(0,-1))!==Number(code.at(-1)))return null;
 const d=[...code].map(Number);const left=code.length===8?d.slice(0,4).map(x=>L[x]).join(''):d.slice(1,7).map((x,i)=>parity[d[0]][i]==='L'?L[x]:G[x]).join('');
 const right=d.slice(code.length===8?4:7).map(x=>R[x]).join('');return '101'+left+'01010'+right+'101';}
