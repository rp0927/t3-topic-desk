// Standalone release branding. Keep the desktop bridge and protocol names intact.
// Transform the pinned source at build time so Vite computes the correct asset hashes.
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmdirSync,unlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";

const inputs={
  "vite.config.ts":"91bd763f26910e5203a27b705248e6de08522448f4b267cb0ee4fff1c6a5212c",
  "index.html":"78d5165e6bbbe496bd3a1b5d28c1e824e719168151a5ad68a8d34528296aa9d6",
  "src/branding.ts":"f252ced18e0d703be843ec1d5ef900e974df3801ed2459389614d7668a36d419",
  "src/components/t3WordmarkPath.ts":"7f62197a3caf509d31af632264612503807797c09d47cb6fab4a924268361a92",
  "src/components/sidebar/SidebarChrome.tsx":"bfa0353682e59cbf672c73cb38368240141a7bc23bb5e02cba174bbb65bf66f8",
  "src/components/ui/standalone-page.tsx":"f492d44af5f39f69a737c756c4072e705262a699db38f398568329071c73d35e",
};
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const read=f=>readFileSync(f,"utf8");
const mark="M26 39H53V70H26ZM26 77H53V92H26ZM60 39H99V54H60ZM60 61H99V92H60Z";
const icon='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#2459b8"/><path fill="#fff" d="M12 12h17v24H12ZM12 41h17v11H12ZM34 12h18v11H34ZM34 28h18v24H34Z"/></svg>';
const manifest={id:"/",name:"Topic Desk · Unofficial",short_name:"Topic Desk",start_url:"/",scope:"/",display:"standalone",
  theme_color:"#2459b8",background_color:"#191c22",icons:[{src:"/topic-desk.svg",sizes:"any",type:"image/svg+xml"}]};
const once=(s,from,to)=>{
  if(s.split(from).length!==2) throw Error("Unexpected upstream branding. Review the new template.");
  return s.replace(from,()=>to);
};
export function publicSettings(web) {
  const stock={};
  for(const [file,expected] of Object.entries(inputs)) {
    const src=join(web,file);
    if(realpathSync(src)!==src || digest(stock[file]=read(src))!==expected) throw Error("Unverified public build input "+file);
  }
  const branded={};
  for(const name of Object.keys(inputs)){
    let source=stock[name];
    if(name==="src/branding.ts") {
      source=once(source,'injectedDesktopAppBranding?.baseName ?? "T3 Code"','"Topic Desk"');
      source=once(source,'injectedDesktopAppBranding?.displayName ??\n  formatAppDisplayName({ baseName: APP_BASE_NAME, stageLabel: APP_STAGE_LABEL })','"Topic Desk · Unofficial"');
    } else if(name.endsWith("WordmarkPath.ts")) {
      source=source.slice(0,source.indexOf("export const T3_WORDMARK_PATH"))+"export const T3_WORDMARK_PATH="+JSON.stringify(mark)+";";
    } else if(name.endsWith("SidebarChrome.tsx")) {
      source=once(source,'{"Code"}','{"Topic Desk"}');
      source=once(source,'aria-label="T3"','aria-label="Topic Desk · Unofficial"');
      source=source.replaceAll("T3 Code home","Topic Desk home");
    } else if(name.endsWith("standalone-page.tsx")) {
      source=once(source,">Code</span>",">Topic Desk</span>").replaceAll("T3 Code","Topic Desk · Unofficial");
    } else continue;
    branded["/"+name]=source;
  }
  const dir=mkdtempSync(join(web,".topic-desk-"));
  const files=[];
  const pub=join(dir,"public");
  const dispose=()=>{
    for(const file of files.reverse()) unlinkSync(file);
    rmdirSync(pub);rmdirSync(dir);
  };
  const put=(file,body)=>{writeFileSync(file,body,{flag:"wx",mode:0o600});files.push(file);};
  mkdirSync(pub,{mode:0o700});
  try {
    put(join(pub,"topic-desk.svg"),icon);
    put(join(pub,"manifest.webmanifest"),JSON.stringify(manifest));
    const file=join(dir,"topic-desk.config.mjs");
    const config=[
      'import upstream from "../vite.config.ts";',
      'const branded='+JSON.stringify(branded)+';',
      'export default async env=>{const base=await upstream(env);return {...base,publicDir:'+JSON.stringify(pub)+',plugins:[',
      '{ name:"topic-desk:branding",enforce:"pre",load(id){',
      'const path=id.replaceAll("\\\\","/");for(const [key,source] of Object.entries(branded))if(path.endsWith("/apps/web"+key))return source;',
      '}},...base.plugins,{name:"topic-desk:page",enforce:"post",transformIndexHtml(html){',
      'return html.replace(/<title>[^<]*<\\/title>/,"<title>Topic Desk · Unofficial</title>")',
      '.replaceAll("T3 Code","Topic Desk").replaceAll("/favicon.ico","/topic-desk.svg").replaceAll("/apple-touch-icon.png","/topic-desk.svg")',
      '.replace("window.desktopBridge?.getAppBranding?.()?.displayName",JSON.stringify("Topic Desk · Unofficial"));',
      '}}]}}',
    ].join("\n");
    put(file,config);
    return {file,dispose};
  } catch(error) {dispose();throw error;}
}
export function checkPublicAssets(dist) {
  const html=read(join(dist,"index.html"));
  if(!html.includes("Topic Desk · Unofficial") || !html.includes("/topic-desk.svg") ||
      /T3 Code|apple-touch-icon\.png|favicon\.ico/.test(html)) throw Error("Unexpected public title or splash.");
  if(read(join(dist,"topic-desk.svg"))!==icon || JSON.parse(read(join(dist,"manifest.webmanifest"))).name!==manifest.name)
    throw Error("Missing public logo or name.");
  if(readdirSync(dist).some(f=>/^(?:favicon|apple-touch|icon-\d|\.well-known)/.test(f))) throw Error("Upstream public assets found.");
  let glyph=false,heading=false,windowTitle=false;
  for(const file of readdirSync(join(dist,"assets"))) {
    if(!file.endsWith(".js"))continue;
    const source=read(join(dist,"assets",file));
    if(source.includes("M33.4509 93V47.56H15.5309")) throw Error("Upstream mark found.");
    glyph ||=source.includes(mark);
    heading ||=source.includes("Topic Desk home");
    windowTitle ||=source.includes("Topic Desk · Unofficial");
  }
  if(!glyph||!heading||!windowTitle)throw Error("Incomplete Topic Desk branding.");
  return true;
}
