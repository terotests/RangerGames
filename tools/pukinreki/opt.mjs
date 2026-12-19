import { solve } from "./solver.mts";
import fs from "fs";
const L=JSON.parse(fs.readFileSync("pick.json"));
const opt=L.map(l=>{const pos=l.map(q=>q[3]?q[1]:q[0]); const t=Date.now(); const p=solve(l,pos); console.log(p.length, Date.now()-t,"ms"); return p.length;});
fs.writeFileSync("game/lib/opt.ts","// Fewest moves per level (lib/solver.ts), used for stars.\nexport const OPT: number[] = "+JSON.stringify(opt)+";\n");
