import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {accessSync,constants,lstatSync,readFileSync,readdirSync,realpathSync,statSync} from "node:fs";
import {basename,delimiter,join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {prepare,withTopics,managedRefs} from "./prepare-desktop.mjs";
import {prepareDashboard,patchHeader} from "./prepare-dashboard.mjs";
import {validateFrontend} from "./verify-desktop.mjs";
import {publicSettings,checkPublicAssets} from "./public-frontend.mjs";
import compatibility from "../release/compatibility.json" with {type:"json"};

if(compatibility.schemaVersion!==1 || !Array.isArray(compatibility.releases) || !compatibility.releases.length)
  throw Error("Unsupported compatibility manifest.");

const usage=`node scripts/desktop-release.mjs check <T3_SOURCE>
node scripts/desktop-release.mjs build <T3_SOURCE> [--group-plan <LOCAL_JSON>]
node scripts/desktop-release.mjs public <T3_SOURCE>\nnode scripts/desktop-release.mjs verify <DIST>
Supports T3 Code ${compatibility.releases.map(r=>r.version).join(", ")}.
Check compares the source entry points and package versions, plus Git HEAD when present.
Use a separate, trusted release checkout with dependencies installed. Build replaces apps/web/dist.
A group plan embeds local group references. Keep that build private.`;
const recovery="Check for a plugin update matching your T3 Code version. " +
  "To use the default UI, select View → Restore Bundled Frontend.";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const stat=file=>lstatSync(file,{throwIfNoEntry:false});
const components="apps/web/src/components";
const entries=[
  {key:"sidebar",file:"Sidebar.tsx",dir:"topic-sidebar",patch:withTopics,
    backup:".topic-sidebar-original.txt",stamp:".topic-sidebar-install.json",
    required:["TopicSidebar.tsx","TopicBrowser.tsx","topic-view.css","topic-view.d.ts",
      "topic-index.d.ts","topic-view.js","topics.js","topic-index.js","managed-topics.ts"]},
  {key:"header",file:"sidebar/SidebarThreadHeader.tsx",dir:"t3-dashboard",patch:patchHeader,
    backup:".t3desk-stock-header.txt",stamp:".t3desk-install.json",
    required:["Dashboard.tsx","command.ts","data.ts","host.css","useDispatch.ts","delivery.ts","embedded.ts"]},
];

function read(file) {
  if(!stat(file)?.isFile() || realpathSync(file)!==file) throw Error("Expected "+basename(file)+" to be a regular file.");
  return readFileSync(file);
}
function json(file) {
  const bytes=read(file);
  try { return JSON.parse(bytes); }
  catch { throw Error("Invalid JSON in "+basename(file)); }
}

// Check both integrations before either preparer gets write access. A saved
// digest alone cannot prove ownership of an edited entry or a partial install.
function inspect(root,spec) {
  const {key,file,dir,backup,stamp,patch,required}=spec;
  const current=read(join(root,components,file));
  const folder=join(root,components,dir);
  const original=join(root,backup), receipt=join(root,stamp);
  if(!stat(receipt)) {
    if(stat(original) || stat(folder)) throw Error("Unowned staging files for "+key);
    return {base:sha(current),state:"stock",stock:current};
  }
  const saved=json(receipt), stock=read(original), base=sha(stock);
  const former=key==="header" && sha(current)==="2097122f02b1d0c7ae6890054b1e82849ba8ee93a9818041be34da23b9f692a6";
  if(!saved || saved.next || saved.base!==base || saved[key]!==sha(current) ||
     (!current.equals(Buffer.from(patch(stock.toString()))) && !former) ||
     !stat(folder)?.isDirectory() || realpathSync(folder)!==folder ||
     !saved.files || !required.every(name=>Object.hasOwn(saved.files,name)))
    throw Error("Incomplete or changed "+key+" preparation. Use a clean source copy.");
  const names=readdirSync(folder);
  if(names.length!==Object.keys(saved.files).length ||
     names.some(name=>sha(read(join(folder,name)))!==saved.files[name]))
    throw Error("Staged "+key+" files changed. Use a clean source copy.");
  if(key==="sidebar" && (names.length!==required.length ||
     !Number.isSafeInteger(saved.managed) || saved.managed<0 || !saved.upstream))
    throw Error("Invalid sidebar ownership manifest");
  return {base,state:"prepared",upstream:saved.upstream};
}

export function checkSource(source) {
  const root=realpathSync(resolve(source));
  const pkg=json(join(root,"package.json"));
  const web=json(join(root,"apps/web/package.json"));
  const desktop=json(join(root,"apps/desktop/package.json"));
  if(pkg?.name!=="@t3tools/monorepo" || web?.name!=="@t3tools/web" || desktop?.name!=="@t3tools/desktop")
    throw Error("Expected an isolated T3 Code source checkout.");
  if(stat(join(root,".topic-sidebar-pending"))) throw Error("Interrupted preparation. Use a clean source copy.");
  const [sidebar,header]=entries.map(spec=>inspect(root,spec));
  // The release archive has no .git and its subpackages can lag the tag.
  // Never infer the app version from the directory name or package version alone.
  let matches=compatibility.releases.filter(r=>
    (pkg.version===undefined || pkg.version===r.version) &&
    web.version===r.packageVersion && desktop.version===r.packageVersion &&
    r.sidebarSha256===sidebar.base && r.headerSha256===header.base &&
    (sidebar.state==="stock" || sidebar.upstream===r.upstream));
  if(!matches.length) throw Error("Unsupported T3 Code version or entry point hashes.");
  const git=stat(join(root,".git"));
  if(git) {
    const head=spawnSync("git",["--git-dir=.git","rev-parse","--verify","HEAD"],{
      cwd:root,encoding:"utf8",env:{PATH:process.env.PATH,HOME:process.env.HOME,
        GIT_OPTIONAL_LOCKS:"0",GIT_NO_LAZY_FETCH:"1"}});
    matches=matches.filter(r=>head.status===0 && r.upstream===head.stdout.trim());
    if(!matches.length) throw Error("Unverified T3 Code Git revision.");
  }
  if(matches.length!==1) throw Error("Ambiguous release. Use a checkout of the exact Git revision.");
  // Updating release metadata is insufficient if an integration point moved.
  // Exercise both pure transforms before allowing either preparer to write.
  if(sidebar.stock) withTopics(sidebar.stock.toString());
  if(header.stock) patchHeader(header.stock.toString());
  const {version,upstream,packageVersion}=matches[0];
  return {version,upstream,packageVersion,source:git?"git":"archive",sidebar:sidebar.state,header:header.state};
}

function verify(dist,expected) {
  const result=validateFrontend(dist);
  if(!compatibility.releases.some(r=>r.version===result.version) || (expected && result.version!==expected))
    throw Error("Unsupported frontend version.");
  return result;
}

function run(command,args,cwd,env) {
  const child=spawnSync(command,args,{cwd,env,stdio:["ignore",2,2]});
  if(child.error || child.status!==0)
    throw Error(basename(args.at(-1))+" failed ("+(child.error?.code ?? child.signal ?? child.status)+")");
}

function build(root,planFile,publish=false) {
  const {version}=checkSource(root);
  const web=join(root,"apps/web"), dist=join(web,"dist");
  const eager=join(web,"scripts/verify-eager-chunks.ts");
  read(eager);
  if(stat(dist) && !stat(dist).isDirectory()) throw Error("Expected a regular apps/web/dist directory.");
  // T3 and Vite load these from disk even when VITE_* is absent in the caller.
  for(const folder of [root,web]) for(const name of [".env",".env.local",".env.production",".env.production.local"])
    if(stat(join(folder,name))) throw Error("Use a clean build copy without local "+name+" files.");
  const executable=file=>{
    try { accessSync(file,constants.X_OK);return statSync(file).isFile(); }
    catch { return false; }
  };
  if(!executable(join(web,"node_modules/.bin/vp")) ||
     !process.env.PATH?.split(delimiter).some(dir=>dir && executable(join(dir,"pnpm"))))
    throw Error("Install pnpm and the T3 web dependencies first. No packages were downloaded.");
  let plan,expectedGroups=0;
  if(planFile) {
    try {
      plan=json(realpathSync(resolve(planFile)));
      if(!plan) throw Error();
      expectedGroups=managedRefs(plan).length;
    } catch { throw Error("Invalid local group plan. Supply a reviewed JSON plan."); }
  }
  const prepared=prepare(root,plan);
  if(prepared.managed!==expectedGroups) throw Error("Unexpected local group count. Build stopped.");
  prepareDashboard(root);
  // Pass only build tools' environment, excluding ambient T3, Vite and hosting settings.
  const env={CI:"1",APP_VERSION:version,T3CODE_WEB_SOURCEMAP:"0",COREPACK_ENABLE_NETWORK:"0",
    COREPACK_ENABLE_AUTO_PIN:"0",npm_config_offline:"true",npm_config_manage_package_manager_versions:"false",
    NO_UPDATE_NOTIFIER:"1"};
  for(const name of ["PATH","HOME","TMPDIR","TEMP","TMP","LANG","PNPM_HOME","COREPACK_HOME","XDG_CACHE_HOME"])
    if(process.env[name]) env[name]=process.env[name];
  const config=publish ? publicSettings(web) : null;
  try {
    run("pnpm",["--dir",web,"run","build",...(config?["--config",config.file]:[])],root,env);
  } finally {config?.dispose();}
  if(publish) checkPublicAssets(dist);
  run(process.execPath,[eager],web,env);
  return {...verify(dist,version),dist:"apps/web/dist",managed:prepared.managed,privateBuild:!!planFile,...(publish?{publicBranding:true}:{})};
}

function main([action,target,...options]) {
  if(action==="--help" && target===undefined) return console.log(usage);
  const group=options.length===2 && options[0]==="--group-plan" && options[1] && !options[1].startsWith("-");
  if(!target || target.startsWith("-") || !["check","build","public","verify"].includes(action) ||
     (options.length && !(action==="build" && group))) throw Error(usage);
  const result=action==="verify" ? verify(resolve(target)) :
    action==="check" ? checkSource(target) : build(realpathSync(resolve(target)),options[1],action==="public");
  console.log(JSON.stringify(result,null,2));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch(error) {
    console.error(error.message);
    if(error.message!==usage) console.error(recovery);
    process.exitCode=1;
  }
}
