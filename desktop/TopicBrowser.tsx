import { useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from "react";
import {
  BellRing, Bookmark, Check, ChartNoAxesCombined, ChevronRight, ChevronsDownUp,
  ChevronsUpDown, CircleDashed, Clock3, Folder, Gauge, Layers3, List, Mail, Monitor,
  Newspaper, PanelsTopLeft, Pin, Rocket, Search, Tag, X,
} from "lucide-react";
import { createTopicView, type Bucket, type Filter, type ViewRow } from "./topic-view.js";
import type { TopicRef } from "./topic-index.js";
import "./topic-view.css";

const icons = { bookmark: Bookmark, mail: Mail, gauge: Gauge, monitor: Monitor, newspaper: Newspaper,
  "panels-top-left": PanelsTopLeft, "chart-no-axes-combined": ChartNoAxesCombined, rocket: Rocket };
const filters: ReadonlyArray<[Filter, string]> = [["all","전체"],["open","열림"],["settled","정리됨"]];
type Props = {
  rows: readonly ViewRow[];
  managed: readonly TopicRef[];
  onOpen: (id: string, event?: MouseEvent<HTMLButtonElement>) => void;
  revealRef?: (node: HTMLElement | null, id: string) => (() => void) | undefined;
  selectedKeys?: ReadonlySet<string>;
  clearSelection?: () => void;
  selectionMenu?: (event: MouseEvent<HTMLButtonElement>) => void;
  jumpLabels?: ReadonlyMap<string,string> | null;
  attentionLabels?: ReadonlyMap<string,string>;
  onList: () => void;
  older: number;
  loading: boolean;
  failed: boolean;
  onLoadMore: () => void;
  drafts: number;
};

function TopicSymbol({group}: {group:Bucket}) {
  const id = group.icon?.name;
  const Glyph = group.type==="pinned" ? Pin : group.type==="loose" ? CircleDashed :
    id && Object.hasOwn(icons,id) ? icons[id as keyof typeof icons] :
    group.type==="native" ? Folder : Tag;
  return <span className="tp-symbol" data-color={group.icon?.color ?? "neutral"}>
    <Glyph aria-hidden size={15} strokeWidth={1.85} />
  </span>;
}

export function TopicSwitch({topics,change,listRef}: {
  topics:boolean; change:(value:boolean)=>void; listRef?: Ref<HTMLButtonElement>;
}) {
  return <div className="tp-switch" role="group" aria-label="사이드바 보기" lang="ko">
    <button type="button" ref={listRef} aria-pressed={!topics} onClick={()=>change(false)}>
      <List size={14} aria-hidden />목록
    </button>
    <button type="button" aria-pressed={topics} onClick={()=>change(true)}>
      <Layers3 size={14} aria-hidden />주제
    </button>
  </div>;
}

function StateTag({row,attention}:{row:ViewRow; attention:string | undefined}) {
  if (row.needs) return <span className="tp-state tp-attention">{attention ?? "확인 필요"}</span>;
  if (row.busy) return <span className="tp-state tp-busy">작업 중</span>;
  if (row.section==="snoozed") return <Clock3 className="tp-quiet" role="img" aria-label="다시 알림" size={13} />;
  if (row.section==="settled") return <Check className="tp-quiet" role="img" aria-label="정리됨" size={14} />;
  return null;
}

// The host and the buttons use one projection. A collapsed or filtered thread
// must not keep a number, become a range anchor, or receive Next/Previous.
function useTopicExpansion() {
  const [folds,setFolds]=useState<ReadonlyMap<string,boolean>>(()=>new Map());
  const [activeOverride,setActiveOverride]=useState<string|null>(null);
  return {folds,setFolds,activeOverride,setActiveOverride};
}

export function useTopicBrowserModel(rows: Props["rows"], managed: Props["managed"]) {
  const [filter,setFilter]=useState<Filter>("all");
  const [query,setTerm]=useState("");
  const [searching,setSearching]=useState(false);
  // Searching is a temporary projection. Closing or clearing it must not
  // reset a collapsed current topic, or pin a search-only expansion.
  const browsing=useTopicExpansion();
  const results=useTopicExpansion();
  const {folds,setFolds,activeOverride,setActiveOverride}=query.trim() ? results : browsing;
  const setQuery=(value:string)=>{
    setTerm(value);
    results.setFolds(new Map());
    results.setActiveOverride(null);
  };
  const [topicView]=useState(createTopicView);
  const {groups,counts,matches}=topicView(rows,managed,filter,query);
  const current=rows.find(row=>row.current)?.id ?? null;
  const expanded=(group:Bucket)=>group.current && current!==activeOverride ? true :
    (folds.get(group.key) ?? group.autoOpen);
  const fullyOpen=groups.length>0 && groups.every(expanded);
  const toggle=(group:Bucket)=>{
    setFolds(before=>new Map(before).set(group.key,!expanded(group)));
    if (group.current) setActiveOverride(current);
  };
  const orderedThreadKeys=groups.flatMap(group=>expanded(group)?group.items.map(row=>row.id):[]);
  return {filter,setFilter,query,setQuery,searching,setSearching,setFolds,setActiveOverride,
    groups,counts,matches,current,expanded,fullyOpen,toggle,orderedThreadKeys};
}

export function TopicBrowser(props: Props) {
  const model=useTopicBrowserModel(props.rows,props.managed);
  return <TopicPanel {...props} model={model}/>;
}

export function TopicPanel({
  model,onOpen,onList,older,loading,failed,onLoadMore,drafts,revealRef,selectedKeys,
  clearSelection,selectionMenu,jumpLabels,attentionLabels,
}: Omit<Props,"rows"|"managed"> & {model:ReturnType<typeof useTopicBrowserModel>}) {
  const {filter,setFilter,query,setQuery,searching,setSearching,setFolds,setActiveOverride,
    groups,counts,matches,current,expanded,fullyOpen,toggle}=model;
  const searchButton=useRef<HTMLButtonElement>(null);
  const searchField=useRef<HTMLInputElement|null>(null);
  const focusSearchOnOpen=useRef(false);
  function clearSearch() {
    setQuery("");setSearching(false);
    searchButton.current?.focus();
  }
  function keydown(e:KeyboardEvent<HTMLElement>) {
    if (e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode===229 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key==="Escape") {
      e.stopPropagation();e.preventDefault();
      if (searching) clearSearch();
      else if (selectedKeys?.size && clearSelection) clearSelection();
      else onList();
      return;
    }
    if (e.target===searchField.current && ["ArrowDown","Enter"].includes(e.key)) {
      e.preventDefault();e.stopPropagation();
      if (e.repeat) return;
      const target=e.currentTarget.querySelector<HTMLButtonElement>(".tp-thread") ??
        e.currentTarget.querySelector<HTMLButtonElement>(".tp-heading");
      target?.focus();
      return;
    }
    if (!(e.target instanceof HTMLButtonElement) || !e.target.dataset.tpRow) return;
    const elements=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-tp-row]"));
    const i=elements.indexOf(e.target);
    const section=e.target.closest<HTMLElement>("[data-tp-section]");
    const header=section?.querySelector<HTMLButtonElement>(".tp-heading");
    let focus: HTMLElement | undefined | null;
    switch(e.key) {
      case "Home": focus=elements[0];break;
      case "End": focus=elements.at(-1);break;
      case "ArrowUp": focus=(i===0 && searchField.current) || elements[Math.max(0,i-1)];break;
      case "ArrowDown": focus=elements[Math.min(elements.length-1,i+1)];break;
      case "ArrowLeft":
        if (e.target===header && header.getAttribute("aria-expanded")==="true") header.click();
        focus=header;break;
      case "ArrowRight":
        if (e.target!==header) return;
        if (header.getAttribute("aria-expanded")==="false") header.click();
        else focus=elements[i+1];
        break;
      default: return;
    }
    e.preventDefault();e.stopPropagation();
    focus?.focus();
  }
  return <section className="tp-browser" lang="ko" aria-label="주제별 대화" onKeyDown={keydown}>
    <div className="tp-filter" role="group" aria-label="대화 상태">
      {filters.map(([id,label])=>
        <button type="button" key={id} className="tp-filterItem" aria-pressed={id===filter} onClick={()=>setFilter(id)}>
          {label}<span>{counts[id]}</span>
        </button>)}
      <button type="button" ref={searchButton} className="tp-tool" aria-label="주제와 대화 제목 검색" title="주제와 대화 제목 검색"
        aria-expanded={searching} onClick={()=>{
          if (searching) clearSearch();
          else {focusSearchOnOpen.current=true;setSearching(true);}
        }}><Search size={14} aria-hidden /></button>
      <button type="button" className="tp-tool" disabled={!groups.length}
        aria-label={fullyOpen?"모두 접기":"모두 펼치기"} title={fullyOpen?"모두 접기":"모두 펼치기"}
        onClick={()=>{setFolds(new Map(groups.map(g=>[g.key,!fullyOpen] as const)));setActiveOverride(current);}}>
        {fullyOpen?<ChevronsDownUp size={15} aria-hidden />:<ChevronsUpDown size={15} aria-hidden />}
      </button>
    </div>
    {searching && <div className="tp-search">
      <input type="search" aria-label="주제명 또는 대화 제목" placeholder="주제명 또는 대화 제목" value={query}
        aria-keyshortcuts="ArrowDown Enter Escape"
        ref={node=>{searchField.current=node;if(node && focusSearchOnOpen.current){focusSearchOnOpen.current=false;node.focus();}}}
        onChange={e=>setQuery(e.currentTarget.value)} />
      {query.trim() && <span aria-hidden="true" className="tp-result-count">{matches.toLocaleString("ko-KR")}건</span>}
      <button type="button" className="tp-tool" aria-label="검색 닫기" onClick={clearSearch}><X aria-hidden size={14} /></button>
    </div>}
    {drafts>0 && <button type="button" className="tp-more" onClick={onList}>목록에서 작성 중인 대화 {drafts}개 보기</button>}
    <span role="status" className="tp-sr">{groups.length}개 묶음, 대화 {matches}개</span>
    {groups.map(group=>{
      const open=expanded(group);
      const label=group.type==="automatic"?"자동 분류":group.type==="native"?"T3 그룹":group.label;
      return <div className="tp-section" data-tp-section={group.key} key={group.key} data-current={group.current || undefined}>
        <button type="button" data-tp-row="heading" className="tp-heading"
          title={label===group.label?label:label+" · "+group.label}
          aria-expanded={open} onClick={()=>toggle(group)}>
          <ChevronRight aria-hidden className="tp-chevron" size={13} />
          <TopicSymbol group={group}/>
          <span dir="auto" className="tp-title">{group.label}</span>
          {!open && group.needs ? <BellRing size={13} role="img" aria-label="확인 필요" className="tp-attention" /> :
            !open && group.running ? <span role="img" className="tp-running" aria-label="작업 중" /> : null}
          <span className="tp-count">{group.items.length}</span>
        </button>
        {open && <div className="tp-threads">
          {group.items.map(row=>
            <button type="button" key={row.id} data-tp-row="thread" data-sidebar-row={row.id} className="tp-thread"
              ref={row.current && revealRef ? node=>revealRef(node,row.id) : undefined}
              aria-current={row.current?"page":undefined} aria-pressed={selectedKeys?.has(row.id)}
              title={row.title} onClick={event=>onOpen(row.id,event)}
              onContextMenu={selectedKeys?.has(row.id)?selectionMenu:undefined}>
              {selectedKeys?.has(row.id) && <Check aria-hidden size={14} className="tp-busy"/>}
              <span dir="auto" className="tp-title">{row.title}</span>
              <StateTag row={row} attention={attentionLabels?.get(row.id)}/>
              {jumpLabels?.has(row.id) && <kbd className="tp-state">{jumpLabels.get(row.id)}</kbd>}
            </button>)}
        </div>}
      </div>;
    })}
    {groups.length===0 && <div className="tp-empty">
      <p>{query?"검색 결과가 없습니다.":filter==="all"?"표시할 대화가 없습니다.":"이 상태의 대화가 없습니다."}</p>
      {(query || filter!=="all") && <button type="button" onClick={()=>{setFilter("all");clearSearch();}}>전체 대화 보기</button>}
    </div>}
    {older>0 && filter!=="open" && <button type="button" className="tp-more" onClick={onLoadMore} disabled={loading}>
      {loading?"대화를 불러오는 중…":failed?"불러오지 못했습니다. 다시 시도":"이전 대화 더 보기 · "+older+"개 남음"}
    </button>}
  </section>;
}
