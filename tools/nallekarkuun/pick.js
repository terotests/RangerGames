const pool=require('./pool.json');const {solve}=require('./solver.js');
const want=[1,4,6,8,10,12, 14,16,18,21,24,27, 30,34,38,42,46,51, 55,62,72,'C',93,109];
const classic=[{t:'V',x:0,y:0},{t:'B',x:1,y:0},{t:'V',x:3,y:0},{t:'S',x:0,y:2},{t:'H',x:1,y:2},{t:'S',x:3,y:2},{t:'V',x:0,y:3},{t:'S',x:1,y:3},{t:'S',x:2,y:3},{t:'V',x:3,y:3}];
const out=[];
for(const w of want){let ps,d;if(w==='C'){ps=classic;d=79;}else{let k=w;while(!pool[k])k++;ps=pool[k].ps;d=pool[k].d;}
 out.push({min:d,p:ps.map(p=>p.t+p.x+p.y).join(' ')});
 const g=Array(20).fill('.');const SZ={B:[2,2],V:[1,2],H:[2,1],S:[1,1]};ps.forEach(p=>{const[w2,h]=SZ[p.t];for(let i=0;i<w2;i++)for(let j=0;j<h;j++)g[(p.y+j)*4+p.x+i]=p.t});
 console.log(d, [0,1,2,3,4].map(r=>g.slice(r*4,r*4+4).join('')).join('|'));}
require('fs').writeFileSync('levels.json',JSON.stringify(out));
