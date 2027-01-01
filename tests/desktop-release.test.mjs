import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import fs from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import compatibility from "../release/compatibility.json" with {type:"json"};

const cli=fileURLToPath(new URL("../scripts/desktop-release.mjs",import.meta.url));
const release=compatibility.releases.find(r=>r.version==="0.1.18");
const hash=data=>createHash("sha256").update(data).digest("hex");
const read=file=>fs.readFileSync(file,"utf8");
function put(file,data,mode=0o600) {
  fs.mkdirSync(dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof data==="string"?data:JSON.stringify(data),{mode});
}
function snapshot(root) {
  return fs.readdirSync(root,{recursive:true}).sort().map(name=>{
    const file=join(root,name), entry=fs.lstatSync(file);
    return [name,entry.mtimeMs,entry.isFile()?hash(read(file)):null];
  });
}
function success(result) {
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
}
function refused(result,pattern) {
  assert.equal(result.status,1,result.stdout);
  assert.match(result.stderr,pattern);
  assert.match(result.stderr,/plugin update.*Restore Bundled Frontend/);
}

// Run the unmodified CLI in a disposable package with synthetic source pins.
// Stand-ins for the two large host integrations and the package manager record
// the call order. No T3 checkout, installed pnpm, network or user data is used.
function fixture(t) {
  const tmp=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),"t3-release-test-")));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root=join(tmp,"T3 source"),web=join(root,"apps/web"),dir=join(web,"src/components");
  const bin=join(tmp,"bin"),scripts=join(tmp,"plugin/scripts"),copy=join(scripts,"desktop-release.mjs");
  const side=join(dir,"Sidebar.tsx"),header=join(dir,"sidebar/SidebarThreadHeader.tsx");
  const trace=join(root,"trace"),dist=join(web,"dist"),plan=join(tmp,"groups local.json");
  const stock={...release,sidebarSha256:hash("sidebar"),headerSha256:hash("header")};
  put(copy,read(cli));
  put(join(scripts,"public-frontend.mjs"),read(new URL("../scripts/public-frontend.mjs",import.meta.url)));
  const manifest=join(tmp,"plugin/release/compatibility.json");
  put(manifest,{schemaVersion:1,releases:[stock]});
  put(join(root,"package.json"),{name:"@t3tools/monorepo"});
  for(const target of ["web","desktop"])
    put(join(root,"apps",target,"package.json"),{name:"@t3tools/"+target,version:"0.1.17"});
  put(side,"sidebar");put(header,"header");
  put(plan,{version:1,entries:[{group:{name:"Synthetic group",id:randomUUID()}}]});
  const preparer=JSON.stringify(pathToFileURL(join(dirname(cli),"prepare-desktop.mjs")).href);
  put(join(scripts,"prepare-desktop.mjs"),`
    import {appendFileSync,existsSync} from "node:fs";
    import {managedRefs} from ${preparer};
    export {managedRefs};
    export const withTopics=s=>s+" patched";
    export function prepare(root,plan) {
      appendFileSync(root+"/trace","sidebar ");
      return {managed:existsSync(root+"/stale-groups")?1:managedRefs(plan).length};
    }`);
  put(join(scripts,"prepare-dashboard.mjs"),`
    import {appendFileSync} from "node:fs";
    export function patchHeader(s) {
      if(s!=="header") throw Error("Unsupported header integration point");
      return s+" patched";
    }
    export const prepareDashboard=root=>appendFileSync(root+"/trace","dashboard ");`);
  put(join(scripts,"verify-desktop.mjs"),`
    import {readFileSync} from "node:fs";
    export function validateFrontend(dist) {
      return JSON.parse(readFileSync(dist+"/verified.json"));
    }`);
  put(join(web,"node_modules/.bin/vp"),"unused",0o700);
  put(join(bin,"pnpm"),`#!${process.execPath}
    const fs=require("node:fs"),assert=require("node:assert/strict");
    assert.deepEqual(process.argv.slice(2),["--dir",process.cwd()+"/apps/web","run","build"]);
    assert.equal(process.env.APP_VERSION,"0.1.18");
    assert.equal(process.env.CI,"1");assert.equal(process.env.T3CODE_WEB_SOURCEMAP,"0");
    assert.equal(process.env.COREPACK_ENABLE_NETWORK,"0");assert.equal(process.env.npm_config_offline,"true");
    for(const key of ["VITE_HTTP_URL","VITE_WS_URL","VITE_RELAY_OTLP_TRACES_TOKEN","T3CODE_BUILT_DEV"])
      assert.equal(process.env[key],undefined);
    fs.appendFileSync("trace","pnpm ");
    if(fs.existsSync("stop-build"))process.exit(37);
    fs.mkdirSync("apps/web/dist",{recursive:true});`,0o700);
  put(join(web,"scripts/verify-eager-chunks.ts"),`
    import fs from "node:fs";
    fs.appendFileSync("../../trace","eager ");
    if(fs.existsSync("../../stop-eager"))process.exit(29);
    fs.writeFileSync("dist/verified.json",JSON.stringify({version:process.env.APP_VERSION,verified:true}));`);
  function run(...args) {
    return spawnSync(process.execPath,args,{cwd:join(tmp,"plugin"),encoding:"utf8",
      env:{PATH:bin,HOME:tmp,VITE_HTTP_URL:"private",VITE_WS_URL:"private",T3CODE_BUILT_DEV:"1",
        VITE_RELAY_OTLP_TRACES_TOKEN:"private",APP_VERSION:"9.0.0"}});
  }
  const invoke=(...args)=>run("scripts/desktop-release.mjs",...args);
  return {root,web,dir,dist,side,header,trace,bin,plan,stock,manifest,invoke,real:(...args)=>run(cli,...args)};
}

function prepareFixture(f) {
  for(const sidebar of [true,false]) {
    const key=sidebar?"sidebar":"header";
    const files=sidebar?["TopicSidebar.tsx","TopicBrowser.tsx","topic-view.css","topic-view.d.ts",
      "topic-index.d.ts","topic-view.js","topics.js","topic-index.js","managed-topics.ts"]:
      ["Dashboard.tsx","command.ts","data.ts","host.css","useDispatch.ts","delivery.ts","embedded.ts"];
    const folder=join(f.dir,sidebar?"topic-sidebar":"t3-dashboard");
    for(const name of files) put(join(folder,name),name);
    put(join(f.root,sidebar?".topic-sidebar-original.txt":".t3desk-stock-header.txt"),key);
    put(sidebar?f.side:f.header,key+" patched");
    put(join(f.root,sidebar?".topic-sidebar-install.json":".t3desk-install.json"),{
      base:hash(key),[key]:hash(key+" patched"),files:Object.fromEntries(files.map(name=>[name,hash(name)])),
      ...(sidebar?{upstream:release.upstream,managed:0}:{})});
  }
}

test("the production CLI refuses synthetic pins and invalid dist without changing them",t=>{
  const f=fixture(t),before=snapshot(f.root);
  assert.equal(release.packageVersion,"0.1.17");
  for(const action of ["check","build"]) refused(f.real(action,f.root),/Unsupported T3 Code/);
  refused(f.real("verify",f.root),/index.html|manifest|entry/i);
  assert.deepEqual(snapshot(f.root),before);
});

test("check identifies an archive and a complete re-preparation without any writes",t=>{
  const f=fixture(t);
  for(const state of ["stock","prepared"]) {
    if(state==="prepared") prepareFixture(f);
    const before=snapshot(f.root);
    assert.deepEqual(success(f.invoke("check",f.root)),{version:"0.1.18",packageVersion:"0.1.17",
      upstream:release.upstream,source:"archive",sidebar:state,header:state});
    assert.deepEqual(snapshot(f.root),before);
  }
});

test("a checkout also needs the pinned Git revision, even with matching files",t=>{
  const f=fixture(t);
  put(join(f.bin,"git"),`#!${process.execPath}
    require("node:assert/strict").deepEqual(process.argv.slice(2),["--git-dir=.git","rev-parse","--verify","HEAD"]);
    console.log(require("node:fs").readFileSync(".git/HEAD","utf8"));`,0o700);
  put(f.manifest,{schemaVersion:1,releases:[f.stock,{...f.stock,version:"0.1.19",upstream:"1".repeat(40)}]});
  refused(f.invoke("check",f.root),/Ambiguous release/);
  put(join(f.root,".git/HEAD"),release.upstream);
  const checked=success(f.invoke("check",f.root));
  assert.equal(checked.source,"git");
  assert.equal(checked.version,release.version);
  put(join(f.root,".git/HEAD"),"0".repeat(40));
  const before=snapshot(f.root);
  refused(f.invoke("build",f.root),/Git revision/);
  assert.deepEqual(snapshot(f.root),before);
});

test("version changes, either wrong entry, or an unowned destination stop build before preparation",t=>{
  for(const edit of [
    f=>put(join(f.web,"package.json"),{name:"@t3tools/web",version:"0.1.19"}),
    f=>put(join(f.root,"apps/desktop/package.json"),{name:"@t3tools/desktop",version:"0.1.19"}),
    f=>put(f.side,"changed"), f=>put(f.header,"changed"),
    f=>put(join(f.dir,"t3-dashboard/local.ts"),"mine"),
    f=>fs.symlinkSync(f.web,f.dist,"dir"),
    f=>put(join(f.web,".env.production"),"VITE_HTTP_URL=local"),
    f=>fs.unlinkSync(join(f.web,"node_modules/.bin/vp")),
  ]) {
    const f=fixture(t);edit(f);
    const before=snapshot(f.root);
    refused(f.invoke("build",f.root),/Unsupported|Unowned|regular|clean build|dependencies/);
    assert.deepEqual(snapshot(f.root),before);
  }
});

test("new pins alone cannot authorize a write when the header transform is incompatible",t=>{
  const f=fixture(t);
  put(f.header,"different layout");
  put(f.manifest,{schemaVersion:1,releases:[{...f.stock,headerSha256:hash("different layout")}]});
  const before=snapshot(f.root);
  for(const action of ["check","build"]) refused(f.invoke(action,f.root),/Unsupported header integration/);
  assert.deepEqual(snapshot(f.root),before);
});

test("re-preparation refuses edited backups, staged assets, partial journals and forged entry receipts",t=>{
  for(const edit of [
    f=>put(join(f.root,".topic-sidebar-original.txt"),"different"),
    f=>put(join(f.root,".t3desk-stock-header.txt"),"different"),
    f=>put(join(f.dir,"topic-sidebar/topics.js"),"different"),
    f=>put(join(f.dir,"t3-dashboard/embedded.ts"),"different"),
    f=>{
      const file=join(f.root,".t3desk-install.json"),receipt=JSON.parse(read(file));
      delete receipt.files["command.ts"];
      fs.unlinkSync(join(f.dir,"t3-dashboard/command.ts"));put(file,receipt);
    },
    f=>put(join(f.root,".topic-sidebar-pending/journal.json"),{}),
    f=>{const file=join(f.root,".t3desk-install.json");put(file,{...JSON.parse(read(file)),next:{}});},
    f=>{const file=join(f.root,".topic-sidebar-install.json");put(f.side,"other");
      put(file,{...JSON.parse(read(file)),sidebar:hash("other")});},
  ]) {
    const f=fixture(t);prepareFixture(f);edit(f);
    const before=snapshot(f.root);
    refused(f.invoke("check",f.root),/preparation|changed/);
    assert.deepEqual(snapshot(f.root),before);
  }
});

test("public and private builds run both preparers, pnpm, eager checks and the dist verifier in order",t=>{
  const f=fixture(t);
  const localFolder=join(f.bin,"local files");
  fs.symlinkSync(dirname(f.plan),localFolder,"dir");
  for(const local of [false,true]) {
    const result=f.invoke("build",f.root,...(local?["--group-plan",join(localFolder,"groups local.json")]:[]));
    assert.deepEqual(success(result),{version:"0.1.18",verified:true,dist:"apps/web/dist",managed:+local,privateBuild:local});
    assert.doesNotMatch(result.stdout+result.stderr,/Synthetic group|groups local/);
    assert.equal(read(f.trace),"sidebar dashboard pnpm eager ".repeat(local?2:1));
    const before=snapshot(f.dist);
    assert.deepEqual(success(f.invoke("verify",f.dist)),{version:"0.1.18",verified:true});
    assert.deepEqual(snapshot(f.dist),before);
  }
  put(join(f.dist,"verified.json"),{version:"0.1.19"});
  refused(f.invoke("verify",f.dist),/Unsupported frontend version/);
});

test("invalid plans and arguments never fall back to a public build",t=>{
  const f=fixture(t),before=snapshot(f.root);
  for(const data of ["not json",null,{version:1,entries:[{group:{id:"bad",name:"private"}}]}]) {
    put(f.plan,data);
    const result=f.invoke("build",f.root,"--group-plan",f.plan);
    refused(result,/Invalid local group plan/);
    assert.doesNotMatch(result.stderr,/private|not json/);
  }
  for(const args of [["check",f.root,"--group-plan",f.plan],["build",f.root,"--group-plan"],
    ["build",f.root,"--unknown",f.plan],["verify"],["install",f.root]]) {
    const result=f.invoke(...args);
    assert.equal(result.status,1);assert.match(result.stderr,/check <T3_SOURCE>/);
  }
  assert.deepEqual(snapshot(f.root),before);
});

test("a public build stops if preparation unexpectedly retained local groups",t=>{
  const f=fixture(t);
  put(join(f.root,"stale-groups"),"");
  const result=f.invoke("build",f.root);
  refused(result,/Unexpected local group count/);
  assert.equal(read(f.trace),"sidebar ");
  assert.ok(!fs.existsSync(f.dist));
});

test("failed build or eager verification cannot be masked by a stale dist",t=>{
  for(const [stop,code,trace] of [["build",37,"sidebar dashboard pnpm "],["eager",29,"sidebar dashboard pnpm eager "]]) {
    const f=fixture(t);
    put(join(f.dist,"verified.json"),{version:"0.1.18",verified:true});
    put(join(f.root,"stop-"+stop),"");
    const result=f.invoke("build",f.root);
    assert.equal(result.status,1);assert.match(result.stderr,new RegExp("failed \\("+code+"\\)"));
    assert.equal(result.stdout,"");assert.equal(read(f.trace),trace);
  }
});
