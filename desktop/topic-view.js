import {groupConversations} from "../src/core/topic-index.js";

// One immutable row per scoped thread. Native shelves and their ordering remain
// untouched. A changing filter must never cause a topic to split or be renamed.
export function topicView(rows,managed,filter="all",query="") {
  return project(rows,managed,filter,query,groupConversations);
}

// One entry per mounted sidebar. Typing into Search and changing a run's status
// should not tokenize every title again. Keep no message or request bodies.
export function createTopicView() {
  let latest;
  const classify=(rows,managed)=>{
    if (rows.some(row=>row.history)) {
      latest=undefined;
      return groupConversations(rows,managed);
    }
    const signature=JSON.stringify([managed.map(g=>[g.id,g.name]),
      rows.map(t=>[t.id,t.title,t.hint,t.nativeGroup?.id,t.nativeGroup?.name])]);
    if (latest?.signature!==signature) {
      latest={signature,topics:groupConversations(rows,managed)};
    }
    return latest.topics;
  };
  return (rows,managed,filter="all",query="")=>project(rows,managed,filter,query,classify);
}

function project(rows,managed,filter,query,classify) {
  const unique=new Map();
  for(const row of rows) if(row.id && !unique.has(row.id)) unique.set(row.id,row);
  const all=[...unique.values()];
  const counts={all:all.length,open:0,settled:0};
  for(const row of all) counts[row.section==="settled"?"settled":"open"]++;
  const classified=classify(all.filter(r=>r.section!=="pinned"),managed);
  const pins=all.filter(r=>r.section==="pinned").map(r=>r.id);
  const buckets=[
    {key:"pins",label:"고정",ids:pins},
    ...classified.topics,
    {key:"loose",label:"개별 대화",ids:classified.unassigned}
  ];
  const fold=s=>s.normalize("NFKC").toLowerCase().replace(/\s+/gu,"");
  const term=fold(query);
  const groups=[];
  let matches=0;
  for(const g of buckets) {
    const topicHit=!term || fold(g.label).includes(term);
    const items=[];
    for(const id of g.ids) {
      const t=unique.get(id);
      if(!t || (filter!=="all" && (t.section==="settled")!==(filter==="settled"))) continue;
      if(topicHit || fold(t.title).includes(term) || (t.nativeGroup && fold(t.nativeGroup.name).includes(term))) items.push(t);
    }
    if(!items.length) continue;
    const recent=(a,b)=>b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
    if(g.key!=="pins") items.sort((a,b)=>Number(b.needs)-Number(a.needs) ||
      Number(a.section==="settled")-Number(b.section==="settled") || recent(a,b));
    const current=items.some(t=>t.current),needs=items.some(t=>t.needs),running=items.some(t=>t.busy);
    const latest=items.reduce((s,t)=>s>t.updatedAt?s:t.updatedAt,"");
    const native=items.find(t=>t.nativeGroup)?.nativeGroup;
    const type=g.key==="pins"?"pinned":g.key==="loose"?"loose":g.key.startsWith("native:")?"native":"automatic";
    const priority=type==="pinned"?0:needs?1:type==="loose"?4:running?2:3;
    groups.push({key:g.key,label:g.label,type,items,current,needs,running,latest,priority,
      icon:native?.icon??null,autoOpen:!!term || current || needs || running || type==="pinned"});
    matches+=items.length;
  }
  groups.sort((a,b)=>a.priority-b.priority || b.latest.localeCompare(a.latest) || a.key.localeCompare(b.key));
  if(groups.length===1) groups[0].autoOpen=true;
  return {groups,counts,matches};
}
