// Prepare an isolated release checkout for T3's official Custom Frontend picker.
// Never modify the installed app, its data, the native sidebar preference or its DB.
import {createHash} from "node:crypto";
import {
  lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,
  rmdirSync,unlinkSync,writeFileSync,
} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

const plugin=fileURLToPath(new URL("../",import.meta.url));
const baseline="224970c1682a1dfd42028439c88a2000dfbbe3d81c0decf33bbe3e70b38f8cce";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const read=file=>readFileSync(file,"utf8");

function once(source,needle,replacement) {
  if (source.split(needle).length!==2) throw Error("Missing or ambiguous integration point: "+needle.slice(0,48));
  return source.replace(needle,()=>replacement);
}

export function withTopics(source) {
  if (hash(source)!==baseline) throw Error("Unverified Sidebar.tsx. Expected the v0.1.18 release.");
  const imports='import { isElectron } from "../env";';
  const state='  const [threadSearchQuery, setThreadSearchQuery] = useState("");';
  const switchAfter='              onClearSearch={clearThreadSearch}\n            />';
  const beforeList='          {showThreadList ? (\n            <DndContext';
  source=once(source,imports,imports+`
import { TopicSidebarView, useTopicSidebar } from "./topic-sidebar/TopicSidebar";
import { TopicSwitch } from "./topic-sidebar/TopicBrowser";
import { contextMenuSourceOf } from "../contextMenuSource";`);
  source=once(source,state,state+`
  const [showTopics,setShowTopics]=useLocalStorage("t3code:topic-sidebar:view:v1",true,Schema.Boolean);
  const topicMode=isElectron && !isMobile && showTopics;
  const listModeButton=useRef<HTMLButtonElement>(null);
  const chooseTopicMode=(next:boolean)=>{
    setShowTopics(next);
    scrollSidebarToTop(sidebarContentRef.current);
  };`);

  // Keep the host's page reader and project scoping. Only the requested number
  // of rows differs, and the Topics button never toggles the persisted shelf.
  const scopeType='  readonly projectScopeKey: string | null;';
  source=once(source,scopeType,scopeType+'\n  readonly topicMode: boolean;');
  const shelf='  const olderSettledShelf = useOlderSettledShelf({';
  source=once(source,shelf,`  const [topicTail,setTopicTail]=useState({scopeKey:projectScopeKey,count:0});
  if (topicTail.scopeKey!==projectScopeKey) setTopicTail({scopeKey:projectScopeKey,count:0});
  const topicTarget=topicTail.scopeKey===projectScopeKey ? topicTail.count : 0;
`+shelf);
  source=once(source,'    expanded: settledShelfExpanded,\n    visibleCount: settledVisibleCount,',
    `    expanded: settledShelfExpanded || (input.topicMode && topicTarget>0),
    visibleCount: input.topicMode ? topicTarget : settledVisibleCount,`);
  const showMore='    showMoreSettled: () =>';
  source=once(source,showMore,`    showMoreTopicHistory: () => {
      if (olderSettledShelf.loading) return;
      if (olderSettledShelf.failed) olderSettledShelf.retry();
      if (!olderSettledFailed) setTopicTail({
        scopeKey:projectScopeKey,
        count:Math.min(settledCount,settledThreads.length+THREAD_LIST_SETTLED_PAGE_COUNT),
      });
    },
`+showMore);
  source=once(source,'    showMoreSettled,','    showMoreSettled,\n    showMoreTopicHistory,');
  source=once(source,'  } = useSidebarThreads({','  } = useSidebarThreads({\n    topicMode,');
  source=once(source,'    (settledCount === 0 || scopedProjectGroups.length > 0);',
    '    (settledCount === 0 || (!topicMode && scopedProjectGroups.length > 0));');

  // Scope changes are explicit user choices, including during a pending
  // animation-frame reveal. An external route change still uses the stock resolver.
  for (const anchor of [
    '  const setProjectScopeKeys = useStableCallback((keys: readonly string[]) => {',
    '  const changeEnvironmentFilter = useStableCallback((next: ReadonlySet<EnvironmentId>) => {',
  ]) source=once(source,anchor,anchor+'\n    if (topicMode) routeReveal.pendingKey=null;');

  // Use precisely the same projection for rendering, jumps, traversal and range
  // selection. The hook stays mounted while the native list or search is visible.
  source=once(source,'    orderedThreadKeys: allOrderedThreadKeys,\n    threadByKey,',
    '    orderedThreadKeys: allOrderedThreadKeys,\n    threadByKey: nativeThreadByKey,');
  source=once(source,'toggleGroup, orderedThreadKeys } =','toggleGroup, orderedThreadKeys: nativeThreadKeys } =');
  const afterOutlines='  const pinnedByGroup = pinnedThreadsByGroup(threads);';
  source=once(source,afterOutlines,`  const topicsListed=topicMode && showThreadList;
  const topics=useTopicSidebar({
    shelves:topicsListed ? [["pinned",pinnedThreads],["active",activeThreads],["working",workingThreads],
      ["snoozed",snoozedThreads],["settled",settledThreads]] : [],
    getKey:threadShellKey, selected:routeRowThreadKey, openRef:topicsListed ? routeThreadRef : null,
    busy:isThreadWorking,
  });
  const orderedThreadKeys=topicsListed ? topics.orderedThreadKeys : nativeThreadKeys;
  const threadByKey=topicsListed ? topics.threadByKey : nativeThreadByKey;
  // A topic filter or an explicit fold can intentionally hide the current row.
  // Only settle an already loaded row. A shell still in flight must still reveal.
  useLayoutEffect(()=>{
    if (topics.hiddenCurrent && routeReveal.pendingKey===routeRowThreadKey) routeReveal.pendingKey=null;
  },[topics.hiddenCurrent,routeReveal,routeRowThreadKey]);
`+afterOutlines);
  source=once(source,'  const listedDraftIds = showThreadList ? draftIds : EMPTY_DRAFT_IDS;',
    '  const listedDraftIds = showThreadList && !topicMode ? draftIds : EMPTY_DRAFT_IDS;');
  source=once(source,switchAfter,switchAfter+`
            {isElectron && !isMobile && showThreadList ? (
              <TopicSwitch topics={topicMode} change={chooseTopicMode} listRef={listModeButton}/>
            ) : null}`);
  source=once(source,beforeList,`          {topicsListed && !showEmptyState ? (
            <TopicSidebarView topics={topics} revealRef={revealActiveRow}
              jumpLabels={showJumpHints ? jumpLabelByKey : null}
              navigate={(thread,event)=>{
                const ref=scopeThreadRef(thread.environmentId,thread.id);
                if (event) handleThreadClickStable(event,ref);
                else void navigateToThread(ref);
              }}
              selectionMenu={event=>{
                event.preventDefault();
                void handleMultiSelectContextMenu({x:event.clientX,y:event.clientY},contextMenuSourceOf(event));
              }}
              onList={()=>{chooseTopicMode(false);listModeButton.current?.focus({preventScroll:true});}}
              drafts={draftIds.length} older={olderSettledShelf.unloadedCount(visibleThreads)}
              loading={olderSettledShelf.loading} failed={olderSettledFailed}
              onLoadMore={showMoreTopicHistory}
            />
          ) : showThreadList ? (
            <DndContext`);
  return source;
}

export function managedRefs(plan) {
  if (!plan) return [];
  if (plan.version!==1 || !Array.isArray(plan.entries)) throw Error("Unsupported group plan");
  const refs=new Map();
  for(const {group} of plan.entries) {
    if(!group || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(group.id) ||
       typeof group.name!=="string" || !group.name.trim() || group.name.length>80 ||
       (refs.has(group.id) && refs.get(group.id).name!==group.name)) throw Error("Invalid group reference");
    refs.set(group.id,{id:group.id,name:group.name});
  }
  return [...refs.values()];
}

const upstream="54edf6af83e72fefa86c2977afdd762b9075101c";
const desktopFiles=["TopicSidebar.tsx","TopicBrowser.tsx","topic-view.css","topic-view.d.ts","topic-index.d.ts","topic-view.js"];
const coreFiles=["topics.js","topic-index.js"];
const managedFiles=[...desktopFiles,...coreFiles,"managed-topics.ts"];
const manifestText=value=>JSON.stringify(value,null,2)+"\n";
const stat=file=>lstatSync(file,{throwIfNoEntry:false});

function digest(file) {
  const entry=stat(file);
  if(!entry) return null;
  if(!entry.isFile()) throw Error("Not a regular staging file: "+file);
  return hash(readFileSync(file));
}

function checkDirectory(dir,allowed) {
  const entry=stat(dir);
  if(!entry) return false;
  if(!entry.isDirectory()) throw Error("Not a regular staging directory: "+dir);
  for(const name of readdirSync(dir)) if(!allowed.includes(name))
    throw Error("Unmanaged staging file: "+name);
  return true;
}

function validateManifest(value) {
  const sha=s=>typeof s==="string" && /^[a-f0-9]{64}$/.test(s);
  if(!value || value.upstream!==upstream || value.base!==baseline || !sha(value.sidebar) ||
     !Number.isSafeInteger(value.managed) || value.managed<0 || !value.files ||
     Object.keys(value.files).length!==managedFiles.length ||
     !managedFiles.every(name=>Object.hasOwn(value.files,name) && sha(value.files[name])))
    throw Error("Invalid or incomplete staging manifest");
  return value;
}

// Keep the pristine source outside the served assets. Publish a complete write-ahead
// journal first. Each rename consumes one staged file, so a restart can distinguish
// old destinations from already committed ones, even if the plugin has since changed.
export function prepare(staging,plan) {
  const root=realpathSync(resolve(staging));
  const parent=join(root,"apps/web/src/components");
  const target=join(parent,"Sidebar.tsx"), dir=join(parent,"topic-sidebar");
  const stamp=join(root,".topic-sidebar-install.json");
  const original=join(root,".topic-sidebar-original.txt");
  const pending=join(root,".topic-sidebar-pending");
  const refs=managedRefs(plan);
  if(realpathSync(target)!==target || JSON.parse(read(join(root,"package.json"))).name!=="@t3tools/monorepo")
    throw Error("Pass an isolated T3 release source directory.");

  const installed=()=>{
    const previous=digest(stamp)===null ? null : validateManifest(JSON.parse(read(stamp)));
    if(digest(target)!==(previous?.sidebar ?? baseline)) throw Error("Sidebar changed since preparation");
    if(checkDirectory(dir,managedFiles)!==!!previous || digest(original)!==(previous ? baseline : null))
      throw Error("Conflicting staging files");
    if(previous) for(const name of managedFiles) {
      if(digest(join(dir,name))!==previous.files[name]) throw Error("An existing staged plugin file changed: "+name);
    }
    return previous;
  };

  const finish=()=>{
    const journal=join(pending,"journal.json");
    if(!stat(journal) && readdirSync(pending).length===0) {
      // Interrupted after removing the journal, immediately before rmdir.
      if(!installed()) throw Error("Missing preparation journal");
      rmdirSync(pending);
      return;
    }
    if(!digest(journal)) throw Error("Missing preparation journal");
    const {before,after}=JSON.parse(read(journal));
    if(before!==null) validateManifest(before);
    validateManifest(after);
    if(before && digest(original)!==baseline) throw Error("Original sidebar changed");
    const hasDir=checkDirectory(dir,managedFiles);
    // Existing manifests may have different whitespace or key order. Compare
    // their parsed ownership claims before consuming a still-pending stamp.
    const oldStamp=before && stat(join(pending,"stamp")) ? digest(stamp) : null;
    if(before && stat(join(pending,"stamp")) &&
       (!oldStamp || !isDeepStrictEqual(JSON.parse(read(stamp)),before)))
      throw Error("Existing installation manifest changed");
    const writes=[
      ...(!before ? [["original",original,null,baseline]] : []),
      ...managedFiles.map(name=>[name,join(dir,name),before?.files[name]??null,after.files[name]]),
      ["sidebar",target,before?.sidebar??baseline,after.sidebar],
      ["stamp",stamp,oldStamp,hash(manifestText(after))],
    ];
    checkDirectory(pending,["journal.json",...writes.map(([name])=>name)]);
    // Check the entire ownership boundary before continuing a single write.
    const remaining=[];
    for(const [name,destination,oldHash,newHash] of writes) {
      const source=join(pending,name);
      const staged=digest(source);
      if((staged!==null && staged!==newHash) || digest(destination)!==(staged===null ? newHash : oldHash))
        throw Error("Conflicting pending preparation: "+name);
      if(staged!==null) remaining.push([source,destination]);
    }
    if(!hasDir) mkdirSync(dir,{mode:0o700});
    for(const [source,destination] of remaining) renameSync(source,destination);
    if(!isDeepStrictEqual(installed(),after)) throw Error("Bad preparation readback");
    unlinkSync(journal);
    rmdirSync(pending);
  };

  if(stat(pending)) {
    if(!stat(pending).isDirectory()) throw Error("Invalid preparation journal directory");
    finish();
  }
  const previous=installed();
  const stock=read(previous?original:target);
  const changed=withTopics(stock);
  const files={};
  for(const f of desktopFiles)
    files[f]=read(join(plugin,"desktop",f)).replace('from "../src/core/topic-index.js"','from "./topic-index.js"');
  // Preserve T3's sole connector in list view, even without an optional theme.
  files["topic-view.css"]+="\n"+read(join(plugin,"desktop","topic-sidebar.css"));
  for(const f of coreFiles) files[f]=read(join(plugin,"src/core",f));
  files["managed-topics.ts"]="export const managedTopics = "+JSON.stringify(refs)+" as const;\n";
  const result={upstream,base:baseline,sidebar:hash(changed),managed:refs.length,
    files:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,hash(v)]))};
  if(isDeepStrictEqual(previous,result)) return result;

  const scratch=mkdtempSync(join(root,".topic-sidebar-build-"));
  const staged={...files,sidebar:changed,stamp:manifestText(result),
    "journal.json":JSON.stringify({before:previous,after:result})};
  if(!previous) staged.original=stock;
  try {
    for(const [name,data] of Object.entries(staged))
      writeFileSync(join(scratch,name),data,{flag:"wx",mode:0o600});
    renameSync(scratch,pending);
  } catch(error) {
    // Only temporary files created by this invocation are eligible for cleanup.
    for(const name of Object.keys(staged)) if(stat(join(scratch,name))) unlinkSync(join(scratch,name));
    rmdirSync(scratch);
    throw error;
  }
  finish();
  return result;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(!process.argv[2] || process.argv.length>4) throw Error("Usage: node scripts/prepare-desktop.mjs RELEASE_SOURCE [native-group-plan.json]");
  const r=prepare(process.argv[2],process.argv[3]?JSON.parse(read(process.argv[3])):undefined);
  console.log(JSON.stringify({base:r.base,sidebar:r.sidebar,files:Object.keys(r.files).length,managed:r.managed}));
}
