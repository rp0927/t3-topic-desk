import {readFileSync,writeFileSync,realpathSync,lstatSync,existsSync,renameSync,mkdirSync,readdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

const source=fileURLToPath(new URL("../dashboard/",import.meta.url));
const read=name=>readFileSync(name,"utf8");
const sha=s=>createHash("sha256").update(s).digest("hex");
const originalHash="6425c2fe9c6d78dfab4178b854939a7880acfef119f6947386f262cb0ed5781d";
const exactly=(s,pattern,replacement)=>{
  if (s.split(pattern).length!==2) throw Error("Unsupported T3 entry point: "+pattern.slice(0,40));
  return s.replace(pattern,()=>replacement);
};

export function patchHeader(stock) {
  if(sha(stock)!==originalHash) throw Error("This plugin targets T3 Code 0.1.18. The sidebar header differs.");
  let next=exactly(stock,'import { useGT } from "gt-react";',
    'import { useGT } from "gt-react";\nimport { isElectron } from "~/env";\nimport { DashboardLauncher } from "../t3-dashboard/Dashboard.tsx";');
  next=exactly(next,'    <div className="isolate flex items-center gap-1">','    <>\n    <div className="isolate flex items-center gap-1">');
  return exactly(next,'        </SidebarHeaderIconButton>\n      </div>\n    </div>',
    '        </SidebarHeaderIconButton>\n      </div>\n    </div>\n    {isElectron ? <DashboardLauncher/> : null}\n    </>');
}

export function embeddedPage(folder=source) {
  const file=name=>read(join(folder,name)).replace(/\r\n/g,"\n");
  const html=file("index.html");
  const markup=html.split("<body>")[1]?.split("</body>")[0];
  const css=file("dashboard.css");
  const code=file("dashboard.js")+"\n"+file("transport.js");
  if(!markup || /<(?:script|style|iframe|object|embed|base|link|img|video|audio|meta)\b|\son\w+\s*=|\ssrc\s*=|\shref\s*=\s*["'](?!#)/i.test(markup)
    || /<\/style\b|@import|url\s*\(/i.test(css)
    || /\b(?:fetch|XMLHttpRequest|sendBeacon|WebSocket|eval|innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/.test(code))
    throw Error("Only local, script-free markup and static presentation assets are supported.");
  return {markup,style:css};
}

export function prepareDashboard(staging) {
  const root=realpathSync(resolve(staging));
  const entry=join(root,"apps/web/src/components/sidebar/SidebarThreadHeader.tsx");
  if(realpathSync(entry)!==entry || JSON.parse(read(join(root,"package.json"))).name!=="@t3tools/monorepo")
    throw Error("Use an isolated release checkout.");
  const dest=join(root,"apps/web/src/components/t3-dashboard");
  const base=join(root,".t3desk-stock-header.txt");
  const state=join(root,".t3desk-install.json");
  const regular=f=>{if(lstatSync(f).isSymbolicLink()||!lstatSync(f).isFile())throw Error("Unsafe stage file");return read(f);};
  const current=regular(entry);
  const stock=existsSync(base)?regular(base):current;
  const patched=patchHeader(stock);
  // The v3 header omitted the TSX extension. On case-insensitive volumes,
  // the dashboard controller would then shadow the React component.
  const priorHeader="2097122f02b1d0c7ae6890054b1e82849ba8ee93a9818041be34da23b9f692a6";
  if(current!==stock && current!==patched && sha(current)!==priorHeader)
    throw Error("The staged header contains other edits.");
  const target={};
  for(const file of ["Dashboard.tsx","command.ts","data.ts","host.css","useDispatch.ts","delivery.ts","dispatch-utils.ts",
      "NativeTranscript.tsx","native-transcript.css","NativeComposer.tsx","native-composer.css",
      "dashboard.js","transport.js","transport.d.ts","families.ts","completion.ts"]) {
    target[file]=regular(join(source,file));
  }
  target["embedded.ts"]="export const dashboardTemplate="+JSON.stringify(embeddedPage())+
      ";\nexport const managerInstructions:string="+JSON.stringify(regular(join(source,"manager.md")).trim())+";\n";
  const hashes=Object.fromEntries(Object.entries(target).map(([k,d])=>[k,sha(d)]));
  const old=existsSync(state)?JSON.parse(regular(state)):null;
  if(sha(current)===priorHeader && old?.header!==priorHeader) throw Error("Missing previous header receipt.");
  if(existsSync(dest)) {
    if(realpathSync(dest)!==dest || !old)throw Error("Unowned dashboard folder");
    for(const name of readdirSync(dest)) {
      if(!Object.hasOwn(target,name) || ![old.files?.[name],old.next?.[name]].includes(sha(regular(join(dest,name)))))
        throw Error("Unmanaged change to "+name);
    }
  }
  const put=(f,d)=>{
    const tmp=f+".part-"+process.pid;
    writeFileSync(tmp,d,{flag:"wx",mode:0o600});renameSync(tmp,f);
    if(regular(f)!==d) throw Error("Could not verify "+f);
  };
  if(!existsSync(base)) put(base,stock);
  if(old?.next && JSON.stringify(old.next)!==JSON.stringify(hashes)) throw Error("Finish the interrupted dashboard preparation with its original inputs.");
  put(state,JSON.stringify({files:old?.files??{},next:hashes}));
  if(!existsSync(dest)) mkdirSync(dest,{mode:0o700});
  for(const [name,contents] of Object.entries(target)) put(join(dest,name),contents);
  if(current!==patched)put(entry,patched);
  const result={base:originalHash,header:sha(patched),files:hashes};
  put(state,JSON.stringify(result,null,2)+"\n");
  return result;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv.length!==3)throw Error("Usage: node scripts/prepare-dashboard.mjs T3_RELEASE_SOURCE");
  const result=prepareDashboard(process.argv[2]);
  console.log(JSON.stringify({header:result.header,files:Object.keys(result.files).length}));
}
