// Miniristikon ristikkogeneraattori: node tools/miniristikko/gen.js <siemen>
// Lukee puzzles.json:n (nykyiset ristikot), täyttää jokaisen tason 12 ristikkoon ja kirjoittaa puzzles2.json:n;
// games/miniristikko/lib/puzzles.ts tehdään siitä. Hylkää ristikon, jossa kirjaimista syntyy tahaton sana.
// Miniristikko generator: picture clue cell right before each word (left of across, above down).
const W = {
  KUU:"🌙",SUU:"👄",PUU:"🌳",LUU:"🦴",HAI:"🦈",OVI:"🚪",TEE:"🍵",
  AUTO:"🚗",KALA:"🐟",TALO:"🏠",PUPU:"🐰",JUNA:"🚆",KANA:"🐔",LUMI:"❄️",MUNA:"🥚",SUSI:"🐺",VENE:"⛵",RAPU:"🦀",NENÄ:"👃",KÄSI:"✋",TULI:"🔥",KYNÄ:"✏️",
  KISSA:"🐱",KOIRA:"🐶",HIIRI:"🐭",OMENA:"🍎",PALLO:"⚽",LAIVA:"🚢",KUKKA:"🌸",LEHMÄ:"🐄",SIILI:"🦔",TÄHTI:"⭐",KAKKU:"🎂",MAITO:"🥛",KARHU:"🐻",KETTU:"🦊",APINA:"🐒",NORSU:"🐘",ANKKA:"🦆",PÖLLÖ:"🦉",KUKKO:"🐓",LEIPÄ:"🍞",KEKSI:"🍪",KENKÄ:"👟",HATTU:"🎩",SUKKA:"🧦",PAITA:"👕",KELLO:"⏰",KIRJA:"📖",RUMPU:"🥁",PYÖRÄ:"🚲",BUSSI:"🚌",LINNA:"🏰",KORVA:"👂",JALKA:"🦶",SYDÄN:"❤️",PILVI:"☁️",SIENI:"🍄",RUUSU:"🌹",ETANA:"🐌",PANDA:"🐼",KOALA:"🐨",VALAS:"🐋",KUPPI:"☕",AVAIN:"🔑",LAHJA:"🎁",POSSU:"🐷",
  NENÄ:"👃",KYNÄ:"✏️",VESI:"💧",AMME:"🛁",HAME:"👗",KUKKA:"🌸",SIILI:"🦔",TÄHTI:"⭐",KARHU:"🐻",KETTU:"🦊",KEKSI:"🍪",LINNA:"🏰",ETANA:"🐌",KOALA:"🐨",VALAS:"🐋",AVAIN:"🔑",ORAVA:"🐿️",SAARI:"🏝️",RADIO:"📻",VIULU:"🎻",TORVI:"🎺",KUUSI:"🌲",LEHTI:"🍃",KOTKA:"🦅",TAKKI:"🧥",VAUVA:"👶",KELLO:"⏰",
};
let seed = +process.argv[2] || 7;
function rnd(){ seed = (seed*1103515245+12345) & 0x7fffffff; return seed/0x7fffffff; }
function shuffle(a){ for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }
const key=(r,c)=>r+","+c;
function cellsOf(p){ const out=[]; for(let i=0;i<p.w.length;i++) out.push([p.r+(p.d?i:0), p.c+(p.d?0:i), p.w[i]]); return out; }
function clueOf(p){ return p.d?[p.r-1,p.c]:[p.r,p.c-1]; }
function build(ps){
  const L=new Map(), C=new Map();
  for(const p of ps){
    for(const [r,c,ch] of cellsOf(p)){ const k=key(r,c); if(L.has(k)&&L.get(k)!==ch) return null; if(C.has(k)) return null; L.set(k,ch); }
  }
  for(const p of ps){ const [r,c]=clueOf(p); const k=key(r,c); if(L.has(k)||C.has(k)) return null; C.set(k,p); }
  return {L,C};
}
function bbox(ps){ let r0=1e9,c0=1e9,r1=-1e9,c1=-1e9; for(const p of ps){ for(const [r,c] of cellsOf(p).concat([clueOf(p)])){ r0=Math.min(r0,r);c0=Math.min(c0,c);r1=Math.max(r1,r);c1=Math.max(c1,c);} } return {r0,c0,h:r1-r0+1,w:c1-c0+1}; }
function valid(ps, maxW, maxH){
  const g=build(ps); if(!g) return false;
  const b=bbox(ps); if(b.w>maxW||b.h>maxH) return false;
  // every maximal run of ≥2 letters must be exactly a placed word
  const words=new Set(ps.map(p=>p.d+":"+p.r+","+p.c+":"+p.w.length));
  for(const k of g.L.keys()){
    const [r,c]=k.split(",").map(Number);
    for(const d of [0,1]){
      const pr=d?key(r-1,c):key(r,c-1); if(g.L.has(pr)) continue;
      let n=0; while(g.L.has(d?key(r+n,c):key(r,c+n))) n++;
      if(n>=2 && !words.has(d+":"+r+","+c+":"+n)) return false;
      if(n===1){ // single letter in this direction: must belong to a word in the other direction (always true) ok
      }
    }
  }
  // each word must cross another word (connected), when >1
  if(ps.length>1){ for(const p of ps){ let x=false; for(const q of ps){ if(q===p||q.d===p.d) continue; for(const [r,c] of cellsOf(p)) for(const [r2,c2] of cellsOf(q)) if(r===r2&&c===c2) x=true; } if(!x) return false; } }
  return true;
}
function gen(n, lens, maxW, maxH, tries){
  const pool=Object.keys(W).filter(w=>lens.includes(w.length));
  for(let t=0;t<tries;t++){
    const words=shuffle(pool.slice());
    const ps=[{w:words[0],r:0,c:0,d:rnd()<0.5?0:1}];
    let wi=1;
    while(ps.length<n && wi<words.length){
      const w=words[wi++]; const opts=[];
      for(const p of ps){ for(const [r,c,ch] of cellsOf(p)){ for(let i=0;i<w.length;i++){ if(w[i]!==ch) continue; const d=1-p.d; const q={w,d,r:r-(d?i:0),c:c-(d?0:i)}; const cand=ps.concat([q]); if(valid(cand,maxW,maxH)) opts.push(q); } } }
      if(opts.length) ps.push(opts[Math.floor(rnd()*opts.length)]);
    }
    if(ps.length===n){
      const b=bbox(ps); return ps.map(p=>({w:p.w,pic:W[p.w],d:p.d,r:p.r-b.r0,c:p.c-b.c0})).concat([]).map(x=>x) .concat([]) && {w:b.w,h:b.h,words:ps.map(p=>({w:p.w,pic:W[p.w],d:p.d,r:p.r-b.r0,c:p.c-b.c0}))};
    }
  }
  return null;
}
function show(z){ const g=Array.from({length:z.h},()=>Array(z.w).fill(" . ")); for(const p of z.words){ const [r,c]=clueOf(p); g[r][c]=p.d?" v ":" > "; for(const [rr,cc,ch] of cellsOf(p)) g[rr][cc]=" "+ch+" "; } return g.map(r=>r.join("")).join("\n"); }
const spec=[ [2,[3,4],5,5], [3,[3,4,5],6,6], [4,[3,4,5],6,6], [5,[3,4,5],6,7] ];
const old=JSON.parse(require("fs").readFileSync("puzzles.json","utf8"));
const out=[];
for(let li=0;li<spec.length;li++){
  const [n,lens,mw,mh]=spec[li];
  const lv=old[li].slice(); const used=new Set(lv.map(z=>z.words.map(x=>x.w).sort().join("+")));
  const cnt={}; for(const z of lv) for(const x of z.words) cnt[x.w]=(cnt[x.w]||0)+1;
  let guard=0;
  while(lv.length<12 && guard++<3000){
    const z=gen(n,lens,mw,mh,200); if(!z) continue;
    const sig=z.words.map(x=>x.w).sort().join("+"); if(used.has(sig)) continue;
    const lim = guard<1500 ? 0 : 1;
    if(z.words.some(x=>(cnt[x.w]||0)>lim)) continue;
    used.add(sig); lv.push(z); for(const x of z.words) cnt[x.w]=(cnt[x.w]||0)+1;
  }
  out.push(lv);
}
for(let i=0;i<out.length;i++){ console.error("LEVEL",i+1,out[i].length); for(const z of out[i].slice(6)) console.error(show(z)+"\n"); }
require("fs").writeFileSync("puzzles2.json", JSON.stringify(out));
