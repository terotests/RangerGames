// Random 6x6 Rush-Hour style puzzle generator + BFS solver (move = slide any distance).
const N=6, ROW=2;
function rnd(n){return Math.floor(Math.random()*n);}
function solve(p){ // p: [{r,c,len,h}] ; p[0]=sleigh
  const key=s=>s.join(',');
  const start=p.map(q=>q.h?q.c:q.r);
  const seen=new Map([[key(start),null]]); let fr=[start]; let d=0;
  while(fr.length){
    const nf=[];
    for(const s of fr){
      if(s[0]===N-2) return {moves:d, states:seen.size};
      const g=new Int8Array(36);
      p.forEach((q,i)=>{for(let k=0;k<q.len;k++){const r=q.h?q.r:s[i]+k,c=q.h?s[i]+k:q.c;g[r*6+c]=1;}});
      p.forEach((q,i)=>{
        for(const dir of [-1,1]){
          let v=s[i];
          while(true){
            v+=dir; if(v<0||v+q.len>N) break;
            const cell= dir<0? v : v+q.len-1;
            const r=q.h?q.r:cell,c=q.h?cell:q.c; if(g[r*6+c]) break;
            const t=s.slice(); t[i]=v; const k=key(t);
            if(!seen.has(k)){seen.set(k,1); nf.push(t);}
          }
        }
      });
    }
    fr=nf; d++;
  }
  return null;
}
function gen(np){
  const g=new Int8Array(36); const p=[];
  const sc=rnd(3); p.push({r:ROW,c:sc,len:2,h:1}); g[ROW*6+sc]=g[ROW*6+sc+1]=1;
  let tries=0;
  while(p.length<np && tries<300){ tries++;
    const h=rnd(2), len=Math.random()<0.7?2:3;
    const r=h?rnd(6):rnd(7-len), c=h?rnd(7-len):rnd(6);
    if(h && r===ROW) continue;
    let ok=true; for(let k=0;k<len;k++){const rr=h?r:r+k,cc=h?c+k:c; if(g[rr*6+cc]) ok=false;}
    if(!ok) continue;
    for(let k=0;k<len;k++){const rr=h?r:r+k,cc=h?c+k:c; g[rr*6+cc]=1;}
    p.push({r,c,len,h});
  }
  return p;
}
// does the puzzle have pieces irrelevant? remove piece check: keep only if every piece matters (minimal)
function minimal(p,m){
  for(let i=1;i<p.length;i++){const q=p.slice(0,i).concat(p.slice(i+1)); const s=solve(q); if(s && s.moves===m) return false;}
  return true;
}
const best={};
const T=Date.now();
const LIMIT=+process.argv[2]||60000;
while(Date.now()-T<LIMIT){
  const np=4+rnd(10);
  const p=gen(np); const s=solve(p); if(!s) continue;
  const m=s.moves; if(m<2) continue;
  if(!best[m] || (best[m].length < 6)){
    if(m<=12 && !minimal(p,m)) continue;
    (best[m]=best[m]||[]).push(p);
  }
}
const out={}; for(const m in best) out[m]=best[m];
require('fs').writeFileSync('levels.json',JSON.stringify(out));
console.log(Object.keys(best).map(m=>m+':'+best[m].length).join(' '));
