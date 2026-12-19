const {solve,SZ}=require('./solver.js');
let seed=7;function rnd(){seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;}
function place(empties){const g=Array(20).fill(0);const ps=[];
 // big not in goal area at start
 const bx=Math.floor(rnd()*3),by=Math.floor(rnd()*3);ps.push({t:'B',x:bx,y:by});
 for(let i=0;i<2;i++)for(let j=0;j<2;j++)g[(by+j)*4+bx+i]=1;
 let free=20-4;let tries=0;
 while(free>empties&&tries<500){tries++;const r=rnd();const t=r<0.35?'V':r<0.55?'H':'S';const [w,h]=SZ[t];
  if(w*h>free-empties)continue;
  const x=Math.floor(rnd()*(5-w)),y=Math.floor(rnd()*(6-h));if(x+w>4||y+h>5)continue;
  let ok=true;for(let i=0;i<w;i++)for(let j=0;j<h;j++)if(g[(y+j)*4+x+i])ok=false;if(!ok)continue;
  for(let i=0;i<w;i++)for(let j=0;j<h;j++)g[(y+j)*4+x+i]=1;ps.push({t,x,y});free-=w*h;}
 return free===empties?ps:null;}
const best={};
for(let n=0;n<6000;n++){const e=rnd()<0.3?3:2;const ps=place(e);if(!ps)continue;const d=solve(ps);if(d<1)continue;
 if(!best[d]||rnd()<0.3)best[d]={d,e,ps};}
const ds=Object.keys(best).map(Number).sort((a,b)=>a-b);console.log(ds.join(' '));
require('fs').writeFileSync('pool.json',JSON.stringify(best));
