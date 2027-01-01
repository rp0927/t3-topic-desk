import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {compileFunction} from "node:vm";
import {stripTypeScriptTypes} from "node:module";
const requestId="21000000-0000-4000-8000-000000000001";
const managerInstructions=readFileSync(new URL("../dashboard/manager.md",import.meta.url),"utf8").trim();

// Supply only T3's state boundary. Run the delivered transforms and validation,
// not a separately reimplemented view model.
function target(name,imports,exports) {
  const source=readFileSync(new URL("../dashboard/"+name+".ts",import.meta.url),"utf8");
  const body=stripTypeScriptTypes(source,{mode:"strip"}).replace(/^import .*;$/gm,"").replace(/^export /gm,"");
  return compileFunction(body+"\nreturn {"+exports.join(",")+"};",Object.keys(imports))(...Object.values(imports));
}

function fixture() {
  const env="machine1",project={id:"p1",environmentId:env,title:"테스트 프로젝트",workspaceRoot:"/example/project"};
  const projects=[project,{...project,environmentId:"machine2"},{...project,id:"gone",archivedAt:"yesterday"}];
  const provider={instanceId:"codex",driver:"codex",enabled:true,installed:true,status:"ready",displayName:"Codex",
    auth:{status:"authenticated",label:"private@invalid.test"},
    models:[{slug:"gpt-6.3-astra",name:"GPT-6.3 Astra",capabilities:{optionDescriptors:[{
      id:"reasoningEffort",type:"select",options:[{id:"persistent"}]
    }]}}],
    usageLimits:{checkedAt:"2027-01-01T00:01:03Z",credentialFingerprint:"private-id",
      windows:[{id:"weekly",kind:"weekly",label:"주간",usedPercent:60},{id:"more",kind:"other",label:"별도",usedPercent:100}]}
  };
  const thread={id:"t1",environmentId:env,projectId:"p1",title:"대화",createdAt:"2026-01-03",updatedAt:"2027-01-01",
    hasPendingApprovals:false,hasPendingUserInput:false,modelSelection:{instanceId:"codex",model:"gpt-6.3-astra"},
    pendingBackgroundTasks:[],lineage:{parentThreadId:null},status:"ready",latestRun:{status:"completed",runId:"run1"}};
  const threads=[thread,{...thread,environmentId:"machine2"},{...thread,id:"archived",archivedAt:"now"},
    {...thread,id:"removed",deletedAt:"now"},{...thread,id:"other",projectId:"gone"}];
  const settings={providerInstances:{},projectSettingsOverrides:{},providerModelPreferences:{}};
  const environment={label:"Studio",connection:{phase:"connected"},
    serverConfig:{environment:{environmentId:env},settings}};
  const environments=new Map([[env,environment]]);
  const accounts=new Map([[env,[provider]]]);
  const deps={
    managerInstructions,
    readVisibleThreadShells:()=>threads.filter(t=>!t.hidden),
    readProjects:()=>projects,
    readEnvironment:id=>environments.get(id)??null,
    readEnvironmentProviders:id=>accounts.get(id),
    resolveProvidersForCwd:(providers,cwd)=>providers.map(p=>{
      const models=p.workspaceSnapshots?.find(s=>s.cwd===cwd)?.models;
      return models?{...p,models}:p;
    }),
    resolveReportedProviderEnabled:(config,projectId,p)=>
      config.projectSettingsOverrides[projectId]?.providerInstances?.[p.instanceId]?.enabled ??
      config.providerInstances[p.instanceId]?.enabled ?? true,
    isManagedDriverAllowed:(policy,driver)=>policy?.limits?.providers?.allowedDrivers?.includes(driver)??true,
    isProviderSnapshotPickerReady:p=>p.status==="ready" || p.pickerReady===true,
    resolveThreadListStatus:t=>t.status,
    scopeThreadRef:(env,id)=>[env,id],scopeProjectRef:(env,id)=>[env,id],
    scopedThreadKey:x=>x.join(":"),scopedProjectKey:x=>x.join(":"),
    remainingPercent:w=>Math.round(100-w.usedPercent),DateTime:{formatIso:x=>x}
  };
  const data=target("data",deps,["snapshot","publicThread","publicMessages","publicProgress","messageWindow","liveReply","inventory","modelsFor",
    "MANAGER_ID","projectProviders","quotaFor","projectKey","threadKey"]);
  const commands=target("command",{...deps,...data},["prepareOrder"]);
  return {provider,thread,threads,project,projects,settings,environment,environments,accounts,...data,...commands};
}

test("scoped identity, quotas, actual parent activity and protected requests",()=>{
  const f=fixture(),s=f.snapshot();
  assert.equal(s.threads.length,2);
  assert.equal(s.projects.length,2);
  assert.notEqual(s.threads[0].threadId,s.threads[1].threadId);
  assert.equal(s.quotas.length,1);
  assert.deepEqual(s.quotas[0].windows.map(w=>w.remainingPercent),[40,0]);
  assert.equal(s.quotas[0].windows[0].resetsAt,null);
  assert.ok(!JSON.stringify(s).includes("private"));
  assert.deepEqual(s.models[0].projectIds,["machine1:p1"]);
  assert.ok(s.warnings.length>0);
  const worker=f.publicThread({...f.thread,status:"waiting",pendingBackgroundTasks:[
    {kind:"subagent",childThreadId:"s1",command:"sensitive",description:"검토"}]});
  assert.equal(worker.status,"running");
  assert.equal(worker.waitingForInput,false);
  assert.equal(worker.pendingTasks[0].childThreadId,"machine1:s1");
  assert.ok(!JSON.stringify(worker).includes("sensitive"));
  assert.equal(f.publicThread({...f.thread,status:"approval"}).readOnly,true);
  assert.equal(f.publicThread({...f.thread,lineage:{relationshipToParent:"subagent"}}).readOnly,true);
});

test("hidden, archived, removed and scratch conversations are absent from both pickers and commands",()=>{
  const f=fixture();
  f.projects.push({...f.project,id:"scratch",isScratch:true});
  f.threads.push({...f.thread,id:"hidden",hidden:true,title:"private hidden name"},
    {...f.thread,id:"scratch",projectId:"scratch"});
  const inv=f.inventory(), snapshot=f.snapshot();
  assert.deepEqual([...inv.liveThreads.keys()],["machine1:t1","machine2:t1"]);
  assert.deepEqual(snapshot.projects.map(p=>[p.id,p.environmentId,p.environmentLabel]),[
    ["machine1:p1","machine1","Studio"],["machine2:p1","machine2","machine2"]]);
  assert.deepEqual(snapshot.threads.map(t=>[t.environmentId,t.localId,t.childKind]),[
    ["machine1","t1",null],["machine2","t1",null]]);
  assert.ok(!JSON.stringify(snapshot).includes("private hidden name"));
  assert.throws(()=>f.prepareOrder({mode:"reply",requestId,projectId:"machine1:p1",
    threadId:"machine1:hidden",message:"reply"}));
  f.thread.hidden=true;
  assert.ok(!f.inventory().liveThreads.has("machine1:t1"));
});

test("raw IDs resembling scoped keys stay distinct on readback and navigation",()=>{
  const f=fixture();
  f.threads.push({...f.thread,id:"machine1:t1"});
  const local=f.inventory().liveThreads.get("machine1:machine1:t1");
  assert.equal(local.id,"machine1:t1");
  assert.equal(f.publicThread(local).link,"t3-thread://v2/machine1/machine1%3At1");
  assert.equal(f.publicThread(local).localId,"machine1:t1");
  assert.equal(f.inventory().liveThreads.get("machine1:t1"),f.thread);
});

test("completed workers retain their own parent across machines and ordinary forks stay writable",()=>{
  const f=fixture();
  const cases=[
    ["local","worker",{lineage:{relationshipToParent:"subagent",parentThreadId:"t1"}},"machine1:t1"],
    ["remote","worker",{delegatedFrom:{environmentId:"machine2",threadId:"t1",title:"not exported"}},"machine2:t1"],
    ["fork","fork",{lineage:{relationshipToParent:"fork",parentThreadId:"t1"}},"machine1:t1"],
    ["run-fork","fork",{forkedFrom:{type:"run",threadId:"t1",runId:"r"}},"machine1:t1"],
    ["side","side",{lineage:{sideChat:true,relationshipToParent:"fork",parentThreadId:"t1"}},"machine1:t1"],
    ["step","workflow",{lineage:{workflowStep:true,parentThreadId:"t1"}},"machine1:t1"],
    ["workflow","workflow",{workflowRun:{environmentId:"machine1",runId:"r"}},null],
    ["nested","worker",{lineage:{relationshipToParent:"subagent",parentThreadId:"remote"},
      delegatedFrom:{environmentId:"machine2",threadId:"t1"}},"machine1:remote"],
  ];
  for(const [id,,properties] of cases) {
    f.threads.push({...f.thread,id,...properties,settledOverride:"settled",settledAt:"2027-01-01"});
  }
  const {threads}=f.snapshot();
  for(const [id,kind,,parent] of cases) {
    const row=threads.find(t=>t.localId===id);
    assert.deepEqual([row.childKind,row.parentThreadId,row.status,row.readOnly],
      [kind,parent,"completed",kind!=="fork"],id);
  }
  assert.ok(!JSON.stringify(threads).includes("not exported"));
  assert.equal(f.publicThread({...f.thread,handoff:{state:"departed"}}).readOnly,true);
  assert.equal(f.publicThread({...f.thread,handoff:{state:"failed"}}).readOnly,false);
});

test("project permissions and cwd catalogs bound manager and direct choices without mutating T3",()=>{
  const f=fixture();
  f.projects.push({...f.project,id:"p2",workspaceRoot:"/example/other"},
    {...f.project,id:"p3",workspaceRoot:"/example/denied"});
  f.settings.projectSettingsOverrides.p3={providerInstances:{codex:{enabled:false}}};
  f.provider.workspaceSnapshots=[
    {cwd:"/example/other",models:[{slug:"project-only",name:"Other"}]},
    {cwd:"/worktree",models:[{slug:"tree",name:"Tree only"}]},
    {cwd:"/empty",models:[]},
  ];
  const before=structuredClone(f.provider);
  const s=f.snapshot();
  assert.deepEqual(s.models.map(m=>[m.model,m.projectIds]),[
    ["gpt-6.3-astra",["machine1:p1"]],["gpt-6.3-astra",["machine1:p1"]],["project-only",["machine1:p2"]]]);
  assert.deepEqual(s.quotas.map(q=>[q.environmentId,q.instanceId,q.projectIds]),[
    ["machine1","codex",["machine1:p1","machine1:p2"]]]);
  assert.deepEqual(f.projectProviders(f.projects.at(-1)),[]);
  const input={requestId,mode:"manager",projectId:"machine1:p1",message:"검토"};
  assert.throws(()=>f.prepareOrder({...input,projectId:"machine1:p3"}));
  assert.throws(()=>f.prepareOrder({...input,projectId:"machine1:p2"}));
  const direct={...input,mode:"new",modelId:s.models[2].id};
  assert.throws(()=>f.prepareOrder(direct));
  assert.equal(f.prepareOrder({...direct,projectId:"machine1:p2"}).order.model.model,"project-only");
  assert.deepEqual(f.modelsFor(f.projectProviders(f.project,"/worktree")).map(m=>m.model),["tree"]);
  assert.deepEqual(f.projectProviders(f.project,"/empty"),[]);
  assert.deepEqual(f.provider,before);
  f.settings.providerInstances.codex={enabled:false};
  f.settings.projectSettingsOverrides.p2={providerInstances:{codex:{enabled:true}}};
  assert.deepEqual(f.snapshot().models.map(m=>m.projectIds),[["machine1:p2"]]);
  assert.throws(()=>f.prepareOrder(input));
  f.environment.serverConfig.managedPolicy={limits:{providers:{allowedDrivers:["claudeAgent"]}}};
  assert.equal(f.snapshot().models.length,0);
  assert.equal(f.snapshot().quotas.length,0);
});

test("picker readiness, hidden models, legacy and unavailable backends apply to the actual workspace list",()=>{
  const f=fixture();
  f.settings.providerModelPreferences.codex={hiddenModels:["gpt-6.3-astra","custom"]};
  f.provider.subProviders=[{name:"offline",unavailableReason:"disabled"},{name:"online"}];
  f.provider.workspaceSnapshots=[{cwd:f.project.workspaceRoot,models:[
    f.provider.models[0],{slug:"old",name:"Legacy",isLegacy:true},
    {slug:"offline",name:"Signed out",subProvider:"offline"},
    {slug:"custom",name:"Custom",isCustom:true},{slug:"live",name:"Live",subProvider:"online"},
  ]}];
  const local=f.projectProviders(f.project);
  assert.deepEqual(local[0].models.map(m=>m.slug),["custom","live"]);
  assert.deepEqual(f.snapshot().models.map(m=>m.model),["custom","live"]);
  assert.equal(f.modelsFor(local).some(m=>m.id===f.MANAGER_ID),false);
  for(const change of [{enabled:false},{installed:false},{status:"warning"},{status:"error"},
    {status:"disabled"},{availability:"unavailable"},{auth:{status:"unauthenticated"}}]) {
    f.accounts.set("machine1",[{...f.provider,...change}]);
    assert.deepEqual(f.projectProviders(f.project),[],JSON.stringify(change));
  }
  f.accounts.set("machine1",[{...f.provider,status:"warning",pickerReady:true}]);
  assert.equal(f.projectProviders(f.project).length,1);
});

test("identical instance IDs retain separate environment quotas, exact utilization, scope and overage",()=>{
  const f=fixture(),remote=structuredClone(f.provider);
  f.environments.set("machine2",{...f.environment,label:"Remote",serverConfig:{
    environment:{environmentId:"machine2"},settings:f.settings}});
  remote.displayName="Work account";
  remote.usageLimits.windows=[
    {id:"model",kind:"weekly",label:"모델별",usedPercent:99.7,modelIds:["gpt-6.3-astra"],providerIds:["codex"]},
    {id:"credit",kind:"other",label:"초과 허용",usedPercent:100,overageAllowed:true},
    {id:"unknown",kind:"other",label:"미확인",usedPercent:NaN}
  ];
  f.accounts.set("machine2",[remote]);
  const s=f.snapshot();
  assert.deepEqual(s.quotas.map(q=>[q.environmentId,q.instanceId,q.projectIds]),[
    ["machine1","codex",["machine1:p1"]],["machine2","codex",["machine2:p1"]]]);
  assert.deepEqual(s.quotas[1].windows.map(w=>[w.usedPercent,w.remainingPercent,w.overageAllowed]),
    [[99.7,0,false],[100,0,true],[null,null,false]]);
  assert.deepEqual(s.quotas[1].windows[0].modelIds,["gpt-6.3-astra"]);
  assert.deepEqual(s.quotas[1].windows[0].providerIds,["codex"]);
  assert.deepEqual(s.models.find(m=>m.id===f.MANAGER_ID).projectIds,["machine1:p1","machine2:p1"]);
  assert.deepEqual(s.models.find(m=>m.label.startsWith("Work account")).projectIds,["machine2:p1"]);
  assert.ok(!JSON.stringify(s).includes("private"));
  remote.usageLimits.windows[0].modelIds.push("later");
  assert.deepEqual(s.quotas[1].windows[0].modelIds,["gpt-6.3-astra"]);
});

test("disconnected, missing and mismatched environment configuration cannot publish stale choices",()=>{
  const f=fixture();
  assert.deepEqual(f.projectProviders({...f.project,isScratch:true}),[]);
  assert.deepEqual(f.projectProviders({...f.project,archivedAt:"2026-12-31"}),[]);
  for(const env of [null,{...f.environment,connection:{phase:"offline"}},
    {...f.environment,serverConfig:{settings:f.settings}},
    {...f.environment,serverConfig:null},{...f.environment,serverConfig:{settings:f.settings,
      environment:{environmentId:"machine2"}}}]) {
    f.environments.set("machine1",env);
    assert.deepEqual(f.projectProviders(f.project),[]);
    const s=f.snapshot();
    assert.deepEqual([s.models.length,s.quotas.length],[0,0]);
    assert.ok(s.warnings.length);
  }
});

const user=(text,extra={})=>({visibility:"local",item:{type:"user_message",createdBy:"user",
  creationSource:"web",status:"completed",updatedAt:"now",text,...extra}});
const answer=(text,extra={})=>({visibility:"local",item:{type:"assistant_message",
  status:"completed",streaming:false,phase:"final_answer",updatedAt:"now",text,...extra}});

test("only local direct requests and completed public answers survive attribution and phase checks",()=>{
  const f=fixture();
  const hiddenUsers=[{createdBy:"agent"},{createdBy:"system"},{senderThreadId:"agent"},
    {linkedSender:{threadId:"linked"}},{scheduledTaskId:"cron"},{workflowScript:true},{idleCompaction:{}},
    {creationSource:"mcp"},{creationSource:"provider"},{creationSource:"server"}];
  const hiddenAnswers=[{phase:"commentary"},{phase:"partial_answer"},{streaming:true},{delivery:"async"},
    {streaming:undefined},{textOmitted:true},
    ...["pending","running","waiting","failed","cancelled","interrupted"].map(status=>({status}))];
  const visibleTurnItems=[
    user("first"),answer("final"),{...answer("copy"),visibility:"inherited"},
    {...user("copy"),visibility:"synthetic"},user("mobile",{creationSource:"mobile"}),
    ...hiddenUsers.map(fields=>user("not manual",fields)),
    ...hiddenAnswers.map(fields=>answer("not final",fields)),
    ...["reasoning","command_execution","system_message"].map(type=>answer("private",{type})),
    user("  "),answer("  "),user(managerInstructions.slice(0,160),{textOmitted:true})
  ];
  assert.deepEqual(f.publicMessages({visibleTurnItems}).map(m=>[m.role,m.text]),
    [["user","first"],["assistant","final"],["user","mobile"]]);
  const many=f.publicMessages({visibleTurnItems:Array.from({length:40},(_,i)=>answer(String(i)))});
  assert.equal(many.length,12);
  assert.deepEqual([many[0].text,many.at(-1).text],["28","39"]);
  const long=f.publicMessages({visibleTurnItems:[user("x".repeat(8400))]});
  assert.equal(long[0].text,"x".repeat(8400));
});

test("providers without phases contribute only their last completed response, never in-progress output",()=>{
  const f=fixture();
  const plain=(text,runId,extra={})=>answer(text,{phase:undefined,runId,...extra});
  const visibleTurnItems=[plain("intermediate","done"),plain("answer","done"),
    plain("notification","done",{delivery:"async"}),plain("partial","running"),plain("unknown","missing"),
    plain("prelude","cut"),plain("cancelled","cut",{status:"cancelled"})];
  const runs=[{id:"done",status:"completed"},{id:"running",status:"running"},{id:"cut",status:"cancelled"}];
  assert.deepEqual(f.publicMessages({visibleTurnItems,runs}).map(m=>m.text),["answer"]);
  const unkeyed=[user("one"),plain("progress",null),plain("done",null),user("two"),plain("second",null)];
  assert.deepEqual(f.publicMessages({visibleTurnItems:unkeyed}).map(m=>m.text),["one","done","two","second"]);
});

test("only the actual command envelope is unwrapped, before clipping or interpreting user headings",()=>{
  const f=fixture();
  const original="업무 원문\n\n## 사용자가 요청한 업무\n두 번째 표시도 본문입니다.";
  const orders=[1,2,3].map(workerLimit=>f.prepareOrder({mode:"manager",requestId,
    projectId:"machine1:p1",workerLimit,message:original}).order.message);
  const imitation="다른 글\n\n현재 위임된 작업 전체에서 동시에 실행하는 하위 작업은 최대 2개다.\n\n## 사용자가 요청한 업무\n원문";
  const visibleTurnItems=[...orders.map(text=>user(text)),user(imitation),user(managerInstructions),
    user(orders[0].replace("최대 1개다.","최대 9개다.")),user("## 사용자가 요청한 업무\n원문")];
  assert.deepEqual(f.publicMessages({visibleTurnItems}).map(m=>m.text),
    [original,original,original,imitation,"## 사용자가 요청한 업무\n원문"]);
});

test("manager, direct work and follow-up are distinct, fail closed on stale or missing capabilities",()=>{
  const f=fixture();
  const input={mode:"manager",requestId,projectId:"machine1:p1",workerLimit:2,message:"테스트 요청"};
  const manager=f.prepareOrder(input);
  assert.equal(manager.order.title,"[총괄] 테스트 요청");
  assert.ok(manager.order.message.startsWith(managerInstructions));
  assert.match(manager.order.message,/최대 2개[\s\S]*테스트 요청/);
  assert.equal(manager.order.model.options.reasoningEffort,"persistent");
  const single=f.prepareOrder({...input,mode:"new",modelId:f.snapshot().models[1].id});
  assert.equal(single.order.message,input.message);
  const reply={...input,mode:"reply",threadId:"machine1:t1"};
  assert.equal(f.prepareOrder(reply).order.message,input.message);
  for(const bad of [{...input,requestId:"bad"},{...input,workerLimit:0},{...input,workerLimit:4},
    {...input,mode:"new",modelId:"unlisted"},{...input,projectId:"machine2:p1"},
    {...reply,threadId:"machine2:t1"},{...input,message:" "},{...input,threadId:"machine1:t1"}])
    assert.throws(()=>f.prepareOrder(bad));
  f.thread.status="approval";assert.throws(()=>f.prepareOrder(reply));
  f.provider.models[0].capabilities.optionDescriptors=[];assert.throws(()=>f.prepareOrder(input));
  f.provider.installed=false;assert.equal(f.snapshot().models.length,0);
});

test("public progress is restricted to the current run, never mixed with answers or tools",()=>{
  const f=fixture(), runs=[{id:"live",status:"running"},{id:"done",status:"completed"}];
  const update=(text,extra={})=>answer(text,{runId:"live",phase:"commentary",...extra});
  const visibleTurnItems=[update("first"),update("visible"),update("wrong run",{runId:"earlier"}),
    update("partial",{phase:"partial_answer"}),update("private",{type:"reasoning"}),update("tool",{type:"command_execution"}),
    update("streaming",{streaming:true}),update("async",{delivery:"async"}),{...update("parent"),visibility:"inherited"},
    update("not available",{textOmitted:true}),update("not complete",{status:"running"})];
  assert.deepEqual(f.publicMessages({visibleTurnItems,runs}),[]);
  assert.deepEqual(f.publicProgress({visibleTurnItems,runs},"live"),{text:"visible",at:"now"});
  assert.equal(f.publicProgress({visibleTurnItems,runs},"done"),null);
  assert.equal(f.publicProgress({visibleTurnItems,runs},"absent"),null);
  visibleTurnItems.push(answer("done",{runId:"live"}));
  assert.equal(f.publicProgress({visibleTurnItems,runs},"live"),null);
});

test("a scheduled response retains attribution without exposing its scheduled instructions",()=>{
  const f=fixture();
  const visibleTurnItems=[user("hidden automation",{runId:"r",scheduledTaskId:"s"}),answer("result",{runId:"r"})];
  assert.deepEqual(f.publicMessages({visibleTurnItems}),[{role:"assistant",scheduled:true,text:"result",at:"now"}]);
});

test("history loads older messages without breaking tables, links or fenced code",()=>{
  const f=fixture();
  const md="| 이름 | 값 |\n|---|---|\n"+"| 사용 | 16 |\n".repeat(900)+"\n~~~ts\nlet count = 1;\n~~~\n[원문](https://example.org)";
  const history=Array.from({length:32},(_,i)=>answer("answer "+i,{messageId:"m"+i}));
  history.push(user("",{attachments:[{id:"private",name:"hidden-name"}]}),answer(md,{messageId:"last"}));
  const first=f.messageWindow({visibleTurnItems:history},12);
  assert.equal(first.hasEarlier,true);
  assert.equal(first.messages.length,12);
  assert.equal(first.messages.at(-1).text,md);
  assert.equal(first.messages.at(-2).attachmentCount,1);
  assert.ok(!JSON.stringify(first).includes("hidden-name"));
  const older=f.messageWindow({visibleTurnItems:history},24);
  assert.deepEqual(older.messages.slice(-12),first.messages);
  assert.deepEqual(f.messageWindow({visibleTurnItems:history},NaN),first);
  assert.equal(f.messageWindow({visibleTurnItems:history},36).hasEarlier,false);
  assert.equal(f.messageWindow({visibleTurnItems:[]},24).messages.length,0);
});

test("only the selected active run's explicitly public answer can stream",()=>{
  const f=fixture();
  const runs=[{id:"current",status:"running"}];
  const record=answer("visible",{id:"a",runId:"current",streaming:true,status:"running"});
  const live=entry=>f.liveReply({visibleTurnItems:[entry],runs},"current");
  assert.equal(live(record).text,"visible");
  assert.equal(f.publicMessages({visibleTurnItems:[record],runs}).length,0);
  assert.equal(live({...record,visibility:"inherited"}),null);
  for(const change of [{type:"reasoning"},{phase:"commentary"},{phase:"partial_answer"},{delivery:"async"},
    {textOmitted:true},{streaming:false},{runId:"other"}]) assert.equal(live({...record,item:{...record.item,...change}}),null);
});

test("a work-only window can recover only the exact direct active-turn prompt, never hidden or delegated content",()=>{
  const f=fixture();
  const base={thread:{id:"t"},runs:[{id:"r",userMessageId:"p",status:"running"}],
    visibleTurnItems:[{visibility:"local",item:{type:"tool_call",runId:"r"}}]};
  const prompt={id:"p",role:"user",runId:"r",threadId:"t",creationSource:"web",createdBy:"user",
    text:"배포 전 확인",updatedAt:"now",streaming:false};
  const show=(fields={},data={},activeRunId="r")=>f.messageWindow({...base,...data,messages:[{...prompt,...fields}]},12,activeRunId).messages;
  assert.deepEqual(show().map(x=>x.text),["배포 전 확인"]);
  for(const invalid of [{role:"assistant"},{createdBy:"agent"},{creationSource:"mcp"},{id:"x"},
    {runId:"other"},{threadId:"other"},{delegatedCompletion:{}},{scheduledTaskId:"task"},
    {workflowScript:true},{senderThreadId:"p"},{linkedSender:{}},{idleCompaction:{}},{streaming:true}])
    assert.equal(show(invalid).length,0);
  assert.equal(show({},{visibleTurnItems:[{visibility:"inherited",item:{type:"user_message",messageId:"p"}}]}).length,0);
  assert.equal(show({},{visibleTurnItems:[user("",{messageId:"p",textOmitted:true})]}).length,0);
  assert.equal(show({},{},null).length,0);
  assert.equal(show({},{runs:[{...base.runs[0],status:"completed"}]}).length,0);
});
