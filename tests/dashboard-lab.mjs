// Render the delivered dashboard, T3 Markdown parser, composer and native CSS offline.
// Data, navigation, command submission and editor peripherals are local test doubles.
import {createRequire} from "node:module";
import {mkdirSync,realpathSync,readFileSync,readdirSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";

export async function compileDashboardLab(source,folder) {
  const web=join(realpathSync(source),"apps/web"),out=resolve(folder);
  const {build}=await import(pathToFileURL(createRequire(join(web,"package.json")).resolve("vite")).href);
  const entry=join(web,"dashboard-fixture.tsx");
  const deps=join(web,"dashboard-mock.ts");
  const fake=`
    import {createContext} from "react";
    export const useClientSettings=f=>f({timestampFormat:"24h"});
    export const useAssistantMessageText=()=>null;
    export const useThreadHistory=()=>({hasMoreHistory:!!window.workspaceQA?.earlier,loading:false,error:null});
    export const useThreadStatus=()=>window.workspaceQA?.earlier?"live":"empty";
    export const threadEnvironment={loadEarlierHistory:"earlier"};
    export const environmentThreadDetails={statusAtom:()=>false,threadAtom:()=>false};
    export const useOlderSettledShelf=()=>({pages:new Map(),loading:false,failed:false,environments:new Map(),grow:()=>{}});
    export const wantedOlderSettledPages=({requested})=>requested;
    export const ContextChip=()=>null,SkillChipPopover=()=>null,skillPopoverDescription=()=>null;
    export const useNativeFileDrag=()=>null,WorkspaceEntryTooltip=()=>null,SavedSecretChip=()=>null;
    export const FileTagChipContent=()=>null,AssistantCitationChip=()=>null,ModelMentionChip=()=>null;
    export const ComposerContextActionsContext=createContext({environmentId:null}),ComposerContextRecordsContext=createContext(new Map());
    export const ComposerContextReferenceChip=()=>null,ComposerCodeBlockNodeView=()=>null;
    export const modelMentionKeysAtom=()=>null,modelMentionKey=(a,b)=>a+":"+b;
    const modelKeys=new Set();export const useAtomValue=()=>modelKeys;
    export const primaryServerKeybindingsAtom=null,isRichTextFormattingShortcut=()=>false;
    export const isThreadNavigationShortcut=()=>false,hasCommandForKeyDown=()=>false;
    export const documentChipKindForFileName=()=>"text",resolveDiffThemeName=()=>"light";
    const now=Date.now();
    const t=(k=0)=>new Date(now-60000*k).toISOString();
    const catalog=[
      ["제품 출시 준비","running","출시 준비","gpt-6.3-astra"],
      ["결제 화면 접근성 점검","waiting","접근성","gemini-4-neon"],
      ["모바일 결제 화면 점검","running","결제","gpt-6.3-astra"],
      ["배포 전 점검표 작성","completed","출시 준비","gpt-6.3-astra"],
      ["사용량 지표 검증","failed","분석","claude-opus-5-6"],
      ["영문 문서 번역","completed","문서 관리","gemini-4-neon"],
      ["모바일 단축키 정리","completed","편집기","gpt-6.3-astra"],
      ["알림 필터 개선안 검토","completed","알림","claude-opus-5-6"],
      ["테스트 보고서 공유 범위","ready","주간 검토","gpt-6.3-astra"],
      ["인쇄 미리보기의 여백과 페이지 나눔 검토","completed","문서 관리","gemini-4-neon"]
    ];
    const projects=[{id:"p1",title:"Studio · 예시",environmentId:"env",workspaceRoot:"/example/studio"},{id:"p2",title:"Lab",environmentId:"env",workspaceRoot:"/example/lab"}];
    export const readProjects=()=>window.workspaceQA.projects;
    export const readEnvironment=id=>({label:id==="env"?"이 Mac":"개발 서버",connection:{phase:"connected"},serverConfig:{environment:{environmentId:id},settings:{providerInstances:{},projectSettingsOverrides:{}}}});
    export const resolveProvidersForCwd=p=>p,resolveReportedProviderEnabled=()=>true,isManagedDriverAllowed=()=>true;
    export const isProviderSnapshotPickerReady=p=>p.status==="ready";
    export const readUnloadedThreadCount=()=>window.workspaceQA.unloaded??0;
    export const exhaustedUsageWindow=p=>p.usageLimits.windows.find(w=>w.usedPercent>=100&&!w.overageAllowed);
    export const hasSettledDelegatedChild=p=>p.thread.id==="t0",threadFamilyRead=()=>"settled";
    export const appAtomRegistry={get:()=>true};
    export const threadFamilies={mount:()=>{window.workspaceQA.mounts++;return ()=>window.workspaceQA.mounts--;},
      familyAtom:()=>null,readWithFamily:async (registry,env,id,read)=>read()};
    const rows=catalog.map(([title,status,group,model],i)=>({
      environmentId:"env",id:"t"+i,title,projectId:i<7?"p1":"p2",status:status==="waiting"?"approval":status,
      archivedAt:null,deletedAt:null,pinnedAt:i===0?t(0):null,group:{id:"g"+i,name:group},lineage:{rootThreadId:[2,3].includes(i)?"t0":"t"+i,parentThreadId:[2,3].includes(i)?"t0":null,relationshipToParent:[2,3].includes(i)?"subagent":null},
      latestRun:{status,runId:"r"+i},modelSelection:{model,instanceId:model.startsWith("gpt")?"codex":model.startsWith("gemini")?"antigravity":"claudeAgent"},
      pendingBackgroundTasks:i===0?[{kind:"subagent",description:"모바일 결제 화면 검토",childThreadId:"t2"},{kind:"command",description:"회귀 시험"}]:[],
      settledOverride:i>5?"settled":"active",settledAt:i>5?t(2):null,createdAt:t(130+i),updatedAt:t(i*4),itemCount:10+i
    }));
    window.workspaceQA={orders:[],opened:[],rows,projects,detail:0,mounts:0,used:37,unknown:false};
    export const readVisibleThreadShells=()=>window.workspaceQA.rows.filter(r=>!r.hidden && (r.id!=="t3" || window.workspaceQA.mounts>0));
    export const readEnvironmentProviders=()=>[
      ["codex","Codex","gpt-6.3-astra",window.workspaceQA.used],["claudeAgent","Claude","claude-opus-5-6",16],
      ["antigravity","Gemini","gemini-4-neon",61],["cursor","Cursor","cursor-auto",null]
    ].map(([id,displayName,slug,used])=>({instanceId:id,driver:id,displayName,enabled:true,installed:true,status:"ready",auth:{status:"authenticated"},
      usageLimits:{checkedAt:t(0),windows:used===null?[]:[{id:"primary",kind:"weekly",label:"주간 한도",usedPercent:used,resetsAt:t(-4400)}]},
      models:[{slug,name:slug,capabilities:{optionDescriptors:[{id:"reasoningEffort",type:"select",options:[{id:"persistent"}]}]}}]
    }));
    export const resolveThreadListStatus=t=>t.status;
    export const scopeThreadRef=(environmentId,threadId)=>({environmentId,threadId}), scopedThreadKey=r=>r.environmentId+":"+r.threadId;
    export const scopeProjectRef=(environmentId,projectId)=>({environmentId,projectId}), scopedProjectKey=r=>r.environmentId+":"+r.projectId;
    export const remainingPercent=w=>100-w.usedPercent;
    export const formatIso=v=>v, toEpochMillis=v=>Date.parse(v);
    export const ORCHESTRATION_V2_WS_METHODS={getThreadProjection:"read"};
    export const connectionAtomRuntime={};
    export const createEnvironmentRpcCommand=()=>null;
    export const useRouter=()=>({navigate:async p=>window.workspaceQA.opened.push(p.params)});
    export const buildThreadRouteParams=r=>r;
    export const useAtomCommand=(command)=>async({input})=>{
      if(command==="earlier") {
        window.workspaceQA.pages=(window.workspaceQA.pages||0)+1;
        window.workspaceQA.earlier=false;
        return {_tag:"Success",value:true};
      }
      if(input.fields && window.workspaceQA.checkHistory) return window.workspaceQA.checkHistory(input);
      window.workspaceQA.detail++;
      const row=rows.find(t=>t.id===input.threadId);
      const list=[["user_message","출시 전에 남은 일을 알려줘. 결제 화면 점검은 어디까지 됐어?"],
        ["assistant_message",row.id==="t0" ? "배포 전 점검표를 완성했고 **모바일 결제 화면**을 확인하고 있습니다.\\n\\n| 작업 | 진행 상황 |\\n| --- | --- |\\n| 배포 전 점검표 | 12개 항목 검토 완료 |\\n| 모바일 결제 | 작은 화면에서 버튼 위치 확인 중 |\\n\\n두 작업을 마치면 출시 여부를 결정할 수 있도록 결과를 정리하겠습니다." :
          "## 확인 결과\\n\\n- 키보드 이동 순서를 확인했습니다.\\n- 모든 버튼에 이름이 있습니다.\\n\\n다음 배포에 반영할 수 있습니다."],
        ["assistant_message","SHOULD_NOT_BE_IN_UI"],["reasoning","SHOULD_NOT_BE_IN_UI"]];
      if(window.workspaceQA.pages) list.unshift(["user_message","이전 구간에 있던 요청입니다."]);
      return {_tag:"Success",value:{thread:row,visibleTurnItems:list.map(([type,text])=>({visibility:"local",item:{type,text,createdBy:type==="user_message"?"user":"agent",creationSource:"web",status:"completed",streaming:false,phase:text==="SHOULD_NOT_BE_IN_UI"?"commentary":"final_answer",updatedAt:t(1)}}))}};
    };
    export const previewTarget=async p=>({key:"local",workingDirectory:p.project.workspaceRoot,runtimeMode:"approval-required",interactionMode:"default",branch:"main"});
    export const useDispatch=()=>async (p,key)=>{
      if(key!=="local") throw Error("missing confirmation");
      window.workspaceQA.orders.push({mode:p.mode,limit:p.message.includes("최대 2개"),model:p.model?.model,threadId:p.thread?.id});
      const threadId=p.project.environmentId+":"+(p.thread?.id??"t0");
      if(window.workspaceQA.unknown) return {threadId,link:null,state:"unknown",message:"대상 대화를 확인하세요."};
      if(window.workspaceQA.recorded) return {threadId,link:null,state:"recorded",message:"실행 정보 미보고"};
      return {threadId,link:null,state:p.thread?"sent":"started",message:"요청을 확인했습니다."};
    };
  `;
  const mount=`
    import {StrictMode} from "react";
    import {initializeGT} from "gt-react";
    initializeGT({defaultLocale:"en"});
    import {createRoot} from "react-dom/client";
    import {DashboardLauncher} from "./src/components/t3-dashboard/Dashboard.tsx";
    import {SharedTooltipProvider} from "./src/components/ui/shared-tooltip";
    const report=(error,info)=>{window.workspaceQA.issue=String(error)+" "+info.componentStack?.slice(0,600);};
    createRoot(document.getElementById("root"),{onUncaughtError:report,onCaughtError:report})
      .render(<StrictMode><SharedTooltipProvider><DashboardLauncher/></SharedTooltipProvider></StrictMode>);
  `;
  const markdown=join(web,"dashboard-markdown.tsx");
  const render=`
    import {createMarkdownRenderer} from "./src/components/chat/markdownRenderer";
    export default function Text({text,className,lineBreaks,extensions}) {
      const renderer=createMarkdownRenderer({markdown:{math:false,escapeHtml:true,insights:true,
        extensions:extensions||{},breaks:lineBreaks},components:{},urlTransform:()=>""});
      return <div className={"chat-markdown text-sm leading-relaxed w-full min-w-0 "+(className||"")}>
        {renderer.element(renderer.parse(text))}
      </div>;
    }
  `;
  const replacements=new Set(["@tanstack/react-router","@t3tools/client-runtime/environment","@t3tools/client-runtime/state/runtime",
    "@t3tools/client-runtime/state/thread-status","@t3tools/contracts/orchestrationV2","@t3tools/shared/usageLimits","effect/DateTime",
    "@t3tools/client-runtime/state/thread-subagents","@t3tools/client-runtime/state/threads","~/rpc/atomRegistry","~/state/threads","~/state/olderSettledShelf",
    "@t3tools/contracts/settings","@t3tools/client-runtime/providerSkills","@t3tools/contracts/managedPolicy","@t3tools/client-runtime/state/provider-instance-display",
    "~/hooks/useSettings","~/threadRoutes","~/state/use-atom-command","~/state/environments","~/state/entities","~/connection/runtime","./useDispatch"]);
  const peripherals=new Set(["../useNativeFileDrag","~/pierre-icons","@effect/atom-react","~/lib/diffRendering",
    "~/keybindings","~/rpc/atomRegistry","~/state/server","~/shortcuts/dispatcher","./chat/WorkspaceEntryIcon",
    "./chat/SavedSecretChip","./chat/FileTagChip","./chat/SkillInlineText","./chat/AssistantCitationChip",
    "./chat/ModelMentionChip","./ContextChip","./composerContextPresentation","./chat/ComposerCodeBlockNodeView"]);
  const bundle=await build({root:web,configFile:false,logLevel:"error",mode:"production",
    resolve:{tsconfigPaths:true,dedupe:["react","react-dom"],alias:[{find:/^gt-react$/,replacement:"gt-react/testing"}]},
    plugins:[{name:"dashboard-synthetic-boundary",enforce:"pre",resolveId(id,importer="") {
      if (id===entry) return entry;
      if (importer.includes("/t3-dashboard/")) {
        if (id==="~/components/ChatMarkdown") return markdown;
        if (replacements.has(id)) return deps;
      }
      if (importer.endsWith("/ComposerPromptEditorTiptap.tsx") && peripherals.has(id)) return deps;
      return null;
    }, load:id=>id===entry?mount:id===deps?fake:id===markdown?render:null}],
    define:{"process.env.NODE_ENV":JSON.stringify("production")},build:{write:false,minify:true,cssCodeSplit:false,
      lib:{entry,formats:["iife"],name:"T3DashboardFixture"},
      rolldownOptions:{output:{codeSplitting:false}},target:"esnext"}});
  const files=(Array.isArray(bundle)?bundle:[bundle]).flatMap(x=>x.output);
  const css=files.find(x=>x.type==="asset" && x.fileName.endsWith(".css"));
  const js=files.find(x=>x.type==="chunk" && x.isEntry);
  if(!css || !js)throw Error("Missing dashboard fixture assets");
  const assets=join(web,"dist/assets");
  const styles=readdirSync(assets).filter(f=>f.endsWith(".css")).map(f=>readFileSync(join(assets,f),"utf8"));
  const theme=styles.filter(css=>css.includes(".bg-message{") || css.includes(".td-native-compose")).join("\n");
  if(!theme.includes(".sr-only")) throw Error("Missing T3 utilities. Build the desktop frontend first");
  mkdirSync(out,{recursive:true});
  writeFileSync(join(out,"host.js"),js.code);
  writeFileSync(join(out,"host.html"),'<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'wasm-unsafe-eval\';style-src \'unsafe-inline\';font-src data:;img-src data:"><style>'+theme+'body{margin:0;background:#f7f7f1;color:#212529;font:13px/1.5 system-ui}#root{width:284px}*{box-sizing:border-box}'+css.source+'</style></head><body><main id="root"></main><script src="./host.js"></script></body></html>');
  console.log("Synthetic T3 host",js.code.length,css.source.length);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==4) throw Error("Usage: node tests/dashboard-lab.mjs RELEASE_SOURCE OUTPUT_DIR");
  await compileDashboardLab(process.argv[2],process.argv[3]);
}
