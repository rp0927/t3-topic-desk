import {clusterTopics,cleanTopicText} from "./topics.js";

// These are topic aliases, not thread IDs. Require a subject, not just a shared
// task verb. A named product in the title takes priority over a passing mention.
const families = [
  ["t3code","T3 Code",/(?:^|[^a-z0-9])(?:t3[ _-]*code|티쓰리[ _-]*코드)(?![a-z0-9])/iu],
  ["protonmail","프로톤메일",/(?:^|[^a-z0-9가-힣])(?:proton[ _-]*mail|프로톤[ _-]*메일)(?![a-z0-9])/iu],
  ["x-bookmarks","X 북마크",/(?:^|[^a-z0-9])(?:x|twitter|트위터)[ _-]*(?:bookmarks?|북마크)/iu],
  ["apple-platform","Apple·macOS",/(?:\bmacos\b|(?:^|\s)맥(?:북|\s*(?:앱|네이티브|미니|스튜디오|os))|(?:애플|apple)\s*(?:개발자|developer)\s*(?:프로그램|program)|\bmac\s+app\b)/iu],
  ["newsletters","뉴스레터",/(?:뉴스[ -]?레터|\bnewsletters?\b)/iu],
  ["startup-programs","창업 지원사업",/(?:창업[ ·]*(?:지원|진흥원|공고|사업화)|모두의\s*창업|초격차\s*(?:스타트업|.*?과제)|\b(?:dips|tips)\s*(?:과제|지원|선정|공고))/iu],
  ["business-planning","투자유치·사업계획",/(?:투자\s*유치|사업\s*계획서|\b(?:rcps|pre[- ]?ipo)\b|상환전환우선주|\bpitch[ -]?deck\b)/iu],
  ["ai-plans","AI 요금제·한도",/(?:\b(?:grok|devin|claude|google|chatgpt|gemini|codex)\s+(?:ultra|max|pro|plus|team)\b|(?:grok|devin|claude|chatgpt|gemini|codex|클로드|코덱스|챗지피티|그록|제미나이).{0,24}(?:요금제|구독료|사용량\s*한도|rate limit)|(?:요금제|구독료|사용량\s*한도|rate limit).{0,24}(?:grok|devin|claude|chatgpt|gemini|codex|클로드|코덱스|챗지피티|그록|제미나이))/iu]
];

// Ignore the dashboard's fixed title tag and coordinator instructions. Only
// the first bounded excerpt of the actual request contributes to a topic.
function topicContent(value,limit) {
  if (typeof value!=="string") return "";
  if (limit===256) return value.slice(0,limit+12).replace(/^\s*\[총괄\]\s*/u,"");
  if (!value.startsWith("당신은 T3 Code에서 사용자의 여러 업무를 조율하는 총괄 에이전트다.")) return value;
  const wrapper=value.slice(0,4096).match(/\n\n현재 위임된 작업 전체에서 동시에 실행하는 하위 작업은 최대 [1-3]개다\.\n\n## 사용자가 요청한 업무\n/u);
  // An excerpt may end in the instructions. Never classify the wrapper itself.
  return wrapper ? value.slice(wrapper.index+wrapper[0].length,wrapper.index+wrapper[0].length+limit) : "";
}

function subject(value,limit) {
  return typeof value==="string" ? cleanTopicText(topicContent(value,limit),limit)
    .replace(/\[[^\]\n]*\]\([^)]+\)|[a-z][\w+.-]*:\/\/\S+|\S+@\S+|(?:^|\s)(?:~?\/|\.\.?\/)\S+|\b[a-f0-9]{16,}\b/giu," ")
    .replace(/(?:^|\s)\$[\w-]+|\b(?:workers?|gpt-?[\d.]*|astra|persistent|persitent|pstack)\b/giu," ")
    .replace(/\s+/gu," ").trim() : "";
}

function familyOf(row) {
  const title=subject(row.title,256);
  const hits=families.filter(([, ,test])=>test.test(title));
  if (hits.length) return hits.length===1 ? hits[0] : null;
  const hint=families.find(([key])=>key===row.hint);
  if (hint) return hint;
  const firstRequest=subject(row.history,512);
  if (!firstRequest) return null;
  const matches=families.filter(([, ,test])=>test.test(firstRequest));
  // An incidental reference later in a prompt should not classify an unrelated title.
  return matches.length===1 && matches[0][2].test(firstRequest.slice(0,140)) ? matches[0] : null;
}

// A viewer can remember this coarse label without retaining any message text.
export function topicHint(request) {
  return familyOf({history:request})?.[0] ?? null;
}

// Native metadata and labels are read-only. A hand-made group never exchanges
// members with an automatic one even if their displayed names coincide.
export function groupConversations(threads,managed=[]) {
  const native=new Map(), buckets=new Map(), documents=new Map(), resolved=new Set();
  for (const row of threads) {
    if (!row || typeof row.id!=="string" || !row.id) continue;
    if (!documents.has(row.id)) documents.set(row.id,row);
    const g=row.nativeGroup;
    if (!g || typeof g.id!=="string" || !g.id || typeof g.name!=="string" || !g.name.trim() || resolved.has(row.id)) continue;
    const key="native:"+g.id;
    if (!native.has(key)) native.set(key,{key,label:g.name,ids:[],terms:[g.name]});
    native.get(key).ids.push(row.id);
    resolved.add(row.id);
  }
  for (const [id,row] of documents) {
    if (resolved.has(id)) continue;
    const family=familyOf(row);
    if (!family) continue;
    const [key,label]=family;
    if (!buckets.has(key)) buckets.set(key,{key,label,ids:[],terms:[label]});
    buckets.get(key).ids.push(id);
  }
  const topics=[...native.values()];
  // A local install may know which native headings it created. Fold new rows
  // into those headings for display only. Do not infer ownership from a name.
  const trusted=new Map();
  for (const ref of managed) {
    const found=native.get("native:"+ref.id);
    if (found && found.label===ref.name) trusted.set(ref.name,trusted.has(ref.name)?null:found);
  }
  for (const group of buckets.values()) {
    const existing=trusted.get(group.label);
    if (existing) existing.ids.push(...group.ids);
    else if (group.ids.length>=2) topics.push(group);
    else continue;
    for (const id of group.ids) resolved.add(id);
  }
  const remaining=[...documents.values()].filter(row=>!resolved.has(row.id));
  const inferred=clusterTopics(remaining.map(row=>({
    id:row.id,title:subject(row.title,256),history:subject(row.history,512)
  })));
  for (const group of inferred.topics) topics.push({...group,key:"term:"+group.key});
  for (const group of topics) group.ids.sort();
  topics.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
  return {topics,unassigned:inferred.unassigned};
}
