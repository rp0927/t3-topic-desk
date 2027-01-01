// These words describe common tasks, UI surfaces and tools across unrelated threads.
const common=new Set(`
앱 애플리케이션 프로그램 웹 사이트 웹사이트 페이지 화면 창 메뉴 버튼 탭 기능 설정 옵션 사용자 사용 방법 안내 설명 사용법 이용
문서 자료 내용 파일 폴더 텍스트 표 표지 제목 본문 문구 이미지 사진 영상 디자인 데이터 정보 데이터베이스 목록 항목 양식 서식
작업 서비스 제품 프로젝트 시스템 도구 코드 개발 구현 테스트 시험 버그 오류 에러 문제 이슈 로그 결과 상세 사항 변경사항
구조 사실 사례 단계 방식 방향 상황 경우 기준 상태 관점 형식 과정 순서 배경 목적 이유 결론 예시 형태 관계 부분 대상 용도 의미 패턴 흐름
모드 워커 스킬 도구명 서브에이전트 에이전트팀 병렬 위임 호출 사용한 활용 활용한 지시 지침 명령 설정값 첨부 첨부파일 북마크
세션 스레드 대화 채팅 메시지 사이드바 플러그인 확장 패널 모델 에이전트 도입 연동 자동화 성능 환경 버전 서버 빌드 배포 설치 실행
메일 이메일 답장 작성창 알림 검색 로그인 계정 모바일 데스크톱 데스크탑 계약서 보고서 보고 회의 회의록 일정 계획 기획 업무 요청
정리 작성 요약 검토 확인 개선 수정 편집 생성 추가 삭제 변경 업데이트 보완 분석 조사 비교 번역 리뷰 점검 관리 정렬 처리 해결 재시도
진행 지원 적용 반영 준비 완료 실패 설계 제안 제공 평가 기록 수집 저장 관련 대한 위한 대해 대해서 통해 참고 대신 기존 신규 새로운 다른
이번 이전 다음 현재 지금 원래 오늘 일간 주간 월간 분기 연간 최신 최근 최종 마지막 처음 중간 실제 실제로 공통 세부 주요 핵심 간단
그냥 우선 이제 조금 특히 한번 이렇게 어떻게 가능한 제대로 자세하게 자세히 정확히 아직 바로바로 해줘 부탁해줘 알려주고 있어 없어 있는 없는
먼저 다시 이어서 바로 계속 여기 이거 이것 아래 위와 같은 함께 그리고 또는 하나 전체 모두 필요한 필요 부탁 부탁해 주세요 알려줘
a an and are as at be by can do for from how in into is it me my of on or our out please that the these this to use using via with you
add analyze build change changes check continue create debug delete edit error errors fix fixing help improve investigate make new review inspect current implementation action actions act role findings work steps result results source
run set setup test tests update write app application apps bug bugs code data design docs document documents feature file files issue issues
login meeting message notes page plan plugin project projects report request search session settings sidebar system task tasks thread tool ui
ai api cli css csv doc docx html js json md pdf ppt pptx sdk sql ts txt url ux web xls xlsx
agent agents assistant sub subagent user worker tools skill skills command mode effort reasoning high low medium xhigh persistent persitent
image images attachment attachments structure fact facts bookmark bookmarks drive sheets gmail jira terminal t3 astra sonnet haiku opus o1 o3 o4
chatgpt claude codex copilot cursor gemini github git google gpt notion openai slack vscode excel word powerpoint figma chrome node python
챗지피티 챗gpt 지피티 아스트라 퍼시스턴트 퍼시스턴트모드 지메일 드라이브 클로드 코덱스 코파일럿 커서 제미나이 깃허브 구글 노션 오픈ai 슬랙 엑셀 워드 파워포인트 피그마 크롬 파이썬
`.trim().split(/\s+/u));

const labels=new Map([["protonmail","프로톤메일"],["t3code","T3 Code"],["xbookmark","X 북마크"]]);
const particle=/(?:으로부터|으로는|에서는|에서도|에서의|에게서|까지|부터|에게|으로|에서|와의|과의|처럼|하고|의|을|를|은|는|이|가|과|와|도|에|로|만)$/u;
const requestEnding=/(?:해주[고기면]|해줘봐|해봐|하세요|합니다|합니다만|주세요|하기|할래|했어|하는|하려고|됩니다|드립니다|줘요?)$/u;
const counter=/^v?\d+(?:년|월|일|시|분|초|주|개|차|호|회|번|명|건|쪽|장)?$/u;
const conjugation=/(?:한다고|하는|하고|해서|하기|해도|해보자|해봐|한|할|해|하게|하며|해주고|하자)$/u;
const order=(a,b)=>a<b?-1:a>b?1:0;

export function cleanTopicText(text,limit) {
  if (typeof text!=="string" || !text) return "";
  // Bound the work before normalization. Never use a URL, address or path as a label.
  const excerpt=text.slice(0,limit).normalize("NFKC");
  if (!/[a-z0-9가-힣]{2}/iu.test(excerpt)) return "";
  return excerpt
    .replace(/!?\[[^[\]\n]*\]\([^\n)]*\)?/gu," | ")
    .replace(/\[(?:t3\s*code|attachments?|images?|files?|첨부(?:\s*파일)?|이미지|사진)\s*:[^\]\n]*\]?/giu," | ")
    .replace(/<(?:attachments?|images?|files?)\b[^>]*>?/giu," | ")
    .replace(/\b(?:[a-z][a-z\d+.-]{0,31}:\/+|www\.|mailto:|data:|blob:)\S+/giu," | ")
    .replace(/(?:^|[\s"'([<\x60])(?:[^\s@"'([<\x60]+@[^\s@]+|(?:~?\/|\.{1,2}\/|[a-z]:\\|[$@]|--)\S+)/giu," | ")
    .replace(/(?:^|\s)(?:skills?|tools?|agents?|스킬|도구|에이전트)\s*[:=]\s*\S+/giu," | ")
    .replace(/\b(?:gpt|chatgpt|claude|gemini|codex|o[134])(?:-[\w.]+)+\b/giu," | ")
    .replace(/\b(?:using|via|with|through|run in)\s+(?:t3[ -]?code|(?:claude|gemini|grok|chatgpt|google|devin|codex)\s+(?:max|pro|ultra|plus))\b/giu," | ")
    .replace(/(?:t3[ -]?code|(?:claude|gemini|grok|chatgpt|google|devin|codex)\s+(?:max|pro|ultra|plus))\s*(?:모델|워커|에이전트)?(?:으?로|를?\s*사용해|로\s*진행|\s*활용해)/giu," | ");
}
function tokenize(text,title,vocabulary) {
  const source=cleanTopicText(text,title?256:768)
    .replace(/(?<![\p{L}\p{N}])(?:x|twitter|트위터)[ _-]*(?:북마크|bookmarks?)(?![a-z0-9])/giu,"XBookmark")
    .replace(/(?<![\p{L}\p{N}])(?:프로톤[ _-]*메일|proton[ _-]*mail)(?![a-z0-9])/giu,"ProtonMail")
    .replace(/(?<![\p{L}\p{N}])(?:티쓰리[ _-]*코드|t3[ _-]*code)(?![a-z0-9])/giu,"T3Code");
  const words=[];
  let end=0;
  for (const match of source.matchAll(/[a-z0-9가-힣]+/giu)) {
    const raw=match[0],key=raw.toLowerCase();
    vocabulary.add(key);
    const separator=source.slice(end,match.index);
    end=match.index+raw.length;
    const quoted=/["'‘“「『【[*\x60]$/u.test(separator) && /["'’”」』】\]*\x60]/u.test(source.charAt(end));
    words.push({raw,key,adjacent:/^[ \t_-]+$/u.test(separator),quoted});
    if (words.length>=(title?24:64)) break;
  }
  return words;
}

// For ambiguous single-syllable particles, require corroboration from another
// spelling or a known stem. The same syllable can be part of a product name.
function stemsFor(vocabulary) {
  const stems=new Set(),seen=new Set();
  for (const word of vocabulary) {
    const stem=word.replace(particle,"");
    if (stem===word || stem.length<2) continue;
    if (word.length-stem.length>1 || vocabulary.has(stem) || seen.has(stem) ||
        common.has(stem) || /[a-z0-9]$/u.test(stem)) stems.add(stem);
    seen.add(stem);
  }
  return stems;
}

function wordFor({key,raw,quoted},stems) {
  const stem=key.replace(particle,"");
  const inflected=stem!==key && stems.has(stem);
  if (counter.test(stem) || common.has(key.replace(conjugation,""))) return null;
  if (inflected) {
    if (key.slice(stem.length)==="로" || key.slice(stem.length)==="으로") return null;
    key=stem;
    raw=raw.slice(0,key.length);
  }
  if (key.length<2 || key.length>32 || common.has(key) || requestEnding.test(key) ||
      /^(?:[a-f0-9]{12,}|[a-z]{2})$/u.test(key)) return null;
  const named=quoted || labels.has(key) || /[a-z][A-Z]|^[A-Z]{3,}$|[a-zA-Z가-힣]\d|\d[a-zA-Z가-힣]/u.test(raw);
  const prominent=(inflected && key.length>=3) || /^[A-Z][a-z]{2}/u.test(raw);
  return {key,label:labels.get(key) ?? raw,named,prominent};
}

// Each bit outweighs every lower-priority hint combined.
function priority(title,named,phrase,prominent) {
  return (title?16:0)+(named?8:0)+(phrase?4:0)+(prominent?2:0);
}

function preferred(a,b) {
  return !b || a.quality>b.quality || (a.quality===b.quality && a.label<b.label);
}

function collect(doc,words,title,stems) {
  // One vote per ID and normalized term, including duplicate rows and repeated text.
  function offer(key,label,named,phrase,prominent) {
    const quality=priority(title,named,phrase,prominent)+(/[A-Z]/u.test(label)?1:0);
    const term={key,label,named,phrase,prominent,title,quality};
    if (preferred(term,doc.get(key))) doc.set(key,term);
  }
  let previous=null,first=true;
  for (let i=0;i<words.length;i++) {
    const token=words[i];
    const instrument=(token.adjacent && /^(?:using|with|via)$/u.test(words[i-1]?.key)) ||
      (/[을를]$/u.test(token.key) && /^(?:통해|(?:사용|활용|이용)(?:해|한|하))/u.test(words[i+1]?.key));
    const word=instrument?null:wordFor(token,stems);
    if (word) {
      word.prominent ||= first;
      offer(word.key,word.label,word.named,false,word.prominent);
      if (previous && token.adjacent && previous.key!==word.key && previous.key.length+word.key.length<=32) {
        offer(previous.key+word.key,previous.label+" "+word.label,false,true,previous.prominent);
      }
      first=false;
    }
    previous=word;
  }
}

function indexTerms(docs) {
  const index=new Map();
  for (const doc of docs.values()) for (const term of doc.values()) {
    let entry=index.get(term.key);
    if (!entry) {
      entry={key:term.key,best:term,count:0,titles:0,prominent:0,named:false,phrase:false};
      index.set(term.key,entry);
    }
    entry.count++;
    if (term.title) entry.titles++;
    if (term.prominent) entry.prominent++;
    if (term.named) entry.named=true;
    if (term.phrase) entry.phrase=true;
    if (preferred(term,entry.best)) entry.best=term;
  }
  return index;
}

function rankedTerms(doc,index) {
  const choices=[];
  for (const term of doc.values()) {
    const entry=index.get(term.key);
    if (entry.count<2) continue;
    // Unmarked text found only in histories needs a repeated, prominent subject.
    if (!entry.titles && !entry.named && (entry.prominent<2 || entry.key.length<3)) continue;
    const rank=priority(term.title,entry.named,entry.phrase,term.prominent)+(entry.titles?1:0);
    choices.push({entry,rank});
  }
  return choices.sort((a,b)=>b.rank-a.rank || b.entry.titles-a.entry.titles ||
    b.entry.count-a.entry.count || order(a.entry.key,b.entry.key)).map(c=>c.entry);
}

// Each topic has a single shared anchor. Mentions in a bridge thread can never
// transitively join two independent subjects. Ordering is independent of locale.
export function clusterTopics(threads) {
  const docs=new Map(),vocabulary=new Set(),rows=[];
  for (const {id,title,history} of threads) {
    if (typeof id!=="string") continue;
    if (!docs.has(id)) docs.set(id,new Map());
    rows.push({doc:docs.get(id),title:tokenize(title,true,vocabulary),history:tokenize(history,false,vocabulary)});
  }
  const stems=stemsFor(vocabulary);
  for (const row of rows) {
    collect(row.doc,row.title,true,stems);
    collect(row.doc,row.history,false,stems);
  }
  const index=indexTerms(docs),winners=new Map(),unassigned=[],topics=[];
  for (const id of [...docs.keys()].sort()) {
    const doc=docs.get(id);
    const [winner]=rankedTerms(doc,index);
    // An explicit name in the title outranks incidental history or a common noun.
    const conflict=winner && (!winner.named || !doc.get(winner.key).title) &&
      [...doc.values()].some(t=>t.title && t.named);
    if (!winner || conflict) unassigned.push(id);
    else {
      if (!winners.has(winner)) winners.set(winner,[]);
      winners.get(winner).push(id);
    }
  }
  for (const [winner,ids] of winners) {
    if (ids.length<2) { unassigned.push(...ids); continue; }
    const {key,best:{label}}=winner;
    const terms=[label];
    for (const candidate of rankedTerms(docs.get(ids[0]),index)) {
      if (key.includes(candidate.key) || candidate.key.includes(key)) continue;
      if (ids.every(id=>docs.get(id).get(candidate.key)?.title)) terms.push(candidate.best.label);
      if (terms.length===3) break;
    }
    topics.push({key,label,ids,terms});
  }
  return {topics:topics.sort((a,b)=>order(a.key,b.key)),unassigned:unassigned.sort()};
}
