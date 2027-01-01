import {readFileSync,realpathSync,readdirSync,lstatSync} from "node:fs";
import {join,relative,resolve} from "node:path";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";

const sha=data=>createHash("sha256").update(data).digest("hex");
function walk(folder,dir=folder) {
  const result=[];
  for(const entry of readdirSync(dir,{withFileTypes:true})) {
    const file=join(dir,entry.name);
    if(entry.isDirectory()) result.push(...walk(folder,file));
    else if(entry.isFile()) result.push(relative(folder,file));
    else throw Error("Non-regular asset "+entry.name);
  }
  return result;
}
export function validateFrontend(path) {
  if(lstatSync(path).isSymbolicLink()) throw Error("Select the original directory, not a symlink.");
  const root=realpathSync(resolve(path));
  const read=f=>readFileSync(join(root,f));
  const list=walk(root).sort(), names=new Set(list);
  const index=read("index.html").toString();
  const manifest=JSON.parse(read(".vite/manifest.json").toString());
  const entries=Object.keys(manifest);
  const entry=manifest["index.html"];
  if(!entry?.isEntry || !index.includes('/'+entry.file)) throw Error("Missing client entry");
  const missing=new Set();
  for(const item of Object.values(manifest)) {
    for(const f of [item.file,...(item.css??[]),...(item.assets??[])]) if(!names.has(f)) missing.add(f);
    for(const dep of [...(item.imports??[]),...(item.dynamicImports??[])]) if(!manifest[dep]) missing.add(dep);
  }
  if(missing.size) throw Error("Missing Vite assets "+[...missing].slice(0,8).join(", "));
  if(!names.has("third-party-licenses.json")) throw Error("License inventory missing");
  const found=new Set();
  const anchors=["t3code:topic-sidebar:view:v1","td-native-transcript","td-native-compose","td-transcript-slot","td-compose-slot","t3desk-dialog","t3desk-launch",
    "t3-dashboard:","gpt-6.3-astra","t3code:desk:unresolved:v1","t3desk-confirm-title","dashboard:latest-visible-messages","dashboard:dispatch-state"];
  const aggregate=createHash("sha256");
  let size=0;
  for(const f of list) {
    if(/\.map$|(?:^|\/)(?:\.env|fixture|test)\b/i.test(f)) throw Error("Unexpected dev artifact "+f);
    const bytes=read(f);size+=bytes.length;
    aggregate.update(f+"\0"+sha(bytes)+"\n");
    if(!f.endsWith(".js")) continue;
    const code=bytes.toString();
    if(/workspaceQA|testTopicData|SHOULD_NOT_BE_IN_UI|dashboard-fixture\.tsx|topic-fixture\.tsx/.test(code)) throw Error("Test fixtures bundled: "+f);
    for(const marker of anchors) if(code.includes(marker)) found.add(marker);
    if(code.includes("t3code:topic-sidebar:view:v1") && !/APP_VERSION:[\x60'"]0\.1\.18[\x60'"]/.test(code))
      throw Error("Unexpected application version");
  }
  if(found.size!==anchors.length) throw Error("Missing plugin surface "+anchors.filter(a=>!found.has(a)).join(", "));
  return {version:"0.1.18",fileCount:list.length,bytes:size,entry:entry.file,manifestEntries:entries.length,
    verifiedAnchors:found.size,indexSha256:sha(read("index.html")),treeSha256:aggregate.digest("hex")};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv.length!==3) throw Error("Usage: node scripts/verify-desktop.mjs FRONTEND_DIR");
  console.log(JSON.stringify(validateFrontend(process.argv[2]),null,2));
}
