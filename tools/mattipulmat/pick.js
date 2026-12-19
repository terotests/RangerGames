const fs=require('fs');
function load(t){const out=[];const seen=new Set();for(const f of fs.readdirSync('.'))if(f.startsWith(t+'.')&&f.endsWith('.json'))for(const x of JSON.parse(fs.readFileSync(f)))if(!seen.has(x.fen)){seen.add(x.fen);out.push(x)}return out}
function board(fen){const rows=fen.split(' ')[0].split('/').map(r=>r.replace(/\d/g,d=>'.'.repeat(+d)));return rows}
function count(fen,re){return (fen.split(' ')[0].match(re)||[]).length}
const spec={queen:[4,8,x=>x.n<=3],rook:[4,8,x=>x.n<=6],support:[6,8,x=>x.n<=6],knight:[5,8,x=>x.n<=7],bishop:[5,8,x=>x.n<=7],pawn:[5,8,x=>x.n<=7],master:[7,8,x=>count(x.fen,/Q/g)<=1]};
const res={};
for(const t in spec){
  let a=load(t).filter(spec[t][2]);
  // weirdness: black pawns on rank 2 or white pawns on rank 7 outside pawn theme
  a=a.filter(x=>{const r=board(x.fen);return !r[6].includes('p')&&(t==='pawn'||!r[1].includes('P'))});
  a=a.filter(x=>!/=[NRB]/.test(x.san));a.sort((p,q)=>(p.n-q.n)||(p.checks-q.checks));if(t==='rook'){const b=a.filter(x=>x.n>=5&&/p/.test(x.fen.split(' ')[0]));a=[...a.slice(0,30).filter(x=>x.n<=3).slice(0,12),...b];}
  const pick=[];const usedK=new Set(),usedT=new Set();
  for(const pass of [0,1,2])for(const x of a){if(pick.length>=spec[t][1])break;if(t==='rook'&&pass===0&&x.n<=3&&pick.filter(y=>y.n<=3).length>=4)continue;if(pick.includes(x))continue;
    const k=x.fen.split(' ')[0];const tsq=x.sol.slice(2,4);const kk=JSON.stringify(board(x.fen).map(r=>r.indexOf('k')));
    if(pass<2&&usedT.has(tsq))continue;if(pass<1&&usedK.has(kk))continue;
    pick.push(x);usedK.add(kk);usedT.add(tsq);}
  // order by difficulty
  pick.sort((p,q)=>(p.checks+p.n)-(q.checks+q.n));
  res[t]=pick;
  console.log('=== '+t+' ('+a.length+')');
  for(const x of pick){console.log(x.fen.split(' ')[0],x.san,'checks',x.checks);}
}
fs.writeFileSync('picked.json',JSON.stringify(res,null,1));
