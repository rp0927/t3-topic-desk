import test from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {groupConversations,topicHint} from "../src/core/topic-index.js";

test("family names join related terminology and keep one-off subjects out",()=>{
  const rows=[
    ["a","신규 투자유치 로드쇼"],["b","다음 분기 사업계획서"],
    ["c","창업 지원 공고"],["d","TIPS 지원 여부"],
    ["e","결제 질문","Devin Max 한도를 비교해 줘"],["f","Gemini Ultra 구독"],
    ["g","X 북마크 폴더"],["h","자료 번역","x_bookmark 추출본"],
    ["i","회사 메일"],["j","자산 프로젝트"],["k","T3 Code 시작하기"],
    ["l","번역 요청","[Grok Ultra](t3://file/4)"],["m","발표 진행","https://t3code.example/"]
  ].map(([id,title,history])=>({id,title,history}));
  const result=groupConversations(rows);
  assert.deepEqual(result,groupConversations(rows.toReversed()));
  assert.deepEqual(result.topics.map(g=>g.ids),[["e","f"],["a","b"],["c","d"],["g","h"]]);
  assert.deepEqual(result.unassigned,["i","j","k","l","m"]);
  assert.equal(new Set([...result.topics.flatMap(t=>t.ids),...result.unassigned]).size,rows.length);
});

test("title and explicit groups win, duplicate IDs do not create votes",()=>{
  const rows=[
    {id:"a",title:"T3 Code 설치",history:"프로톤메일은 참고만"},
    {id:"b",title:"t3code 화면"},
    {id:"a",title:"프로톤메일 받기"},
    {id:"c",title:"t3code 메뉴",nativeGroup:{id:"chosen",name:"직접 정리"}},
    {id:"d",title:"프로톤메일 로그인",nativeGroup:{id:"chosen",name:"직접 정리"}},
    {id:"e",title:"소식지",history:"newsletter 주간"},
    {id:"e",title:"소식지",history:"newsletter 주간"},
    {id:"g",title:"프로톤메일 연결",nativeGroup:{id:"unrelated",name:"직접 정리"}}
  ];
  const {topics,unassigned}=groupConversations(rows);
  assert.deepEqual(topics.map(t=>[t.key,t.ids]),[["native:chosen",["c","d"]],["native:unrelated",["g"]],["t3code",["a","b"]]]);
  assert.deepEqual(unassigned,["e"]);
});

test("use the first request only when it points to one subject",()=>{
  const rows=[
    {id:"1",title:"프로톤메일 유료화"},
    {id:"2",title:"회신 창 분리",history:"ProtonMail 데스크톱 편지창"},
    {id:"3",title:"검색 화면",history:"T3Code와 프로톤메일 양쪽의 예시를 참고"},
    {id:"4",title:"접근성 확인",history:"본문 ".repeat(160)+"프로톤메일"},
    {id:"5",title:"견적 산출",history:"$front-design 자료 폴더 /Users/example/ProtonMail"}
  ];
  const {topics,unassigned}=groupConversations(rows);
  assert.deepEqual(topics.map(t=>t.ids),[["1","2"]]);
  assert.deepEqual(unassigned,["3","4","5"]);
});

test("platform terms are specific, and names in unrelated bodies do not dominate",()=>{
  const rows=[
    {id:"apple",title:"Apple Developer Program 가입"},
    {id:"mac",title:"macOS 데스크톱 동작"},
    {id:"book",title:"용어 사전",history:"오래된 문맥 안에 맥락 표시"},
    {id:"product",title:"T3 Code 디자인",history:"macOS 화면에서 지원 요청"},
    {id:"product2",title:"T3Code 설정"}
  ];
  const {topics,unassigned}=groupConversations(rows);
  assert.deepEqual(topics.map(t=>t.ids),[["apple","mac"],["product","product2"]]);
  assert.deepEqual(unassigned,["book"]);
});

test("project a new session into a matching managed heading without writing membership",()=>{
  const known={id:"g",name:"프로톤메일"};
  const rows=[{id:"1",title:"회신",nativeGroup:known},{id:"2",title:"ProtonMail 일정"}];
  assert.deepEqual(groupConversations(rows).unassigned,["2"]);
  assert.deepEqual(groupConversations(rows,[known]).topics[0].ids,["1","2"]);
  assert.equal(rows[1].nativeGroup,undefined);
  assert.deepEqual(groupConversations(rows,[{...known,name:"변경"}]).unassigned,["2"]);
  assert.deepEqual(groupConversations(rows,[{...known,id:"another"}]).unassigned,["2"]);
});

test("manager instructions and [총괄] never become a shared subject",()=>{
  const prompt=readFileSync(new URL("../dashboard/manager.md",import.meta.url),"utf8").trim();
  const message=body=>prompt+"\n\n현재 위임된 작업 전체에서 동시에 실행하는 하위 작업은 최대 2개다.\n\n## 사용자가 요청한 업무\n"+body;
  const rows=[{id:"1",title:"[총괄] 편집기",history:message("프로톤메일 작성창을 확인해 줘")},
    {id:"2",title:"[총괄] 실적",history:message("분기 영업을 정리해 줘")}];
  assert.deepEqual(groupConversations(rows).topics,[]);
  assert.deepEqual(groupConversations(rows.map(({id,title})=>({id,title}))).unassigned,["1","2"]);
  assert.equal(topicHint(rows[0].history),"protonmail");
  assert.equal(topicHint(rows[1].history),null);
  assert.equal(topicHint(prompt.slice(0,512)),null);
  assert.equal(topicHint(message("T3 Code 프로젝트 설정")),"t3code");
  assert.equal(topicHint(message("가".repeat(520)+" 프로톤메일")),null);
  const related=groupConversations([...rows,{id:"3",title:"프로톤메일 별도 창"}]);
  assert.deepEqual(related.topics.map(t=>[t.key,t.ids]),[["protonmail",["1","3"]]]);
});
