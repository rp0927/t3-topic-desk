// T3_RELEASE_SOURCE=/path/to/installed-v0.1.18-source node --test tests/desktop-host.test.mjs
// Read the checkout only. All preparation, synthetic shells and DOM state are test-owned.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {createRequire,syncBuiltinESMExports} from "node:module";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {compileFunction} from "node:vm";
import {prepare,withTopics} from "../scripts/prepare-desktop.mjs";
import {createTopicView} from "../desktop/topic-view.js";
import {topicHint} from "../src/core/topic-index.js";

const source=process.env.T3_RELEASE_SOURCE && resolve(process.env.T3_RELEASE_SOURCE);
const release={skip:source ? false : "Set T3_RELEASE_SOURCE to the v0.1.18 source with pnpm dependencies"};
const read=file=>fs.readFileSync(file,"utf8");
const hash=data=>createHash("sha256").update(data).digest("hex");
const stock=()=>read(fs.existsSync(join(source,".topic-sidebar-original.txt")) ?
  join(source,".topic-sidebar-original.txt") : join(source,"apps/web/src/components/Sidebar.tsx"));
const plan={version:1,entries:[{group:{id:"10000000-0000-0000-0000-000000000001",name:"Test"}}]};

function checkout(t,sidebar) {
  const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),"t3-topic-host-")));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const parent=join(root,"apps/web/src/components");
  const target=join(parent,"Sidebar.tsx");
  fs.mkdirSync(parent,{recursive:true});
  fs.writeFileSync(join(root,"package.json"),JSON.stringify({name:"@t3tools/monorepo"}));
  fs.writeFileSync(target,sidebar);
  return {root,target,dir:join(parent,"topic-sidebar"),stamp:join(root,".topic-sidebar-install.json"),
    original:join(root,".topic-sidebar-original.txt"),pending:join(root,".topic-sidebar-pending")};
}

function interrupt(t,operation,match,run) {
  const original=fs[operation];
  const hook=t.mock.method(fs,operation,(...args)=>{
    if(match(...args)) throw Error("test interruption");
    return original(...args);
  });
  syncBuiltinESMExports();
  try { assert.throws(run,/test interruption/); }
  finally { hook.mock.restore();syncBuiltinESMExports(); }
}

test("an unknown release and an incomplete ownership manifest never grant overwrite rights",t=>{
  const f=checkout(t,"unrelated sidebar");
  assert.throws(()=>withTopics(read(f.target)),/Unverified/);
  assert.throws(()=>prepare(f.root),/Sidebar changed/);
  fs.mkdirSync(f.dir);
  const unmanaged=join(f.dir,"TopicBrowser.tsx");
  fs.writeFileSync(unmanaged,"user content");
  fs.writeFileSync(f.stamp,JSON.stringify({upstream:"54edf6af83e72fefa86c2977afdd762b9075101c",
    base:"224970c1682a1dfd42028439c88a2000dfbbe3d81c0decf33bbe3e70b38f8cce",
    sidebar:hash(read(f.target)),managed:0,files:{}}));
  assert.throws(()=>prepare(f.root),/incomplete staging manifest/);
  assert.equal(read(unmanaged),"user content");
  assert.equal(read(f.target),"unrelated sidebar");
  assert.ok(!fs.existsSync(f.pending));
});

test("fresh install and update resume at every rename boundary, including the final stamp",release,t=>{
  const pristine=stock(),changed=withTopics(pristine);
  for(const updating of [false,true]) {
    // Publish, pristine backup (first install only), nine managed files, sidebar, stamp.
    for(let stop=1;stop<=(updating?12:13);stop++) {
      const f=checkout(t,pristine);
      if(updating) {
        const first=prepare(f.root);
        fs.writeFileSync(f.stamp,JSON.stringify(first)); // non-canonical but complete
      }
      let calls=0;
      interrupt(t,"renameSync",()=>++calls===stop,()=>prepare(f.root,plan));
      const result=prepare(f.root,plan);
      assert.equal(read(f.original),pristine);
      assert.equal(read(f.target),changed);
      assert.deepEqual(JSON.parse(read(f.stamp)),result);
      assert.equal(result.managed,1);
      assert.equal(Object.keys(result.files).length,9);
      for(const [name,digest] of Object.entries(result.files)) assert.equal(hash(read(join(f.dir,name))),digest);
      assert.ok(!fs.existsSync(f.pending));
      assert.ok(!fs.readdirSync(f.root).some(name=>name.startsWith(".topic-sidebar-build-")));
      assert.deepEqual(prepare(f.root,plan),result);
    }
  }
});

test("a pending install refuses edited files, then recovers before applying a new plan",release,t=>{
  const f=checkout(t,stock());
  interrupt(t,"renameSync",(_,to)=>to===f.stamp,()=>prepare(f.root,plan));
  const managed=join(f.dir,"managed-topics.ts");
  const before=read(managed);
  fs.writeFileSync(managed,"user change");
  assert.throws(()=>prepare(f.root),/Conflicting pending/);
  assert.equal(read(managed),"user change");
  assert.ok(!fs.existsSync(f.stamp));
  fs.writeFileSync(managed,before);
  assert.equal(prepare(f.root).managed,0);
  assert.ok(!read(managed).includes("Test"));
  const complete=JSON.parse(read(f.stamp));
  delete complete.files["managed-topics.ts"];
  fs.writeFileSync(f.stamp,JSON.stringify(complete));
  fs.writeFileSync(managed,"unowned");
  assert.throws(()=>prepare(f.root,plan),/incomplete staging manifest/);
  assert.equal(read(managed),"unowned");
});

test("unowned paths, dangling symlinks and failed pre-publication writes stay isolated",release,t=>{
  const f=checkout(t,stock());
  interrupt(t,"writeFileSync",file=>file.endsWith("/topic-view.css"),()=>prepare(f.root));
  assert.equal(read(f.target),stock());
  assert.ok(!fs.existsSync(f.dir) && !fs.existsSync(f.original) && !fs.existsSync(f.pending));
  fs.symlinkSync(join(f.root,"absent"),f.original);
  assert.throws(()=>prepare(f.root),/regular staging file/);
  fs.unlinkSync(f.original);
  prepare(f.root);
  fs.writeFileSync(join(f.dir,"unknown.ts"),"unowned");
  assert.throws(()=>prepare(f.root,plan),/Unmanaged/);
  assert.equal(read(join(f.dir,"unknown.ts")),"unowned");
});

// Run the injected host branches, including the stock key handler, with React in
// memory. Only routing, keybinding lookup, the page transport and thread data
// are synthetic. No browser, app profile or conversation is opened.
function segment(text,from,to) {
  const start=text.indexOf(from),end=text.indexOf(to,start+from.length);
  assert.ok(start>=0 && end>start,"Expected host segment "+from+" ... "+to);
  return text.slice(start,end);
}

function hostFixture(t) {
  const web=join(source,"apps/web");
  const external=createRequire(join(web,"package.json"));
  const tools=createRequire(join(source,"node_modules/.pnpm/node_modules/fixture.js"));
  const ts=tools("typescript");
  const {JSDOM}=tools("jsdom");
  const dom=new JSDOM('<div id="root"></div>');
  const {window}=dom,{document}=window;
  const frames=new Map(),scrolls=[];
  let sequence=0;
  const globals={window,document,HTMLElement:window.HTMLElement,HTMLButtonElement:window.HTMLButtonElement,
    IS_REACT_ACT_ENVIRONMENT:true,requestAnimationFrame:fn=>{frames.set(++sequence,fn);return sequence;},
    cancelAnimationFrame:id=>frames.delete(id)};
  const saved=Object.getOwnPropertyDescriptors(globalThis);
  for(const [name,value] of Object.entries(globals))
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
  window.HTMLElement.prototype.getClientRects=()=>[{}];
  window.HTMLElement.prototype.scrollIntoView=function(){scrolls.push(this.dataset.sidebarRow);};
  const React=external("react"),{act}=React;
  const root=external("react-dom/client").createRoot(document.getElementById("root"));
  const {useThreadSelectionStore:selection}=external("./src/threadSelectionStore.ts");
  t.after(async()=>{
    await act(()=>root.unmount());
    selection.getState().clearSelection();
    window.close();
    for(const key of Object.keys(globals)) {
      if(saved[key]) Object.defineProperty(globalThis,key,saved[key]);
      else delete globalThis[key];
    }
  });
  const compile=(code,fileName,substitutes={},bindings={})=>{
    const built=ts.transpileModule(code,{fileName,reportDiagnostics:true,compilerOptions:{
      module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,
    }});
    assert.deepEqual(built.diagnostics,[]);
    const exports={};
    const load=name=>Object.hasOwn(substitutes,name) ? substitutes[name] : external(name);
    compileFunction(built.outputText,["exports","require",...Object.keys(bindings)],{filename:fileName})
      (exports,load,...Object.values(bindings));
    return exports;
  };
  const src=file=>read(join(web,"src",file));
  const plugin=file=>read(new URL("../desktop/"+file,import.meta.url));
  const env=external("@t3tools/client-runtime/environment");
  const key=thread=>env.scopedThreadKey(env.scopeThreadRef(thread.environmentId,thread.id));
  const history=new Map();
  const browser=compile(plugin("TopicBrowser.tsx"),"TopicBrowser.tsx",{
    "./topic-view.js":{createTopicView},"./topic-view.css":{},
  });
  const sidebar=compile(plugin("TopicSidebar.tsx"),"TopicSidebar.tsx",{
    "./TopicBrowser":browser,"./managed-topics":{managedTopics:[]},"./topic-index.js":{topicHint},
    "~/threadSelectionStore":{useThreadSelectionStore:selection},
    "~/state/entities":{useQuietThreadVisibleTurnItemsValue:(ref,select)=>
      select(ref ? history.get(env.scopedThreadKey(ref))??[] : [])},
  });
  const route=compile(src("components/sidebar/routeReveal.ts"),"routeReveal.ts",{
    "~/lib/observeResize":external("./src/lib/observeResize.ts"),
  });
  const logic=src("components/Sidebar.logic.ts");
  const nav=compile(segment(logic,"export function resolveAdjacentThreadId","/** What the window title")+
    segment(logic,"function nodeClosest","/** An environment filter"),"navigation.ts");
  const original=stock(),host=withTopics(original);
  const part=(a,b)=>segment(host,a,b);
  const dnd="            <DndContext";
  assert.equal(hash(host.slice(host.lastIndexOf(dnd))),hash(original.slice(original.lastIndexOf(dnd))));
  const controls=part("  const [showTopics,","  const recentSearches =");
  const scope=part("  const setProjectScopeKeys =","  // A scope whose project is gone");
  const topics=part("  const topicsListed=","  const pinnedByGroup =");
  const paging=part("  const [topicTail,","  const shelves = deriveThreadListShelves");
  const load=part("    showMoreTopicHistory:","    showMoreSettled:");
  const order=part("  const listedDraftIds =","  const navigateToThread =");
  const click=part("  const handleThreadClick =","  // Snapshot navigation");
  const empty=part("  const canShowEmptyState =","  const showEmptyState =");
  const keys=part("  useEffect(() => {\n    const onWindowKeyDown =","  const showJumpHints =");
  const switches=part("{isElectron && !isMobile && showThreadList ? (","{scopedProjectGroups.length > 0 && !showEmptyState");
  const list=part("{topicsListed && !showEmptyState ? (",dnd);
  const cfg={reveal:{pendingKey:null,observedKey:null},route:null,search:false,drafts:[],native:[],
    pinned:[],active:[],working:[],snoozed:[],settled:[],older:0,scope:"A",expanded:false,
    loading:false,failed:false,retries:0,opens:[],menus:[],mac:true,mobile:false,electron:true};
  const {Host}=compile(`
    const {useState,useRef,useLayoutEffect,useEffect}=React;
    const useStableCallback=fn=>fn, useLocalStorage=(_,value)=>useState(value);
    const scrollSidebarToTop=()=>{},Schema={Boolean:true};
    const isCommandPaletteOpen=()=>false,isModelPickerOpen=()=>false,isInsideKeybindingCapture=()=>false;
    const blockConfirmationShortcut=()=>false, threadShortcutContext=()=>({});
    const resolveShortcutCommand=(e,_,opts)=>opts.matchCommand(e.key)?e.key:null;
    const threadTraversalDirectionFromCommand=k=>["previous","next"].includes(k)?k:null;
    const threadJumpIndexFromCommand=k=>/^[1-9]$/.test(k)?Number(k)-1:null;
    const threadJumpCommandForIndex=i=>i<9?String(i+1):null, shortcutLabelForCommand=(_,k)=>"⌘"+k;
    const EMPTY_DRAFT_IDS=[],keybindings={},shortcutPanelRef=null,showJumpHints=true;
    export function Host({cfg}) {
      const {electron:isElectron,mobile:isMobile,reveal:routeReveal,route:routeThreadRef,
        pinned:pinnedThreads,active:activeThreads,working:workingThreads,snoozed:snoozedThreads,
        settled:settledThreads,drafts:draftIds,scope:projectScopeKey,expanded:settledShelfExpanded}=cfg;
      const sidebarContentRef=useRef(null),showThreadList=!cfg.search;
      const routeRowThreadKey=routeThreadRef?scopedThreadKey(routeThreadRef):null,routeThreadKey=routeRowThreadKey;
      const routeDraftIdForRows=null,scopedProjectGroups=[{}],hasProjectFolders=false;
      const nativeThreadKeys=cfg.native.map(threadShellKey);
      const nativeThreadByKey=new Map(cfg.native.map(row=>[threadShellKey(row),row]));
      const {toggleThread:toggleThreadSelection,rangeSelectTo,clearSelection}=selection.getState();
      const setPersistedProjectScopeKeys=keys=>{cfg.chosenScope=keys};
      ${controls}
      ${scope}
      const revealActiveRow=useActiveRowReveal(routeReveal,routeRowThreadKey,false);
      ${topics}
      const input={topicMode},scopedProjectKeys=null,serverConfigs=new Map([["e",{}]]);
      const settledVisibleCount=10,visibleThreads=settledThreads,settledCount=settledThreads.length+cfg.older;
      const useOlderSettledShelf=opts=>{
        cfg.page=opts;
        return {loading:cfg.loading,failed:cfg.failed,unloadedCount:()=>cfg.older,retry:()=>{cfg.retries++}};
      };
      ${paging}
      const olderSettledFailed=cfg.failed && settledThreads.length<cfg.page.visibleCount;
      const {showMoreTopicHistory}={${load}};
      ${order}
      const orderedThreadKeysRef={current:orderedThreadKeys},threadByKeyRef={current:threadByKey};
      const navigateToThread=ref=>{clearSelection();cfg.opens.push(scopedThreadKey(ref));};
      const navigateToDraft=id=>cfg.opens.push("draft:"+id),isMacPlatform=()=>cfg.mac;
      const handleMultiSelectContextMenu=(point,source)=>cfg.menus.push({point,source});
      ${click}
      ${empty}
      const showEmptyState=canShowEmptyState;
      ${keys}
      Object.assign(cfg,{orderedRowKeys,setProjectScopeKeys,showEmptyState});
      return <>${switches}<div ref={sidebarContentRef}>${list}<div data-native="true"/>) : null}</div></>;
    }
  `,"TopicHost.tsx",{},{
    React,selection,threadShellKey:key,...nav,...route,...sidebar,...browser,
    scopeThreadRef:env.scopeThreadRef,scopedThreadKey:env.scopedThreadKey,
    isThreadWorking:external("@t3tools/client-runtime/state/thread-inbox").isThreadWorking,
    contextMenuSourceOf:external("./src/contextMenuSource.ts").contextMenuSourceOf,
    ...external("@t3tools/client-runtime/state/thread-list"),
  });
  const render=async(patch={})=>{
    Object.assign(cfg,patch);
    await act(()=>root.render(React.createElement(Host,{cfg})));
  };
  const one=selector=>document.querySelector(selector);
  const rows=()=>[...document.querySelectorAll(".tp-thread")].map(e=>e.dataset.sidebarRow);
  const fire=async(node,type,options={})=>{
    assert.ok(node,"Missing "+type+" target");
    const Event=type==="keydown"?window.KeyboardEvent:window.MouseEvent;
    await act(()=>{node.dispatchEvent(new Event(type,{bubbles:true,cancelable:true,...options}));});
  };
  const query=async text=>{
    const node=one(".tp-search input");
    await act(()=>{
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set.call(node,text);
      node.dispatchEvent(new window.Event("input",{bubbles:true}));
    });
  };
  const standalone=async props=>act(()=>root.render(React.createElement(React.Fragment,null,
    React.createElement(browser.TopicSwitch,{topics:true,change:()=>{}}),
    React.createElement(browser.TopicBrowser,props))));
  return {cfg,window,document,env,history,selection,route,one,rows,render,standalone,fire,query,scrolls,
    flush:()=>{const work=[...frames.values()];frames.clear();work.forEach(fn=>fn());},
    press:(key,target=window)=>fire(target,"keydown",{key}),
    click:(target,options)=>fire(target,"click",options)};
}
const row=(id,options={})=>({id,environmentId:"e",projectId:"A",title:"대화 "+id,
  lineage:{relationshipToParent:null},archivedAt:null,runtime:null,latestRun:null,
  updatedAt:"2026-12-31T00:00:00Z",...options});

test("upstream requests are actionable on rows and on folded topic headings",release,async t=>{
  const f=hostFixture(t);
  const active=[row("a",{pendingSubagentRequest:"approval"}),row("b",{pendingSubagentRequest:"user_input"}),
    row("c",{pendingGuestMessageCount:1}),row("d",{hasPendingUserInput:true,pendingBackgroundTasks:[{needsUserAction:true}]}),
    row("e",{hasActionableProposedPlan:true}),row("f",{remoteWorking:true})];
  await f.render({active});
  for(const [id,label] of Object.entries({a:"승인 필요",b:"입력 필요",c:"답변 요청",d:"조치 필요",e:"계획 확인",f:"작업 중"}))
    assert.equal(f.one('[data-sidebar-row="e:'+id+'"] .tp-state').textContent,label);
  await f.click(f.one(".tp-heading"));
  assert.ok(f.one('.tp-heading [aria-label="확인 필요"]'));
  assert.deepEqual(f.cfg.orderedRowKeys,[]);
});

test("route reveal completes once, respects a deliberate scope, and waits for a missing shell",release,async t=>{
  const f=hostFixture(t),a=row("a"),b=row("b",{projectId:"B"}),ref=id=>f.env.scopeThreadRef("e",id);
  const scopeB=()=>f.route.resolveSidebarRouteReveal({reveal:f.cfg.reveal,routeKey:"e:a",routeKeyInPlace:false,
    isSearching:false,scopedProjectKeys:new Set(["e:B"]),delegatedUnderParent:new Set(),findThread:()=>a});
  await f.render({route:ref("a"),active:[a,b]});
  assert.equal(f.cfg.reveal.pendingKey,"e:a");
  f.flush();
  assert.equal(f.cfg.reveal.pendingKey,null);
  assert.deepEqual(f.scrolls,["e:a"]);
  assert.equal(scopeB().hiddenThread,null);
  await f.render({active:[b]});
  assert.deepEqual(f.rows(),["e:b"]);
  await f.render({route:ref("b")});
  f.flush();
  assert.equal(scopeB().hiddenThread,a,"a new external route still widens a scope");
  await f.render({route:ref("a")});
  assert.equal(f.cfg.reveal.pendingKey,"e:a","a shell still loading must not spend the reveal");
  await f.render({active:[a,b]});
  f.flush();
  assert.deepEqual(f.scrolls,["e:a","e:b","e:a"]);
  await f.render({route:ref("b")});
  f.cfg.setProjectScopeKeys(["A"]);
  assert.equal(f.cfg.reveal.pendingKey,null,"a scope pick wins even before the next animation frame");
  assert.deepEqual(f.cfg.chosenScope,["A"]);
  await f.click(f.one(".tp-filterItem:nth-child(3)"));
  await f.render({route:ref("a")});
  assert.deepEqual(f.rows(),[]);
  assert.equal(f.cfg.reveal.pendingKey,null,"an intentional state filter has no active button ref");
  assert.equal(scopeB().hiddenThread,null);
});

test("numbered jumps, traversal, modifier selection and menu follow only visible rows",release,async t=>{
  const f=hostFixture(t);
  const group={id:"group",name:"Project"};
  const a=row("a",{group,title:"Alpha"}),b=row("b",{group,title:"Bravo"}),
    c=row("c",{group,title:"Charlie"}),d=row("d",{title:"Delta"});
  const button=id=>f.one('[data-sidebar-row="e:'+id+'"]');
  const selected=()=>[...f.selection.getState().selectedThreadKeys].sort();
  await f.render({route:f.env.scopeThreadRef("e","a"),drafts:["hidden"],active:[b,a,d],
    settled:[c],native:[d,a,b]});
  assert.deepEqual(f.rows(),["e:a","e:b","e:c"]);
  assert.deepEqual(f.cfg.orderedRowKeys,f.rows());
  assert.equal(button("c").querySelector("kbd").textContent,"⌘3");
  await f.press("next");await f.press("previous");await f.press("3");
  assert.deepEqual(f.cfg.opens,["e:b","e:c","e:c"]);
  await f.click(button("c"),{metaKey:true});
  assert.deepEqual(selected(),["e:a","e:c"]);
  assert.equal(button("c").getAttribute("aria-pressed"),"true");
  await f.fire(button("c"),"contextmenu",{clientX:12,clientY:20});
  assert.deepEqual(f.cfg.menus,[{point:{x:12,y:20},source:"mouse"}]);
  await f.press("Escape",button("c"));
  assert.deepEqual(selected(),[]);
  await f.click(button("c"),{shiftKey:true});
  assert.deepEqual(selected(),["e:a","e:b","e:c"]);
  await f.press("Escape",button("c"));
  await f.render({mac:false});
  await f.click(button("b"),{ctrlKey:true});
  assert.deepEqual(selected(),["e:a","e:b"]);
  assert.equal(f.cfg.opens.length,3,"modifier clicks must not route");
  await f.click(button("b"));
  assert.equal(f.cfg.opens.at(-1),"e:b");
  assert.deepEqual(selected(),[]);

  await f.click(f.one(".tp-heading"));
  assert.deepEqual(f.rows(),[]);
  await f.press("1");await f.press("next");
  assert.equal(f.cfg.opens.length,4,"all groups are collapsed");
  await f.click(f.one('[aria-label="주제와 대화 제목 검색"]'));
  await f.query("Charlie");
  assert.deepEqual(f.cfg.orderedRowKeys,["e:c"]);
  assert.equal(button("c").querySelector("kbd").textContent,"⌘1");
  await f.press("1");await f.press("2");
  assert.deepEqual(f.cfg.opens.slice(4),["e:c"]);
  await f.query("no match");
  await f.press("next");await f.press("1");
  assert.deepEqual(f.cfg.orderedRowKeys,[]);
  assert.equal(f.cfg.opens.length,5);
});

test("hidden drafts stay out of Topics, List restores native order, Escape and draft return focus",release,async t=>{
  const f=hostFixture(t),a=row("a"),route=f.env.scopeThreadRef("e","a");
  await f.render({route,active:[a],drafts:["x"],native:[a]});
  await f.press("next");await f.press("previous");
  assert.deepEqual(f.cfg.opens,[]);
  await f.click(f.one(".tp-more"));
  assert.equal(f.document.activeElement,f.one(".tp-switch button"));
  assert.ok(f.one("[data-native]"));
  assert.deepEqual(f.cfg.orderedRowKeys,["draft:x","e:a"]);
  await f.press("next");await f.press("1");
  assert.deepEqual(f.cfg.opens,["draft:x","draft:x"]);
  await f.click(f.one(".tp-switch button:last-child"));
  await f.press("Escape",f.one(".tp-thread"));
  assert.equal(f.document.activeElement,f.one(".tp-switch button"));
  await f.click(f.one(".tp-switch button:last-child"));
  await f.render({search:true});
  assert.deepEqual(f.cfg.orderedRowKeys,["e:a"]);
  assert.equal(f.one(".tp-switch"),null);
  for(const overrides of [{search:false,mobile:true},{mobile:false,electron:false}]) {
    await f.render(overrides);
    assert.ok(f.one("[data-native]"));
    assert.deepEqual(f.cfg.orderedRowKeys,["draft:x","e:a"]);
    assert.equal(f.one(".tp-switch"),null);
  }
});

test("settled-only scopes page beyond the loaded count without opening the native shelf",release,async t=>{
  const f=hostFixture(t);
  const {wantedOlderSettledPages}=createRequire(join(source,"package.json"))("./packages/client-runtime/src/state/olderSettledThreads.ts");
  const environments=new Map([["e",{older:{},pages:{status:"ready",frontier:{settledAt:"2026-01-01"}}}]]);
  const wanted=count=>wantedOlderSettledPages({requested:new Map(),environments,listedCount:count,
    visibleCount:f.cfg.page.expanded ? f.cfg.page.visibleCount : 0});
  await f.render({settled:Array.from({length:35},(_,i)=>row(String(i))),older:42});
  assert.equal(f.cfg.showEmptyState,false);
  assert.equal(f.rows().length,35);
  assert.equal(wanted(35).size,0);
  await f.click(f.one(".tp-more"));
  assert.equal(f.cfg.page.visibleCount,60);
  assert.equal(wanted(35).get("e"),1);
  await f.render({loading:true});
  assert.ok(f.one(".tp-more").disabled);
  await f.render({loading:false,failed:true});
  await f.click(f.one(".tp-more"));
  assert.equal(f.cfg.retries,1);
  assert.equal(f.cfg.page.visibleCount,60);
  await f.render({settled:Array.from({length:60},(_,i)=>row(String(i))),older:17,failed:false});
  assert.equal(wanted(60).size,0);
  await f.click(f.one(".tp-more"));
  assert.equal(f.cfg.page.visibleCount,77);
  await f.click(f.one(".tp-switch button"));
  assert.equal(f.cfg.page.expanded,false);
  assert.equal(f.cfg.page.visibleCount,10);
  assert.equal(f.cfg.showEmptyState,true,"the native scoped empty-state rule is unchanged");
  await f.click(f.one(".tp-switch button:last-child"));
  await f.render({scope:"B",settled:[],older:8});
  assert.equal(f.cfg.page.visibleCount,0);
  assert.equal(f.cfg.showEmptyState,false);
  await f.click(f.one(".tp-more"));
  assert.equal(f.cfg.page.visibleCount,8);
  assert.equal(wanted(0).get("e"),1);
});

test("history topics survive native search and list remounts, without retaining message text",release,async t=>{
  const f=hostFixture(t);
  const ref=id=>f.env.scopeThreadRef("e",id);
  const hint=[{visibility:"inherited",item:{type:"user_message",createdBy:"user",text:"T3 Code"}},
    {visibility:"local",item:{type:"user_message",createdBy:"user",scheduledTaskId:"s",text:"뉴스레터"}},
    {visibility:"local",item:{type:"user_message",createdBy:"user",text:"프로톤메일 기능 · private phrase"}}];
  f.history.set("e:a",hint);f.history.set("e:b",hint);
  const active=[row("a",{title:"작성창"}),row("b",{title:"메뉴"})];
  const heading=()=>f.one(".tp-heading .tp-title").textContent;
  await f.render({active,route:ref("a")});
  assert.equal(heading(),"개별 대화");
  await f.render({route:ref("b")});
  assert.equal(heading(),"프로톤메일");
  f.history.clear();
  await f.render({search:true});
  assert.equal(f.one(".tp-browser"),null);
  await f.render({search:false});
  assert.equal(heading(),"프로톤메일");
  await f.click(f.one(".tp-switch button"));
  await f.click(f.one(".tp-switch button:last-child"));
  assert.equal(heading(),"프로톤메일");
  assert.ok(!f.document.body.textContent.includes("private phrase"));
  await f.render({active:active.map(a=>({...a,environmentId:"other"})),route:null});
  assert.equal(heading(),"개별 대화","same thread ids in another environment do not share hints");
});

test("cleanup may resume after stamp publication, before or after journal removal",release,t=>{
  for(const operation of ["unlinkSync","rmdirSync"]) {
    const f=checkout(t,stock());
    interrupt(t,operation,file=>file===f.pending || file===join(f.pending,"journal.json"),()=>prepare(f.root));
    assert.ok(fs.existsSync(f.stamp) && fs.existsSync(f.pending));
    const result=JSON.parse(read(f.stamp));
    assert.deepEqual(prepare(f.root),result);
    assert.ok(!fs.existsSync(f.pending));
    assert.equal(read(f.original),stock());
  }
});

test("remounting a prior topic search leaves focus on the external input",release,async t=>{
  const f=hostFixture(t);
  await f.render({active:[row("a",{title:"Alpha"}),row("b",{title:"Bravo"})]});
  await f.click(f.one('[aria-label="주제와 대화 제목 검색"]'));
  assert.equal(f.document.activeElement,f.one(".tp-search input"));
  await f.query("Alpha");
  assert.deepEqual(f.rows(),["e:a"]);
  const fixed=f.document.createElement("input");
  f.document.body.append(fixed);
  fixed.focus();
  await f.render({search:true});
  await f.render({search:false});
  assert.equal(f.document.activeElement,fixed);
  assert.deepEqual(f.rows(),["e:a"]);
  await f.fire(f.one(".tp-search input"),"keydown",{key:"Escape",isComposing:true});
  assert.ok(f.one(".tp-search input"));
  await f.press("Escape",f.one(".tp-search input"));
  assert.equal(f.document.activeElement,f.one('[aria-label="주제와 대화 제목 검색"]'));
  assert.deepEqual(f.rows(),["e:a","e:b"]);
});

test("the 257th scoped hint evicts the oldest family and keeps the more recent ones",release,async t=>{
  const f=hostFixture(t);
  const sample=id=>row(String(id),{title:id===1?"작성창":id===2?"메뉴":"편집기"});
  const subject=[{visibility:"local",item:{type:"user_message",createdBy:"user",text:"프로톤메일 화면"}}];
  for(let id=1;id<=257;id++) {
    f.history.set("e:"+id,subject);
    await f.render({active:[sample(id)],route:f.env.scopeThreadRef("e",String(id))});
    f.history.clear();
  }
  await f.render({route:null,active:[sample(1),sample(2)]});
  assert.equal(f.one(".tp-heading .tp-title").textContent,"개별 대화");
  await f.render({active:[sample(2),sample(257)]});
  assert.equal(f.one(".tp-heading .tp-title").textContent,"프로톤메일");
});

test("desktop-lab can still render and open a thread with the original browser props",release,async t=>{
  const f=hostFixture(t),opened=[];
  await f.standalone({rows:[{id:"n",title:"Sample",section:"active",current:false,needs:false,
      busy:false,updatedAt:"2026-12-31"}],managed:[],onOpen:id=>opened.push(id),onList:()=>{},
    older:0,loading:false,failed:false,drafts:0,onLoadMore:()=>{}});
  assert.equal(f.one(".tp-switch button:last-child").getAttribute("aria-pressed"),"true");
  await f.click(f.one(".tp-thread"));
  assert.deepEqual(opened,["n"]);
});

test("temporary topic search never replaces the user's folds, including edits or an empty query",release,async t=>{
  const f=hostFixture(t);
  await f.render({active:[row("a",{title:"Alpha"}),row("b",{title:"Bravo"})]});
  const search=()=>f.one('[aria-label="주제와 대화 제목 검색"]');
  const header=()=>f.one(".tp-heading");
  if(header().getAttribute("aria-expanded")==="true") await f.click(header());
  assert.deepEqual(f.rows(),[]);
  await f.click(search());
  await f.query("Alpha");
  assert.deepEqual(f.rows(),["e:a"]);
  await f.click(header());
  assert.deepEqual(f.rows(),[]);
  await f.query("Bravo");
  assert.deepEqual(f.rows(),["e:b"]);
  await f.query("");
  assert.deepEqual(f.rows(),[]);
  await f.query("Alpha");
  await f.press("Escape",f.one(".tp-search input"));
  assert.deepEqual(f.rows(),[]);
  assert.ok(f.document.activeElement===search());
});

test("topic search shows its own match count and moves focus without opening or composing",release,async t=>{
  const f=hostFixture(t);
  await f.render({active:[row("a",{title:"결제 확인"}),row("b",{title:"브랜드 문서"})]});
  await f.click(f.one('[aria-label="주제와 대화 제목 검색"]'));
  const input=f.one(".tp-search input");
  await f.query("결제");
  assert.equal(f.one(".tp-result-count")?.textContent,"1건");
  await f.fire(input,"keydown",{key:"Enter",isComposing:true});
  assert.ok(f.document.activeElement===input);
  await f.press("ArrowDown",input);
  assert.ok(f.document.activeElement===f.one(".tp-thread"));
  await f.press("ArrowLeft",f.one(".tp-thread"));
  await f.press("ArrowUp",f.one(".tp-heading"));
  assert.ok(f.document.activeElement===input);
  await f.press("Enter",input);
  assert.ok(f.document.activeElement===f.one(".tp-thread"));
  await f.query("일치하는 대화 없음");
  assert.equal(f.one(".tp-result-count")?.textContent,"0건");
});
