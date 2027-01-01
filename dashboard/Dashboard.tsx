import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {LayoutDashboard,ChevronRight,X} from "lucide-react";
import {useRouter} from "@tanstack/react-router";
import {scopeThreadRef} from "@t3tools/client-runtime/environment";
import {buildThreadRouteParams} from "~/threadRoutes";
import {useAtomCommand} from "~/state/use-atom-command";
import {createEnvironmentRpcCommand} from "@t3tools/client-runtime/state/runtime";
import {ORCHESTRATION_V2_WS_METHODS} from "@t3tools/contracts/orchestrationV2";
import {connectionAtomRuntime} from "~/connection/runtime";
import {approvalQuota,inventory,projectKey,projectProviders,messageWindow,liveReply,publicProgress,publicThread,snapshot,threadKey} from "./data";
import {deliveryGuard,deliveryKey} from "./delivery";
import {hasSettledDelegatedChild} from "@t3tools/client-runtime/state/thread-subagents";
import {wantedOlderSettledPages} from "@t3tools/client-runtime/state/threads";
import {familySession} from "./families";
import {completionSession} from "./completion";
import {appAtomRegistry} from "~/rpc/atomRegistry";
import {environmentThreadDetails} from "~/state/threads";
import {readEnvironment} from "~/state/environments";
import {readUnloadedThreadCount,useOlderSettledShelf} from "~/state/olderSettledShelf";
import {prepareOrder,type Review} from "./command";
import {useDispatch,previewTarget} from "./useDispatch";
import {dashboardTemplate} from "./embedded";
import {mountSurface} from "./transport.js";
import {NativeTranscript,type NativeReading} from "./NativeTranscript";
import {NativeComposer,type NativeComposerProps} from "./NativeComposer";
import "./host.css";

type Params=Record<string,unknown>;
type CheckedReview=Review & ReturnType<typeof reviewContext> & {targetSettings:Awaited<ReturnType<typeof previewTarget>>};
type Confirmation={review:CheckedReview;resolve:(ok:boolean)=>void};
const projection=createEnvironmentRpcCommand(connectionAtomRuntime,{
  label:"dashboard:latest-visible-messages",
  tag:ORCHESTRATION_V2_WS_METHODS.getThreadProjection
});


const deliveries=deliveryGuard(()=>window.sessionStorage);

function reviewContext({order}:Review) {
  const {project,thread}=order;
  const providerId=thread?.modelSelection.instanceId??order.model?.provider;
  const slug=thread?.modelSelection.model??order.model?.model;
  const provider=projectProviders(project,thread?.worktreePath??project.workspaceRoot)
    .find(p=>p.instanceId===providerId);
  if(!provider || !slug) throw Error("선택한 모델의 제공자를 확인할 수 없습니다.");
  const label=readEnvironment(project.environmentId)?.label;
  const environment=label && !/(@|:\/\/)/.test(label) && label!==project.environmentId?
    label.slice(0,72)+" · "+project.environmentId : String(project.environmentId);
  const identity=JSON.stringify([environment,project.id,thread?.id,provider.instanceId,slug]);
  const {warning}=approvalQuota(provider,slug);
  return {identity,environment,warning,providerId:provider.instanceId,slug};
}

type Project = ReturnType<typeof inventory>["projects"][number];
type OlderRequest={projects:Project[];page:number};
type ShelfInfo={loading:boolean;failed:boolean;exhausted:boolean};

function nextPages(shelf:ReturnType<typeof useOlderSettledShelf>) {
  // The host excludes failed environments from its frontier. Retry those and
  // let a healthy environment advance on the same click.
  if(shelf.failed) shelf.retry();
  return wantedOlderSettledPages({requested:shelf.pages,environments:shelf.environments,
    listedCount:0,visibleCount:1});
}

function olderCounts({projects,rows}:ReturnType<typeof inventory>) {
  const byProject=new Map<string,typeof rows>();
  for(const t of rows) {
    const k=JSON.stringify([t.environmentId,t.projectId]);
    const list=byProject.get(k)??[];
    list.push(t);
    byProject.set(k,list);
  }
  const olderByProject=Object.fromEntries(projects.map(p=>{
    const members=byProject.get(JSON.stringify([p.environmentId,p.id]))??[];
    return [projectKey(p),readUnloadedThreadCount([p],members)];
  }));
  // Counts may lag a move. Clamp in each project before summing.
  return {olderByProject,olderCount:Object.values(olderByProject).reduce((sum,n)=>sum+n,0)};
}

// An explicit "more" request advances the native shelf by one frontier. Keep the
// earlier pages mounted for the lifetime of the dashboard, including after filtering.
function HistoryPages({request,report}:{request:OlderRequest;report:(state:ShelfInfo)=>void}) {
  const scopes=[...new Set(request.projects.map(p=>p.environmentId))].map(environmentId=>({
    environmentId,projectIds:request.projects.filter(p=>p.environmentId===environmentId).map(p=>p.id),
  }));
  const shelf=useOlderSettledShelf({scopes,expanded:true,visibleCount:1});
  const seen=useRef(0);
  const applied=useRef(shelf.pages);
  useEffect(()=>{
    if(seen.current<request.page && !shelf.loading) {
      seen.current=request.page;
      const wanted=nextPages(shelf);
      if(wanted===shelf.pages) {
        report({loading:false,failed:shelf.failed,exhausted:!shelf.failed});
        return;
      }
      applied.current=wanted;
      shelf.grow(wanted);
      return;
    }
    if(applied.current===shelf.pages) report({loading:shelf.loading,failed:shelf.failed,exhausted:false});
  },[request.page,shelf.pages,shelf.environments,shelf.loading,shelf.failed]);
  return null;
}

function Workspace({onDismiss}:{onDismiss:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const frame=useRef<HTMLDivElement>(null);
  const surface=useRef<ReturnType<typeof mountSurface>|null>(null);
  const lifetime=useRef(new AbortController());
  const [reading,setReading]=useState<NativeReading|null>(null);
  const [composer,setComposer]=useState<NativeComposerProps|null>(null);
  const pending=useRef<Confirmation|null>(null);
  const writing=useRef(false);
  const alive=useRef(true);
  const families=useRef(familySession());
  const completions=useRef(completionSession());
  const [olderRequests,setOlderRequests]=useState(new Map<string,OlderRequest>());
  const shelfInfo=useRef(new Map<string,ShelfInfo>());
  function reportShelf(key:string,info:ShelfInfo) {
    const prev=shelfInfo.current.get(key);
    if(prev?.loading===info.loading && prev?.failed===info.failed && prev?.exhausted===info.exhausted) return;
    shelfInfo.current.set(key,info);
    if(!info.loading && alive.current) surface.current?.refresh();
  }
  const [review,setReview]=useState<CheckedReview|null>(null);
  const [sending,setSending]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [blocked,setBlocked]=useState(false);
  const router=useRouter();
  const dispatch=useDispatch();
  const transcript=useAtomCommand(projection,{reportFailure:false});
  const submitted=useRef<HTMLButtonElement>(null);

  function answer(ok:boolean) {
    const active=pending.current;
    pending.current=null;
    active?.resolve(ok);
    setReview(null);
    if(!ok) requestAnimationFrame(()=>{
      frame.current?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus({preventScroll:true});
    });
  }
  function dismiss() {
    if(pending.current) {answer(false);return;}
    if(!writing.current) onDismiss();
  }
  useEffect(()=>{
    const modal=dialog.current;
    alive.current=true;
    if(modal && !modal.open) modal.showModal();
    const session=new AbortController();
    lifetime.current=session;
    try {
      if(!frame.current) throw Error("대시보드 영역이 없습니다.");
      surface.current=mountSurface(frame.current,dashboardTemplate.markup,dashboardTemplate.style,{
        call:handle,history:setReading,composer:setComposer,
      });
      setLoaded(true);
      setBlocked(false);
    } catch {
      setLoaded(false);
      setBlocked(true);
    }
    return ()=>{
      alive.current=false;
      pending.current?.resolve(false);
      pending.current=null;
      families.current.dispose();
      session.abort();
      surface.current?.dispose();
      surface.current=null;
      modal?.close();
    };
  },[]);
  useEffect(()=>{if(review) submitted.current?.focus();},[review]);

  async function run(params:Params) {
    if(writing.current) throw Error("앞선 요청을 확인하고 있습니다.");
    writing.current=true;
    try {
      const prepared=prepareOrder(params);
      const key=await deliveryKey(prepared.order);
      const pendingResult=deliveries.pending(key);
      if(pendingResult) return pendingResult;
      const targetSettings=await previewTarget(prepared.order);
      if(!alive.current) throw Error("대시보드가 닫혔습니다.");
      const candidate={...prepared,targetSettings,...reviewContext(prepared)};
      const created=Date.now();
      const approved=await new Promise<boolean>(resolve=>{
        pending.current={review:candidate,resolve};setReview(candidate);
      });
      if(!alive.current) throw Error("대시보드가 닫혔습니다.");
      if(!approved) return {state:"cancelled"};
      if(Date.now()-created>180000) throw Error("확인 시간이 지났습니다. 대상을 다시 확인해 주세요.");
      const live=prepareOrder(params);
      const context=reviewContext(live);
      if(live.fingerprint!==candidate.fingerprint || context.identity!==candidate.identity ||
          context.warning!==candidate.warning || live.order.message!==candidate.order.message)
        throw Error("확인하는 동안 대상이나 사용 한도가 바뀌었습니다. 다시 확인하세요.");
      setSending(true);
      const requestId=live.order.requestId;
      deliveries.record(key,requestId,live.order.thread?threadKey(live.order.thread):"");
      try {
        // Dispatch resolves the official project settings once more and compares
        // the exact key that the user saw. Its result is already environment-scoped.
        const result=await dispatch(live.order,candidate.targetSettings.key);
        if(result.state==="unknown") deliveries.record(key,requestId,result.threadId);
        else deliveries.forget(key,requestId);
        return {...result,requestId};
      } catch(error) {
        // useDispatch returns "unknown" after an uncertain write. Only definite
        // rejections and failures before the write are thrown.
        deliveries.forget(key,requestId);
        throw error;
      }
    } finally {
      writing.current=false;
      if(alive.current) setSending(false);
    }
  }

  async function handle(method:string,params:Params) {
    if(!alive.current) throw Error("대시보드가 닫혔습니다.");
    if(method==="snapshot") {
      const list=inventory();
      const data=snapshot(list);
      const {rows}=list;
      const scope=typeof params.projectId==="string"?params.projectId:"";
      completions.current.sync(data.threads,list.liveThreads,scope,async (target,field,signal)=>{
        const result=await transcript({environmentId:target.environmentId,input:{
          threadId:target.id,fields:[field],acceptPrunedOffWindowMessages:true,omitCheckpointFiles:true
        }},{signal});
        if(result._tag!=="Success") throw Error("이전 작업의 종료 상태를 확인하지 못했습니다.");
        return result.value;
      },lifetime.current.signal,()=>surface.current?.refresh());
      const selected=shelfInfo.current.get(scope);
      const target=typeof params.threadId==="string" ? list.liveThreads.get(params.threadId) : null;
      const selectedContext=target ? {key:threadKey(target),projectId:target.projectId,
        cwd:target.worktreePath??list.liveProjects.get(publicThread(target).projectId)?.workspaceRoot??""} : null;
      return {...data,...olderCounts(list),selectedContext,olderLoading:selected?.loading,olderFailed:selected?.failed,
        olderExhausted:selected?.exhausted,familyRemaining:families.current.summary(rows)};
    }
    if(method==="families" || method==="older") {
      const {projects,rows,liveProjects}=inventory();
      const scope=typeof params.projectId==="string"?params.projectId:"";
      if(scope && !liveProjects.has(scope)) throw Error("선택한 프로젝트가 현재 목록에 없습니다.");
      if(method==="families") return families.current.next(rows,scope,lifetime.current.signal);
      const chosen=scope ? projects.filter(p=>projectKey(p)===scope) : projects;
      if(!chosen.length) throw Error("이전 대화를 확인할 프로젝트가 없습니다.");
      if(shelfInfo.current.get(scope)?.loading) return {loading:true};
      shelfInfo.current.set(scope,{loading:true,failed:false,exhausted:false});
      setOlderRequests(previous=>{
        const next=new Map(previous);
        next.set(scope,{projects:chosen,page:(previous.get(scope)?.page??0)+1});
        return next;
      });
      return {loading:true};
    }
    if(method==="reconcile") {
      if(writing.current) throw Error("실행 결과를 확인하는 중입니다.");
      return deliveries.reconcile(params.requestId,params.threadId);
    }
    if(method==="dispatch") return run(params);
    if(method==="close") {dismiss();return {closed:true};}
    if(method!=="open" && method!=="detail") throw Error("지원하지 않는 요청입니다.");
    const key=typeof params.threadId==="string"?params.threadId:"";
    const t=inventory().liveThreads.get(key);
    if(!t) throw Error("대화를 찾지 못했습니다. 목록을 새로고침하세요.");
    if(method==="open") {
      if(writing.current) throw Error("명령 확인을 먼저 마쳐 주세요.");
      await router.navigate({to:"/$environmentId/$threadId",params:buildThreadRouteParams(scopeThreadRef(t.environmentId,t.id))});
      if(alive.current) onDismiss();
      return {opened:true};
    }
    const session=lifetime.current.signal;
    const signal=AbortSignal.any([session,AbortSignal.timeout(15000)]);
    // The selected native transcript mounts T3's own thread history. Prefer its
    // merged pages and live messages. An initial read can precede that subscription.
    const ref=scopeThreadRef(t.environmentId,t.id);
    const loadedThread=appAtomRegistry.get(environmentThreadDetails.statusAtom(ref))==="live"
      ? appAtomRegistry.get(environmentThreadDetails.threadAtom(ref)) : null;
    const native=loadedThread?.environmentId===t.environmentId && loadedThread.projection.thread.id===t.id
      ? loadedThread.projection : null;
    const result=native ? {_tag:"Success" as const,value:native} : await transcript({environmentId:t.environmentId,input:{
      threadId:t.id,acceptPrunedOffWindowMessages:true,omitCheckpointFiles:true
    }},{signal});
    signal.throwIfAborted();
    if(result._tag!=="Success" || result.value.thread.id!==t.id) throw Error("대화를 불러오지 못했습니다. 원본에서 확인할 수 있습니다.");
    let familyChanged=false, familyWarning="";
    // The default T3 shell may omit finished delegates. Mount just this
    // selected family so normal visibility and moved-copy filters still apply.
    if(alive.current && hasSettledDelegatedChild(result.value)) {
      const before=inventory().liveThreads;
      const loaded=await families.current.read(t,session).catch(()=>false);
      session.throwIfAborted();
      if(!loaded) familyWarning="완료한 하위 작업 일부를 불러오지 못했습니다. 원본 대화에서 확인하세요.";
      const after=inventory().liveThreads;
      familyChanged=before.size!==after.size || [...after.keys()].some(id=>!before.has(id));
    }
    const current=inventory().liveThreads.get(key);
    if(!current) throw Error("이 대화는 현재 목록에 없습니다.");
    const data=publicThread(current);
    return {threadId:key,title:data.title,status:data.status,model:data.model,native:!!native,familyChanged,familyWarning,
      progress:publicProgress(result.value,current.source?.activeRunId??current.source?.latestRunId),
      ...messageWindow(result.value,params.limit,current.source?.activeRunId),
      streaming:liveReply(result.value,current.source?.activeRunId??current.source?.latestRunId),
      threadRef:scopeThreadRef(current.environmentId,current.id),projectId:current.projectId,
      cwd:current.worktreePath??inventory().liveProjects.get(data.projectId)?.workspaceRoot??"",
      pendingTasks:data.pendingTasks,link:data.link};
  }

  return createPortal(<dialog ref={dialog} lang="ko" aria-label="T3 작업 대시보드" className="t3desk-dialog"
      onKeyDown={event=>event.stopPropagation()}
      onCancel={event=>{
        event.preventDefault();
        if(loaded && surface.current && !pending.current && !writing.current) surface.current.close();
        else dismiss();
      }}>
    {[...olderRequests].map(([key,request])=><HistoryPages key={JSON.stringify([key,...request.projects.map(projectKey).sort()])} request={request} report={info=>reportShelf(key,info)}/>)}
    <div ref={frame} className="t3desk-frame" inert={!!review || sending}>
      {reading && <div slot="history" key={reading.threadId} className="td-transcript-slot">
        <NativeTranscript reading={reading}/>
      </div>}
      {composer && <div slot="composer" key={composer.draftKey} className="td-compose-slot">
        <NativeComposer {...composer}/>
      </div>}
    </div>
    {!loaded && blocked && <div className="t3desk-fallback" role="alert">
      <span>대시보드에 연결하지 못했습니다.</span>
      <button type="button" onClick={dismiss}>기존 대화로 돌아가기</button>
    </div>}
    {review && <div className="t3desk-veil">
      <section role="alertdialog" aria-modal="true" aria-labelledby="t3desk-confirm-title" className="t3desk-confirm">
        <h2 id="t3desk-confirm-title">{review.action}</h2>
        <dl>
          <dt>실행 환경</dt><dd>{review.environment}</dd>
          <dt>프로젝트</dt><dd>{review.order.project.title}<small>{review.order.project.id}</small></dd>
          <dt>대화</dt><dd>{review.target}{review.order.thread && <small>{review.order.thread.id}</small>}</dd>
          <dt>모델</dt><dd>{review.model}<small>{review.providerId} · {review.slug}</small></dd>
          <dt>작업 위치</dt><dd>{review.targetSettings.workingDirectory}{review.targetSettings.branch?" · "+review.targetSettings.branch:""}</dd>
          <dt>실행 권한</dt><dd>{review.targetSettings.runtimeMode} · {review.targetSettings.interactionMode}</dd>
          {review.limit!==null && <><dt>동시 작업</dt><dd>총괄에게 최대 {review.limit}개로 지시</dd></>}
        </dl>
        <pre tabIndex={0}>{review.original}</pre>
        {review.warning && <p role="alert">{review.warning}</p>}
        {review.order.mode==="reply" && <p>진행 중인 작업이 있으면 대기열에 추가합니다. T3는 실제 실행을 시작할 때 해당 대화에 설정된 권한을 적용합니다.</p>}
        {review.limit!==null && <details><summary>총괄에게 함께 전달할 지침 보기</summary>
          <pre tabIndex={0}>{review.order.message.slice(0,-review.original.length).trimEnd()}</pre></details>}
        <footer>
          <button type="button" ref={submitted} onClick={()=>answer(false)}>취소</button>
          <button type="button" className="t3desk-go" onClick={()=>answer(true)}>{review.order.mode==="reply"?"보내기":"작업 시작"}</button>
        </footer>
      </section>
    </div>}
    {sending && <div className="t3desk-veil"><span role="status">T3에서 실행 결과를 확인하는 중입니다…</span></div>}
    {!loaded && !blocked && <button type="button" className="t3desk-exit" onClick={dismiss} aria-label="닫기"><X size={16}/></button>}
  </dialog>,document.body);
}

export function DashboardLauncher() {
  const [shown,setShown]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  return <>
    <button type="button" className="t3desk-launch" ref={trigger} aria-haspopup="dialog" aria-expanded={shown}
      onClick={()=>setShown(true)}><LayoutDashboard aria-hidden size={15}/><span>작업 대시보드</span><ChevronRight aria-hidden size={13}/></button>
    {shown && <Workspace onDismiss={()=>{setShown(false);requestAnimationFrame(()=>trigger.current?.focus());}}/>}
  </>;
}
