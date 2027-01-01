import type { EnvironmentProject, EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { inventory,MANAGER_ID,modelsFor,projectProviders,publicThread,type Model } from "./data";
import { managerInstructions } from "./embedded";

export type Order = {
  mode:"manager"|"new"|"reply";requestId:string;message:string;title?:string;
  project:EnvironmentProject;thread?:EnvironmentThreadShell;model?:Model;
};
export type Review = {
  order:Order;action:string;target:string;model:string;original:string;limit:number|null;
  fingerprint:string;
};
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
export function prepareOrder(value:Record<string,unknown>):Review {
  const {mode}=value;
  const requestId=text(value.requestId),projectId=text(value.projectId),threadId=text(value.threadId);
  const original=text(value.message);
  if(!["manager","new","reply"].includes(String(mode)) || !original || original.length>32000 ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId)) throw Error("명령과 요청 번호를 확인해 주세요.");
  const {liveProjects,liveThreads}=inventory();
  const project=liveProjects.get(projectId);
  if(!project) throw Error("프로젝트가 변경되었습니다. 목록에서 다시 선택하세요.");
  if(mode==="reply") {
    const thread=liveThreads.get(threadId);
    if(!thread || project.environmentId!==thread.environmentId || project.id!==thread.projectId)
      throw Error("원래 대화가 없거나 프로젝트가 변경되었습니다.");
    const t=publicThread(thread);
    if(t.readOnly || t.waitingForInput || ["offline","connecting","reconnecting"].includes(t.status))
      throw Error("승인이나 별도 입력이 필요한 대화입니다. T3에서 원본을 열어 확인하세요.");
    return {order:{mode,requestId,project,thread,message:original},action:"기존 대화에 지시 보내기",
      target:t.title,model:t.model,original,limit:null,
      fingerprint:JSON.stringify([projectId,threadId,t.title,t.model,t.providerInstanceId,t.status,t.settledAt,thread.latestRun?.runId])};
  }
  if((mode!=="new" && mode!=="manager") || threadId) throw Error("새 작업의 실행 방식을 확인하세요.");
  const modelId=mode==="manager"?MANAGER_ID:text(value.modelId);
  const providers=projectProviders(project);
  const model=modelsFor(providers).find(m=>m.id===modelId);
  if(!model) throw Error("선택한 모델을 이 프로젝트에서 사용할 수 없습니다. 새로고침해 주세요.");
  const limit=mode==="manager"?Number(value.workerLimit??2):null;
  if(limit!==null && (!Number.isSafeInteger(limit) || limit<1 || limit>3)) throw Error("동시 작업 수는 1~3개로 지정해 주세요.");
  const title=(text(value.title)||original.split(/\r?\n/)[0]||"새 작업").replace(/^\[총괄\]\s*/u,"").slice(0,92);
  const fullTitle=mode==="manager"?"[총괄] "+title:title;
  const message=mode==="manager"?managerInstructions+"\n\n현재 위임된 작업 전체에서 동시에 실행하는 하위 작업은 최대 "+
    limit+"개다.\n\n## 사용자가 요청한 업무\n"+original:original;
  return {order:{mode,requestId,project,message,title:fullTitle,model},original,
    action:mode==="manager"?"총괄 작업 시작":"새 대화에서 직접 실행",target:fullTitle,model:model.label,limit,
    fingerprint:JSON.stringify([projectId,project.title,fullTitle,model.provider,model.model,model.options,limit])};
}
