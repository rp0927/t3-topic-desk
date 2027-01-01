import test from "node:test";
import assert from "node:assert/strict";
import {clusterTopics} from "../src/core/topics.js";

function check(threads) {
  const before=structuredClone(threads);
  const result=clusterTopics(threads);
  assert.deepEqual(threads,before);
  assert.deepEqual(clusterTopics([...threads].reverse()),result);
  const {topics,unassigned}=result;
  assert.deepEqual([...topics.flatMap(t=>t.ids),...unassigned].sort(),[...new Set(threads.map(t=>t.id))].sort());
  assert.equal(new Set(topics.map(t=>t.key)).size,topics.length);
  for (const topic of topics) {
    assert.ok(topic.key && topic.label && topic.ids.length>=2);
    assert.ok(topic.terms.length && topic.terms.every(term=>typeof term==="string" && term.length));
    assert.equal(new Set(topic.terms).size,topic.terms.length);
  }
  return result;
}

test("cross-script aliases and normalized title-only threads keep separate topics",()=>{
  const {topics,unassigned}=check([
    {id:"mail-1",title:"프로톤메일 작성창 개선"},
    {id:"code-1",title:"Ｔ３ Code 사이드바"},
    {id:"mail-2",title:"ProtonMail 답장 편집"},
    {id:"code-2",title:"t3code 세션 묶음"},
    {id:"doc",title:"문서 검토"},
    {id:"app",title:"앱 개선"}
  ]);
  assert.deepEqual(topics.map(t=>[t.label,t.ids]),[
    ["프로톤메일",["mail-1","mail-2"]],["T3 Code",["code-1","code-2"]]
  ]);
  assert.deepEqual(unassigned,["app","doc"]);
});

test("unseen product names, particles and phrases work without a project dictionary",()=>{
  const {topics,unassigned}=check([
    {id:"a",title:"새 제품 QuillHarbor의 첫 화면을 바꿔줘"},
    {id:"b",title:"모바일에서 quillharbor 알림 설정 확인"},
    {id:"c",title:"별빛정원에서 인쇄 오류"},
    {id:"d",title:"별빛정원의 정산 내역"},
    {id:"e",title:"Copper Finch 배포"},
    {id:"f",title:"Copper Finch 검색"},
    {id:"g",title:"Copper Meadow 계산서"},
    {id:"h",title:"Copper Meadow 레이아웃"},
    {id:"i",title:"지역 난방 효율 실험"},
    {id:"j",title:"지역 난방 비용 예측"}
  ]);
  const group=id=>topics.find(t=>t.ids.includes(id));
  assert.deepEqual(group("a").ids,["a","b"]);
  assert.equal(group("a").label,"QuillHarbor");
  assert.deepEqual(group("c").ids,["c","d"]);
  assert.equal(group("c").label,"별빛정원");
  assert.deepEqual(group("e").ids,["e","f"]);
  assert.equal(group("e").label,"Copper Finch");
  assert.equal(group("g").label,"Copper Meadow");
  assert.equal(group("i").label,"지역 난방");
  assert.deepEqual(unassigned,[]);
});

test("bounded user text helps generic titles, but cannot override a repeated title or connect two topics",()=>{
  const {topics,unassigned}=check([
    {id:"a",title:"바로 이어서 해줘",history:"QuillHarbor에서 구독 오류가 발생했어"},
    {id:"b",title:"결제 화면 검토",history:"quillharbor의 카드 등록이 안 돼"},
    {id:"c",title:"MoonThistle 알림",history:"QuillHarbor도 나중에 참고해줘"},
    {id:"d",title:"MoonThistle 계정 설정"},
    {id:"e",title:"다른 문서",history:"  ".repeat(3000)+"QuillHarbor"},
    {id:"f",title:"확인해 줘",history:"MoonThistle 작업을 계속하자"}
  ]);
  assert.deepEqual(topics.find(t=>t.ids.includes("a")).ids,["a","b"]);
  assert.deepEqual(topics.find(t=>t.ids.includes("c")).ids,["c","d","f"]);
  assert.deepEqual(unassigned,["e"]);
});

test("a repeated name can occur in the middle of two different user sentences",()=>{
  const {topics}=check([
    {id:"a",title:"오류 확인",history:"어제 작업하던 별빛정원의 설정을 수정해줘"},
    {id:"b",title:"로그인 개선",history:"기기로 접속한 별빛정원에서 문제가 나와"},
    {id:"c",title:"설정 확인",history:"공급망 자료에서 Copper Finch 금액을 뽑아줘"},
    {id:"d",title:"요약해줘",history:"내일 Copper Finch 대표님 회의야"}
  ]);
  assert.deepEqual(topics.map(t=>[t.label,t.ids]),[
    ["Copper Finch",["c","d"]],["별빛정원",["a","b"]]
  ]);
});

test("repeated generic tasks, tools, URLs and isolated subjects are not topics",()=>{
  const rows=[
    "문서 검토 및 수정 부탁해","문서 검토와 내용 정리","새 앱 개선","다른 앱 개선",
    "Codex로 계약서 검토해줘","Codex로 디자인 개선해줘","Claude Code 앱 개발","Claude Code 코드 리뷰",
    "ChatGPT 요약 요청","ChatGPT 문서 작성","검토해 주세요","수정해 주세요","자료 정리","자료 작성",
    "Review project documents","Review app changes","Fix login bug in VS Code","Fix build error in VS Code",
    "프로톤메일 작성창","T3 Code 사이드바","https://example.org/a 문서","https://example.org/b 앱"
  ].map((title,i)=>({id:String(i),title}));
  assert.deepEqual(check(rows).topics,[]);
});

test("common prose, model instructions and tool invocations carry no subject evidence",()=>{
  const cases=[
    ["계약서 구조 검토","서버 구조 변경"],
    ["문서 검토 with T3 Code","앱 개선 using T3 Code"],
    ["T3 Code로 문서 검토","T3 Code를 이용해 앱 개선"],
    ["T3 Code를 사용해서 파일 검토","T3 Code를 통해 회의 준비"],
    ["주간 보고 준비","주간 회의 기록"],
    ["자료 정리","알림 변경","조금 더 자세하게 설명해서 실제로 보여줘! ".repeat(40),"조금 더 자세하게 설명해서 실제로 보여줘! ".repeat(40)],
    ["앱 개선","파일 검토","에이전트 3개를 병렬로 사용해줘","에이전트 3개를 병렬로 사용해줘"],
    ["문서 검토","앱 개선","Act as the implementation sub-agent for this task.","Act as the implementation sub-agent for this task."],
    ["`$helper-skill` 문서 정리","`$helper-skill` 앱 개선"],
    ["사실 확인 요청","자료 정리","","사실 앞서 언급한 표를 확인해줘"],
    ["문서 검토","앱 개선","기존 구조와 사실 확인","기존 구조와 사실 분석"],
    ["2026년 1월 계약서 검토","2026년 1월 앱 개선"],
    ["문서 검토","앱 개선","gpt-6.3-astra persitent로 작업해줘","astra persitent로 해줘"],
    ["astra persistent 모드로 자료 작성","astra persistent 모드로 오류 수정"],
    ["$helper-prep 문서 검토","$helper-prep 앱 개발"],
    ["사용 방법","알림 오류","/optic-lint --quick 문서 정리","/optic-lint --quick 앱 개선"],
    ["[T3 Code: the agent in T3 thread A sent this message, not the user.] 문서 검토",
     "[T3 Code: the agent in T3 thread B sent this message, not the user.] 앱 개선"],
    ["도구: SkyHelper 문서 검토","도구: SkyHelper 앱 개선"],
    ["Claude Code로 검토","ChatGPT를 사용한 개발","Use a sub-agent for this task.","Use a sub-agent for this task."]
  ];
  for (const [a,b,x,y] of cases) {
    const {topics}=check([{id:"one",title:a,history:x},{id:"two",title:b,history:y}]);
    assert.deepEqual(topics,[],a+" / "+b);
  }
});

test("custom URI schemes, attachment labels and file paths are excluded without discarding the subject",()=>{
  for (const [first,second] of [
    ["t3://attachment/AlphaBundle/321","t3://attachment/BetaBundle/892"],
    ["![ReviewFile](t3://files/beta.png)","[ReviewFile](file:///tmp/a.pdf)"],
    ["[ReviewFile](plugin://helper)","[ReviewFile](app://other)"],
    ["file:///shared/DocPack/1.pdf","/shared/DocPack/2.pdf"],
    ["[Attachment: PaperPack.pdf]","[Attachment: PaperPack.pptx]"],
    ["[첨부 파일: PaperPack.pdf]","[첨부 파일: PaperPack.pptx]"],
    ["[Image: PaperPack.png]","[Image: PaperPack.jpg]"],
    ["<attachment name=\"PilotWing.png\" />","<attachment name=\"PilotWing.txt\" />"]
  ]) {
    const {topics}=check([{id:"1",title:first+" 문서 검토"},{id:"2",title:second+" 앱 개선"}]);
    assert.deepEqual(topics,[],first+" / "+second);
  }
  const {topics}=check([
    {id:"1",title:"[Photo](t3://img/xy) BrookThorn 사진 편집"},
    {id:"2",title:"BrookThorn 계정 설정",history:"t3://attachments/a"}
  ]);
  assert.deepEqual(topics.map(t=>t.terms),[["BrookThorn"]]);
});

test("distinct named titles resist incidental history and shared ordinary nouns",()=>{
  const {topics,unassigned}=check([
    {id:"one",title:"MoonSpire 결산",history:"BrookThorn도 참고해줘"},
    {id:"two",title:"RainDrop 온보딩",history:"BrookThorn도 참고해줘"},
    {id:"three",title:"BrookThorn 로그인"},
    {id:"four",title:"BrookThorn 배포"},
    {id:"five",title:"DuneCast 여행 계획"},
    {id:"six",title:"FjordPath 여행 가이드"}
  ]);
  assert.deepEqual(topics.map(t=>t.ids),[["four","three"]]);
  assert.deepEqual(unassigned,["five","one","six","two"]);
});

test("quoted subjects, multiword spellings and supporting terms stay readable",()=>{
  const {topics}=check([
    {id:"a",title:"**Copper Finch** 물류 정보"},
    {id:"b",title:"[Copper Finch] 물류 통계"},
    {id:"c",title:"[Copper Meadow] 요금 조회"},
    {id:"d",title:"**Copper Meadow** 경로 안내"},
    {id:"e",title:"SolarSprout 알림"},
    {id:"f",title:"Solar Sprout 업데이트"}
  ]);
  assert.deepEqual(topics.map(t=>[t.label,t.ids]),[
    ["Copper Finch",["a","b"]],["Copper Meadow",["c","d"]],["SolarSprout",["e","f"]]
  ]);
  assert.ok(topics[0].terms.includes("물류"));
});

test("X bookmark aliases stay distinct from unrelated bookmarks",()=>{
  const {topics,unassigned}=check([
    {id:"a",title:"X 북마크 분류"},
    {id:"b",title:"x_bookmark 수집"},
    {id:"c",title:"X Bookmarks 내보내기"},
    {id:"d",title:"북마크 정리"},
    {id:"e",title:"Chrome 북마크 편집"}
  ]);
  assert.deepEqual(topics.map(t=>[t.label,t.ids]),[["X 북마크",["a","b","c"]]]);
  assert.deepEqual(unassigned,["d","e"]);
});

test("duplicates do not vote, missing titles are safe, and all distinct IDs survive exactly once",()=>{
  assert.deepEqual(check([]),{topics:[],unassigned:[]});
  const threads=[
    {id:"same",title:"CloudMoth 편집"},{id:"same",title:"CloudMoth 설정"},
    {id:"two",title:""},{id:"three",title:"🌿 !?"},
    {id:"__proto__",title:"달빛나침반을 검색"},{id:"constructor",title:"달빛나침반 편집"},
    {id:"constructor",title:"달빛나침반 편집",history:"같은 작업"}
  ];
  const result=check(threads);
  assert.deepEqual(result.unassigned,["same","three","two"]);
  assert.deepEqual(result.topics[0].ids,["__proto__","constructor"]);
  for (let i=1;i<threads.length;i++) {
    assert.deepEqual(clusterTopics([...threads.slice(i),...threads.slice(0,i)]),result);
  }
});

test("500 synthetic threads retain every ID and each independent product",()=>{
  const threads=Array.from({length:500},(_,i)=>({
    id:"id-"+i,
    title:i%5===4?"문서 검토":"FrostWing"+Math.floor(i/5)+(i%2?" 개선":" 사용 방법"),
    history:"상세 설정을 검토하고 변경 사항을 알려줘"
  }));
  const {topics,unassigned}=check(threads);
  assert.equal(topics.length,100);
  assert.ok(topics.every(t=>t.ids.length===4));
  assert.equal(unassigned.length,100);
});
