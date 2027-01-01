import { Component, memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import ChatMarkdown from "~/components/ChatMarkdown";
import { MessageCopyButton } from "~/components/chat/MessageCopyButton";
import { MessageAuthorHeading, MESSAGE_HEADING_LEVEL, TimelineRowTimestamp } from "~/components/chat/TimelineRowParts";
import { useClientSettings } from "~/hooks/useSettings";
import { useAssistantMessageText, useThreadHistory, useThreadStatus } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { threadEnvironment } from "~/state/threads";
import type { PublicMessage } from "./data";
import "./native-transcript.css";

const userMarkdown = { userMessage: true, leadingWhitespace: true } as const;
type Scope = { threadRef: ScopedThreadRef; projectId: ProjectId; cwd: string };
export type NativeReading = Scope & {
  threadId: string;
  messages: PublicMessage[];
  progress: { text: string; at: string } | null;
  streaming: { id: string; text: string; at: string } | null;
  native: boolean;
  sync: () => void;
  hasEarlier: boolean;
  running: boolean;
  showEarlier: () => void;
  openOriginal: () => void;
  jump: number;
};

// A single unsupported block must leave adjacent turns, copy and navigation usable.
class MarkdownBoundary extends Component<{children:ReactNode; source:string}, {failed:boolean}> {
  override state = {failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <div className="td-safe-text"><span role="status">서식을 불러오지 못해 원문을 표시합니다.</span>{this.props.source}</div>;
  }
}

const Body = memo(function Body({ scope, text, user, streamingId }: {
  scope: Scope; text: string; user: boolean; streamingId?: string;
}) {
  return <MarkdownBoundary source={text}>
    <ChatMarkdown
      text={text}
      cwd={scope.cwd}
      threadRef={scope.threadRef}
      projectId={scope.projectId}
      environmentId={scope.threadRef.environmentId}
      headingLevelOffset={MESSAGE_HEADING_LEVEL}
      lineBreaks={user || shouldPreserveAssistantLineBreaks(text)}
      parseRawHtml={false}
      {...(user ? {extensions:userMarkdown, className:"text-message-foreground user-message-markdown"} :
        {renderInsights:true, previewMarkdownFences:true})}
      {...(streamingId ? {streamingId, isStreaming:true} : {})}
    />
  </MarkdownBoundary>;
});

function LiveText({reading, update}: {reading:NativeReading;update:NonNullable<NativeReading["streaming"]>}) {
  const live = useAssistantMessageText(reading.threadRef, update.id);
  return <article className="td-live relative min-w-0 px-1 py-0.5">
    <MessageAuthorHeading>답변 작성 중</MessageAuthorHeading>
    <div className="td-note">답변 작성 중</div>
    <Body scope={reading} text={live || update.text} user={false} streamingId={update.id} />
  </article>;
}

function Turn({message, scope, last, openOriginal}: {
  message:PublicMessage; scope:Scope; last:boolean; openOriginal:()=>void;
}) {
  const format=useClientSettings(s=>s.timestampFormat);
  const user=message.role==="user";
  const [expanded, setExpanded]=useState(false);
  const long=user && (message.text.length>1100 || message.text.split("\n").length>13);
  return <article data-role={message.role} data-latest={last ? "true" : undefined}
    className={"group/timeline-row td-turn "+(user?"flex flex-col items-end":"relative min-w-0 px-1 py-0.5")}>
    {message.scheduled && <div className="td-note">예약 작업</div>}
    <div className={user?"relative min-w-0 max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground":"min-w-0"}
        data-user-message-bubble={user?"":undefined}>
      <MessageAuthorHeading>{user?"내 메시지":"답변"}</MessageAuthorHeading>
      {message.attachmentCount ? <button type="button" className="td-attachment" onClick={openOriginal}>
        첨부 {message.attachmentCount}개 · 원본에서 열기
      </button> : null}
      {message.text && <div data-td-folded={long && !expanded || undefined}>
        <Body scope={scope} text={message.text} user={user} />
      </div>}
      {long && <button className="td-expand" type="button" aria-expanded={expanded}
        onClick={()=>setExpanded(value=>!value)}>{expanded?"접기":"전체 지시 보기"}</button>}
    </div>
    <div className="td-meta mt-1.5 flex items-center gap-1">
      {message.at && <TimelineRowTimestamp createdAt={message.at} timestampFormat={format} alwaysVisible />}
      {message.text && <MessageCopyButton text={message.text} variant="ghost" label={user?"지시 복사":"답변 복사"} />}
    </div>
  </article>;
}

export function NativeTranscript({reading}: {reading:NativeReading}) {
  const root=useRef<HTMLDivElement>(null);
  const pinned=useRef(true);
  const history=useThreadHistory(reading.threadRef);
  const live=useThreadStatus(reading.threadRef)==="live";
  const load=useAtomCommand(threadEnvironment.loadEarlierHistory,{reportFailure:false});
  const [loading,setLoading]=useState(false);
  const [failed,setFailed]=useState(false);
  const pending=useRef<AbortController|null>(null);
  const refresh=useEffectEvent(()=>reading.sync());
  useEffect(()=>{
    if(live && !reading.native) refresh();
  },[live,reading.native]);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  const gap=history.gaps?.at(-1);
  const canPage=Boolean(live && (history.hasMoreHistory || history.historyCursor || gap || history.error));
  async function earlier() {
    if(pending.current || history.loading) return;
    if(reading.hasEarlier) {reading.showEarlier();return;}
    if(!canPage) return;
    const operation=new AbortController();
    pending.current=operation;
    setLoading(true);
    setFailed(false);
    try {
      const {threadId,environmentId}=reading.threadRef;
      const result=await load({environmentId,input:{threadId,...(gap ? {gapSeamItemId:gap.seamItemId} : {})}},
        {signal:operation.signal});
      if(operation.signal.aborted) return;
      if(result._tag!=="Success") {setFailed(true);return;}
      reading.showEarlier();
    } catch {
      if(!operation.signal.aborted) setFailed(true);
    } finally {
      pending.current=null;
      if(!operation.signal.aborted) setLoading(false);
    }
  }
  const position=useRef<{first:string|undefined; jump:number; height:number; count:number}|null>(null);
  const {messages,streaming,progress}=reading;
  const last=messages.findLastIndex(m=>m.role==="assistant");
  const first=messages[0]?.id;
  useLayoutEffect(()=>{
    const el=root.current;
    if(!el) return;
    const previous=position.current;
    const latest=el.querySelector<HTMLElement>('[data-latest="true"]');
    if(!previous || previous.jump!==reading.jump) {
      const showAnswer=previous || (!streaming && !progress && last===messages.length-1);
      if(latest && showAnswer) el.scrollTop+=latest.getBoundingClientRect().top-el.getBoundingClientRect().top-12;
      else el.scrollTop=el.scrollHeight;
    } else if(previous.first!==first && previous.count<messages.length &&
        messages.some(m=>m.id && m.id===previous.first)) {
      el.scrollTop+=el.scrollHeight-previous.height;
    } else if(pinned.current) el.scrollTop=el.scrollHeight;
    position.current={first,jump:reading.jump,height:el.scrollHeight,count:messages.length};
    pinned.current=el.scrollHeight-el.scrollTop-el.clientHeight<36;
  },[reading, first, last, messages, streaming, progress]);
  useLayoutEffect(()=>{
    const el=root.current;
    if(!el || !el.firstElementChild) return;
    const watcher=new ResizeObserver(()=>{
      if(pinned.current) el.scrollTop=el.scrollHeight;
      if(position.current) position.current.height=el.scrollHeight;
    });
    watcher.observe(el.firstElementChild);
    return ()=>watcher.disconnect();
  },[]);
  return <div ref={root} role="region" aria-label="대화 내용" tabIndex={0} className="td-native-transcript"
    onScroll={event=>{const el=event.currentTarget;pinned.current=el.scrollHeight-el.scrollTop-el.clientHeight<36;}}>
    <div className="td-content mx-auto w-full min-w-0 max-w-(--chat-content-max-width)">
      {(reading.hasEarlier || canPage || loading || failed) && <button className="td-earlier" type="button"
          disabled={loading||history.loading} onClick={()=>void earlier()}>
        {loading || history.loading ? "이전 대화 불러오는 중…" :
         failed || history.error ? "이전 메시지 다시 불러오기" : "이전 메시지 더 보기"}
      </button>}
      {messages.map((m,i)=><Turn key={m.id??[m.at,m.role,i].join(":")} message={m} scope={reading}
        last={i===last} openOriginal={reading.openOriginal} />)}
      {progress && <article className="td-live relative min-w-0 px-1 py-0.5">
        <div className="td-note">진행 보고</div>
        <Body scope={reading} text={progress.text} user={false}/>
      </article>}
      {streaming && <LiveText reading={reading} update={streaming}/>}
      {!messages.length && !progress && !streaming && <div role="status" className="td-empty">
        {reading.running?"작업 중입니다. 공개된 진행 보고가 도착하면 여기에 표시됩니다.":"최근 내역에 표시할 답변이 없습니다."}
        <button type="button" className="td-earlier" onClick={reading.openOriginal}>원본 대화 열기</button>
      </div>}
    </div>
  </div>;
}
