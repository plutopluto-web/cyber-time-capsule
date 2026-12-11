const fs = require('fs');
const vm = require('vm');
const assert = require('assert/strict');
const source = fs.readFileSync('js/config.js', 'utf8').replace(/export /g, '') + '\n' + fs.readFileSync('js/gestures.js', 'utf8').replace(/^import .*$/gm, '').replace(/export /g, '');
function run(body) {
 const context = vm.createContext({ URLSearchParams, location: { search: '?simhand=heart' }, clamp: (x,a,b)=>Math.max(a,Math.min(b,x)), console });
 vm.runInContext(source, context);
 return vm.runInContext(body, context);
}
const hearts=run(`(()=>{let n=0;onGesture('heart',()=>n++);for(let t=32;t<6400;t+=32)processHands(makeHeartHands(),t);const held=n;for(let t=6400;t<7200;t+=32)processHands([],t);for(let t=7200;t<8600;t+=32)processHands(makeHeartHands(),t);return [held,n];})()`);
assert.equal(hearts[0],1);assert.equal(hearts[1],2);
const lost=run(`(()=>{let n=0;onGesture('handlost',()=>n++);processHands(makeOpenHand(),32);for(let t=64;t<2000;t+=32)processHands([],t);return [n,STATE.pointer.active];})()`);
assert.equal(lost[0],1);assert.equal(lost[1],false);
const rotation=run(`(()=>{let n=0;onGesture('rotate',p=>{if(p.dx)n++;});for(let t=32;t<1000;t+=32)processHands(makeOpenHand().map(h=>h.map(p=>({...p,x:p.x+t/16000}))),t);return n;})()`);
assert.ok(rotation>20);
console.log('PASS: held heart once; release/repeat; hand-loss cleanup; slow palm rotation');
