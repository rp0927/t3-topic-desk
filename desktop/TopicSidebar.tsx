import { useState, type ComponentProps, type MouseEvent } from "react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { EnvironmentThreadShell, ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListRowStatus, type ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useQuietThreadVisibleTurnItemsValue } from "~/state/entities";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { TopicPanel, useTopicBrowserModel } from "./TopicBrowser";
import { managedTopics } from "./managed-topics";
import { topicHint } from "./topic-index.js";
import type { Section, ViewRow } from "./topic-view.js";

type Thread = EnvironmentThreadShell;
type Source = {
  shelves: ReadonlyArray<readonly [Section, readonly Thread[]]>;
  getKey: (row:Thread)=>string;
  selected: string | null;
  openRef: ScopedThreadRef | null;
  busy:(row:Thread)=>boolean;
};
type Actions = Pick<ComponentProps<typeof TopicPanel>,
  "onList" | "drafts" | "older" | "loading" | "failed" | "onLoadMore" |
  "revealRef" | "jumpLabels" | "selectionMenu"> & {
  navigate:(row:Thread, event?:MouseEvent<HTMLButtonElement>)=>void;
};

const attention:Partial<Record<ThreadListStatus,string>> = {
  approval:"승인 필요", input:"입력 필요", action:"조치 필요", request:"답변 요청",
};

// This selector observes data T3 already rendered for the current conversation.
// Only the family key survives. No additional message or history request is made.
function visibleSubject(items: readonly ThreadStructureVisibleTurnItem[]) {
  for (const {item,visibility} of items) {
    if (visibility!=="local") continue;
    if (item.type==="user_message" && item.createdBy==="user" && !item.senderThreadId &&
        !item.scheduledTaskId && !item.linkedSender && !item.idleCompaction && !item.workflowScript) {
      return topicHint(item.text);
    }
  }
  return null;
}

// Called unconditionally by Sidebar, above native search and the view switch.
// A null openRef pauses observation without discarding previously seen families.
export function useTopicSidebar(p:Source) {
  const [hints,setHints]=useState<ReadonlyMap<string,string>>(()=>new Map());
  const scoped=p.openRef ? scopedThreadKey(p.openRef) : null;
  const hint=useQuietThreadVisibleTurnItemsValue(p.openRef,visibleSubject);
  if (scoped && hint && hints.get(scoped)!==hint) {
    const next=new Map(hints).set(scoped,hint);
    if (next.size>256) next.delete(next.keys().next().value!);
    setHints(next);
  }

  const byId=new Map<string,Thread>();
  const attentionLabels=new Map<string,string>();
  const rows:ViewRow[]=[];
  for (const [section,threads] of p.shelves) {
    for (const t of threads) {
      const id=p.getKey(t);
      if (byId.has(id) || t.archivedAt) continue;
      byId.set(id,t);
      const icon=t.group?.icon;
      const status=resolveThreadListRowStatus(t);
      const label=attention[status] ?? (t.hasActionableProposedPlan ? "계획 확인" : null);
      if (label) attentionLabels.set(id,label);
      rows.push({
        id,title:t.title || "새 대화",current:p.selected===id,section,
        needs:label!==null,
        busy:p.busy(t),updatedAt:t.updatedAt,hint:hints.get(id)??null,
        nativeGroup:t.group ? {id:t.group.id,name:t.group.name,
          icon:icon?.kind==="lucide"?{name:icon.name,color:icon.color}:null} : null,
      });
    }
  }
  const model=useTopicBrowserModel(rows,managedTopics);
  // Some topic rows live in *closed* native shelves. Resolve jumps and selection
  // against their real shells, without exposing other, hidden rows to a bulk action.
  const threadByKey=new Map(model.orderedThreadKeys.map(key=>[key,byId.get(key)!] as const));
  return {model,threadByKey,attentionLabels,orderedThreadKeys:model.orderedThreadKeys,
    hiddenCurrent:model.current!==null && !threadByKey.has(model.current)};
}

export function TopicSidebarView({topics,navigate,...actions}: Actions & {
  topics:ReturnType<typeof useTopicSidebar>;
}) {
  const selectedKeys=useThreadSelectionStore(state=>state.selectedThreadKeys);
  const clearSelection=useThreadSelectionStore(state=>state.clearSelection);
  return <TopicPanel {...actions} model={topics.model} attentionLabels={topics.attentionLabels}
    selectedKeys={selectedKeys} clearSelection={clearSelection} onOpen={(id,event)=>{
      const target=topics.threadByKey.get(id);
      if (target) navigate(target,event);
    }}/>;
}

// Standalone callers can continue to supply the original shelves and callbacks.
export function TopicSidebar({shelves,getKey,selected,openRef,busy,...actions}: Source & Actions) {
  const topics=useTopicSidebar({shelves,getKey,selected,openRef,busy});
  return <TopicSidebarView topics={topics} {...actions}/>;
}
