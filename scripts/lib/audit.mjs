import {access,readdir,readFile,stat} from "node:fs/promises";import path from "node:path";import {fileURLToPath} from "node:url";
export const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
export const exists=p=>access(path.join(root,p)).then(()=>true,()=>false);
export const read=p=>readFile(path.join(root,p),"utf8");
export async function walk(dir,filter=()=>true){const out=[];async function visit(d){for(const e of await readdir(d,{withFileTypes:true}).catch(()=>[])){if([".git","node_modules","dist","target",".next","coverage"].includes(e.name))continue;const p=path.join(d,e.name);if(e.isDirectory())await visit(p);else if(e.isFile()&&filter(p))out.push(path.relative(root,p).split(path.sep).join("/"));}}await visit(path.join(root,dir));return out.sort();}
export function report(name,checks){const errors=checks.filter(x=>x.level==="error").length,warnings=checks.filter(x=>x.level==="warning").length,p={audit:name,ok:!errors,summary:{checks:checks.length,errors,warnings},checks};if(process.argv.includes("--json"))console.log(JSON.stringify(p,null,2));else{console.log(name+": "+(p.ok?"PASS":"FAIL"));for(const x of checks)console.log("["+x.level.toUpperCase()+"] "+x.message);console.log(errors+" errors, "+warnings+" warnings");}return errors?1:0;}
export const add=(c,level,message)=>c.push({level,message});
export const parseEnv=s=>s.split(/\r?\n/).flatMap(x=>{const m=x.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);return m?[m[1]]:[];});
