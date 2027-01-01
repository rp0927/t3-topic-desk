import {test} from "node:test";
import assert from "node:assert/strict";
import {createTopicView,topicView} from "../desktop/topic-view.js";
import {topicHint} from "../src/core/topic-index.js";

const g={name:"프로톤메일",id:"old",icon:{name:"mail",color:"teal"}};
const row=(id,props={})=>({id,title:"세션 "+id,section:"settled",updatedAt:"2026-10-"+String(id).padStart(2,"0"),...props});
const rows=[row("1",{nativeGroup:g}),row("2",{nativeGroup:g}),row("3",{section:"active",title:"ProtonMail 미리보기",current:true}),
  row("4",{section:"active",needs:true}),row("5",{section:"pinned"}),row("6",{section:"snoozed"})];
test("a live addition joins an existing managed topic without changing settled or native fields",()=>{
  const source=structuredClone(rows);
  const result=topicView([...rows,rows[3]],[g]);
  assert.deepEqual(result.counts,{all:6,open:4,settled:2});
  assert.deepEqual(result.groups.map(x=>x.label),["고정","개별 대화","프로톤메일"]);
  assert.deepEqual(result.groups.at(-1).items.map(r=>r.id),["3","2","1"]);
  assert.ok(result.groups.every(g=>g.autoOpen));
  assert.deepEqual(rows,source);
  assert.equal(topicView(rows,[g],"open").groups.at(-1).label,"프로톤메일");
  assert.equal(topicView(rows,[g],"settled").matches,2);
  assert.equal(topicView(rows,[g],"all","프로톤 메일").matches,3);
  assert.equal(topicView(rows,[g],"all","미리보기").matches,1);
  assert.equal(topicView(rows,[g],"all","존재하지 않는 단어").matches,0);
});
test("derive a coarse subject only, delete from results on disappearance, and keep native order for pins",()=>{
  const fresh=row("7",{title:"작성창",hint:topicHint("프로톤메일 편집기에서 창 열기")});
  assert.equal(fresh.hint,"protonmail");
  assert.equal(topicHint("tea and ordinary words"),null);
  const add=topicView([fresh,...rows],[g]);
  assert.ok(add.groups.find(t=>t.label==="프로톤메일").items.includes(fresh));
  const changed=topicView(rows.slice(0,2),[g]);
  assert.deepEqual(changed.counts,{all:2,open:0,settled:2});
  assert.equal(changed.groups[0].items.some(r=>r.id==="7"),false);
  assert.deepEqual(topicView([rows[4],row("8",{section:"pinned"})],[]).groups[0].items.map(t=>t.id),["5","8"]);
  assert.equal(topicView([],[]).groups.length,0);
});

test("an orchestration wrapper, named client or model is not the subject",()=>{
  const data=[
    row("1",{title:"[T3 Code: the agent should continue] 계약 정리"}),
    row("2",{title:"[T3 Code: the agent should continue] 투자 검토"}),
    row("3",{title:"Expense records using T3 Code"}),
    row("4",{title:"New landing using T3 Code"}),
    row("5",{title:"문서 작성",hint:topicHint("Claude Max 모델로 제안서 작성")}),
    row("6",{title:"앱 스타일",hint:topicHint("Claude Max 모델로 색상 설정")})
  ];
  const out=topicView(data,[]);
  assert.deepEqual(out.groups.map(g=>g.key),["loose"]);
  assert.equal(out.matches,6);
  assert.equal(topicHint("Claude Max 구독료 한도"),"ai-plans");
  assert.equal(topicHint("T3 Code 프로젝트 사이드바에 대화 추가"),"t3code");
});

test("search by a native label even when every member is pinned",()=>{
  const onlyPins=rows.slice(0,2).map(t=>({...t,section:"pinned"}));
  const filtered=topicView(onlyPins,[g],"all","프로톤 메일");
  assert.equal(filtered.matches,2);
  assert.deepEqual(filtered.groups.map(g=>g.key),["pins"]);
});

test("classification cache leaves selection, status, scope, manual labels, hints and history live",()=>{
  const cached=createTopicView();
  const rows=[row("1",{title:"T3 Code 시작"}),row("2",{title:"T3 code 검토"}),row("3")];
  const equivalent=(input=rows,managed=[],filter="all",query="")=>{
    assert.deepEqual(cached(input,managed,filter,query),topicView(input,managed,filter,query));
  };
  equivalent();
  rows[1].current=true;
  rows[1].section="active";
  rows[0].needs=true;
  rows[0].busy=true;
  equivalent(rows,[],"open","T3");
  equivalent(rows,[],"settled");
  rows[0].section="pinned";
  equivalent();
  rows[0].section="active";
  rows[1].title="다른 내용";
  equivalent();
  rows[1].hint="t3code";
  equivalent();
  rows[1].nativeGroup={name:"사용자 분류",id:"chosen"};
  equivalent();
  rows[1].nativeGroup.name="T3 Code";
  equivalent(rows,[rows[1].nativeGroup]);
  rows[1].nativeGroup.icon={name:"mail",color:"indigo"};
  equivalent(rows,[rows[1].nativeGroup]);
  equivalent(rows.slice(1));
  rows[2].history="T3 Code 검토";
  equivalent();
  rows[2].history="다른 주제";
  equivalent();
  delete rows[2].history;
  equivalent();
});
