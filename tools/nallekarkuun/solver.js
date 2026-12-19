// board 4 wide x 5 tall. piece: {t:'B'|'V'|'H'|'S', x, y}
const W=4,H=5;
const SZ={B:[2,2],V:[1,2],H:[2,1],S:[1,1]};
function key(ps){ // canonical: grid of types
  const g=Array(W*H).fill('.');
  for(const p of ps){const [w,h]=SZ[p.t];for(let i=0;i<w;i++)for(let j=0;j<h;j++)g[(p.y+j)*W+p.x+i]=p.t;}
  return g.join('');
}
function occ(ps){const g=Array(W*H).fill(-1);ps.forEach((p,k)=>{const [w,h]=SZ[p.t];for(let i=0;i<w;i++)for(let j=0;j<h;j++)g[(p.y+j)*W+p.x+i]=k;});return g;}
function moves(ps){ // single piece, any distance in one direction = one move
  const g=occ(ps);const out=[];
  ps.forEach((p,k)=>{const [w,h]=SZ[p.t];
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      for(let d=1;;d++){const nx=p.x+dx*d,ny=p.y+dy*d;
        if(nx<0||ny<0||nx+w>W||ny+h>H)break;
        let ok=true;for(let i=0;i<w&&ok;i++)for(let j=0;j<h;j++){const c=g[(ny+j)*W+nx+i];if(c!==-1&&c!==k){ok=false;break;}}
        if(!ok)break;
        const n=ps.map(q=>({...q}));n[k].x=nx;n[k].y=ny;out.push(n);
      }}
  });return out;}
function solved(ps){return ps.some(p=>p.t==='B'&&p.x===1&&p.y===3);}
function solve(ps){const seen=new Map();seen.set(key(ps),null);let fr=[ps],d=0;
  if(solved(ps))return 0;
  while(fr.length){d++;const nf=[];for(const s of fr)for(const n of moves(s)){const k=key(n);if(seen.has(k))continue;seen.set(k,1);if(solved(n))return d;nf.push(n);}fr=nf;}
  return -1;}
module.exports={solve,moves,key,SZ,occ};
if(require.main===module){
 const classic=[{t:'V',x:0,y:0},{t:'B',x:1,y:0},{t:'V',x:3,y:0},{t:'S',x:0,y:2},{t:'H',x:1,y:2},{t:'S',x:3,y:2},{t:'V',x:0,y:3},{t:'S',x:1,y:3},{t:'S',x:2,y:3},{t:'V',x:3,y:3}];
 console.log('classic',solve(classic));
}
