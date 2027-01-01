import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {makeDOM, microtasks} from "./harness.mjs";
import {embeddedPage} from "../scripts/prepare-dashboard.mjs";

const read = file => readFileSync(new URL("../dashboard/" + file, import.meta.url), "utf8");
const script = read("dashboard.js").replace("export function startDashboard","function startDashboard")+"\nstartDashboard(document,window);";
const html = read("index.html");
const now = "2027-01-01T00:00:00Z";
const later = "2027-01-02T00:00:00Z";
class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return Date.parse(now); }
}

// Mount the actual static body in the plugin's minimal event/DOM harness. No browser or T3 process.
function mount() {
  const {win, doc, clock} = makeDOM();
  const create = doc.createElement.bind(doc);
  doc.documentElement.dataset = {};
  doc.createElement = tag => {
    const node = create(tag);
    node.dataset = {};
    node.scrollIntoView = () => {};
    const neighbor = offset => node.parentElement?.children[node.parentElement.children.indexOf(node) + offset] ?? null;
    Object.defineProperties(node, {
      options: {get: () => node.children},
      selectedOptions: {get: () => node.children.filter(child => child.value === node.value)},
      nextElementSibling: {get: () => neighbor(1)},
      previousElementSibling: {get: () => neighbor(-1)},
      lastElementChild: {get: () => node.children.at(-1)}
    });
    node.insertBefore = (child, ref) => {
      node.append(child);
      if (ref) {
        node.childNodes.pop();
        node.childNodes.splice(node.childNodes.indexOf(ref), 0, child);
      }
    };
    node.replaceWith = other => { node.parentElement.insertBefore(other, node); node.remove(); };
    return node;
  };
  doc.createElementNS = (_, tag) => doc.createElement(tag);
  const stack = [doc.body];
  for (const [, close, tag, attrs] of html.split("<body>")[1].split("</body>")[0].matchAll(/<(\/?)([\w-]+)\b([^>]*)>/g)) {
    if (close) {
      assert.equal(stack.pop().tagName, tag.toUpperCase());
      continue;
    }
    const node = doc.createElement(tag);
    for (const [, attr, value = ""] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      node.setAttribute(attr, value);
      if (attr.startsWith("data-")) node.dataset[attr.slice(5)] = value;
      if (attr === "disabled") node.disabled = true;
    }
    stack.at(-1).append(node);
    if (!attrs.endsWith("/") && tag !== "input") stack.push(node);
  }
  assert.deepEqual(stack, [doc.body]);
  return {win, doc, clock};
}

const project = env => ({id: env + ":p1", title: "테스트", environmentId: env, environmentLabel: "동일 환경명"});
const thread = (env, localId, patch = {}) => ({
  threadId: env + ":" + localId, localId, projectId: project(env).id, title: "동일 제목",
  environmentId: env, model: "a/one", providerInstanceId: "account1", pendingTasks: [],
  link: "thread", status: "running", updatedAt: now, ...patch
});
const windowFor = (label, patch = {}) => ({
  id: label, label, remainingPercent: 0, usedPercent: 100, overageAllowed: false, resetsAt: later, ...patch
});
const source = (env, windows, patch = {}) => ({
  displayName: "동일 계정명", driver: "codex", instanceId: "account1", checkedAt: now,
  environmentId: env, projectIds: [project(env).id], windows, ...patch
});
function inventory(envs = ["east", "west"]) {
  const projects = envs.map(project);
  return {
    readAt: now, projects, warnings: [], managerModelId: "astra",
    models: ["a/one", "b/two"].map((model, i) => ({id: i ? "other" : "astra", model, provider: "account1",
      projectIds: projects.map(p => p.id), label: model})),
    threads: envs.map(env => thread(env, "thread:one")),
    quotas: envs.map(env => source(env, [windowFor(env + " 주간")]))
  };
}

async function dashboard(data, handlers = {}) {
  const {win, doc, clock} = mount();
  const calls = [];
  let seq = 0;
  win.t3Desk = {history:handlers.history,call: async (method, params) => {
    calls.push([method, structuredClone(params)]);
    if (handlers[method]) return handlers[method](params);
    if (method === "snapshot") return structuredClone(data);
    if (method === "detail") return {threadId: params.threadId, messages: []};
    throw Error("Unexpected call " + method);
  }};
  runInNewContext(script, {window: win, document: doc, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    crypto: {randomUUID: () => "request-" + ++seq}, Date: FixedDate});
  await microtasks(40);
  const id = key => doc.getElementById(key);
  const rows = () => id("threads").querySelectorAll(".thread");
  const orders = method => calls.filter(([kind]) => kind === method).map(([, params]) => params);
  const editor = (slot = "new") => {
    const form = id(slot + "-editor");
    return {send: form.querySelector(".primary"), message: form.querySelector("textarea"),
      project: form.querySelectorAll("select").find(n => n.name === "projectId"),
      model: form.querySelectorAll("select").find(n => n.name === "modelId"),
      reconcile: form.querySelector(".reconcile"), quota: form.querySelector(".model-quota")};
  };
  const choose = (node, value) => {
    assert.ok(node.options.some(option => option.value === value), "missing option " + value);
    node.value = value;
    node.emit("change");
  };
  assert.equal(id("read-error").hidden, true, id("read-error").textContent);
  return {id, rows, editor, choose, orders, doc, clock};
}

test("the dashboard mounts script-free markup with local styles and no public bridge",()=>{
  const page=embeddedPage();
  assert.match(page.markup,/id="threads"/);
  assert.doesNotMatch(page.markup,/<script|<iframe| onload=| onclick=/i);
  assert.doesNotMatch(page.style,/@import|url\s*\(/i);
  assert.doesNotMatch(read("transport.js"),/window\.t3Desk\s*=|postMessage\s*\(|\.innerHTML\s*=/);
});



test("equal project, environment and thread titles remain distinguishable in both pickers, queue and detail", async () => {
  const data = inventory();
  data.threads.push(thread("east", "local:thread:one"));
  const {id, rows, choose, editor, orders} = await dashboard(data);
  const labels = id("project").options.slice(1).map(item => item.textContent);
  assert.match(labels[0], /동일 환경명.*east/);
  assert.match(labels[1], /동일 환경명.*west/);
  assert.equal(new Set(rows().map(row => row.textContent)).size, 3);
  assert.match(id("detail-identity").textContent, /east.*thread:one/);
  assert.match(id("quotas").textContent, /east 주간.*west 주간/);
  id("new").click();
  assert.deepEqual(editor().project.options.slice(1).map(item => item.textContent), labels);
  choose(editor().project, "west:p1");
  assert.match(id("new-editor").textContent, /west/);
  assert.doesNotMatch(id("quotas").textContent, /east 주간/);
  choose(id("project"), "east:p1");
  assert.doesNotMatch(id("quotas").textContent, /west 주간/);
  assert.equal(rows().length, 2);
  rows()[1].click();
  await microtasks();
  assert.deepEqual(orders("detail").at(-1), {threadId: "east:local:thread:one"});
  id("reply").click();
  assert.match(id("reply-editor").textContent, /east.*local:thread:one/);
  choose(id("project"), "");
  id("search").input("west");
  assert.deepEqual(rows().map(n => n.dataset.threadId), ["west:thread:one"]);
});

test("model warnings use project, environment, instance, raw usage, model and provider restrictions", async () => {
  const data = inventory();
  data.quotas = [
    source("east", [
      windowFor("주간 A", {modelIds: ["a/one"], providerIds: ["a"]}),
      windowFor("주간 B", {modelIds: ["b/two"], providerIds: ["b"], overageAllowed: true}),
      windowFor("다른 제공자", {modelIds: ["a/one"], providerIds: ["b"]}),
      windowFor("잔여 소량", {usedPercent: 99.7}),
      windowFor("초기화 지남", {resetsAt: "2026-12-31T23:59:00Z"}),
      windowFor("미측정", {usedPercent: null, remainingPercent: null})
    ]),
    source("west", [windowFor("잘못된 환경")], {projectIds: ["east:p1"]}),
    source("east", [windowFor("다른 프로젝트")], {projectIds: ["west:p1"]}),
    source("east", [windowFor("다른 계정")], {instanceId: "account2"})
  ];
  const {id, choose, editor} = await dashboard(data);
  choose(id("project"), "east:p1");
  const cards = id("quotas").textContent;
  assert.doesNotMatch(cards, /다른 프로젝트|잘못된 환경/);
  assert.match(cards, /잔여 소량1% 미만/);
  assert.match(cards, /다른 계정/);
  id("new").click();
  const form = editor();
  assert.ok(form.quota.hidden);
  choose(form.model, "astra");
  assert.match(form.quota.textContent, /주간 A · 한도 소진 · 초과 사용 불가/);
  assert.match(form.quota.textContent, /초기화 지남 · 조회 당시 소진 · 초기화 시각 지남/);
  assert.doesNotMatch(form.quota.textContent, /주간 B|다른 제공자|잔여 소량|다른 계정|잘못된 환경|미측정/);
  choose(form.model, "other");
  assert.match(form.quota.textContent, /주간 B · 한도 소진 · 초과 사용 가능/);
  assert.doesNotMatch(form.quota.textContent, /주간 A/);
  form.message.key("Escape");
  for (const slot of ["new", "reply"]) {
    id(slot === "new" ? "manager" : "reply").click();
    if (slot === "reply") assert.equal(id("new-editor").hidden,true);
    assert.match(editor(slot).quota.textContent, /주간 A/);
    assert.doesNotMatch(editor(slot).quota.textContent, /주간 B/);
  }
});

test("unknown dispatch holds survive typing, polling and reopening until the exact host receipt is cleared", async () => {
  const data = inventory(["east"]);
  let approval = false, reject = false;
  const {id, editor, orders, clock} = await dashboard(data, {
    dispatch: () => ({state: "unknown", requestId: "previous-receipt", threadId: "east:thread:one", message: "결과 미확인"}),
    reconcile: () => {
      if (reject) throw Error("취소했습니다");
      return {cleared: approval};
    }
  });
  id("manager").click();
  let form = editor();
  form.message.input("요청");
  form.message.emit("compositionstart");
  form.message.key("Enter", {metaKey: true});
  form.send.click();
  assert.equal(orders("dispatch").length, 0);
  form.message.emit("compositionend");
  form.message.key("Enter", {metaKey: true});
  form.send.click();
  await microtasks(40);
  assert.equal(orders("dispatch").length, 1);
  assert.equal(form.send.disabled, true);
  assert.equal(form.reconcile.hidden, false);
  form.message.input("내용 수정");
  form.message.key("Enter", {ctrlKey: true});
  form.message.key("Escape");
  id("outcome-dismiss").click();
  await clock.tick(25_000);
  id("manager").click();
  form = editor();
  assert.equal(form.message.value, "내용 수정");
  assert.ok(form.send.disabled);
  assert.equal(orders("dispatch").length, 1);
  for (const answer of [false, "true", null, true]) {
    reject = answer === null;
    approval = answer;
    form.reconcile.click();
    form.reconcile.click();
    await microtasks();
    assert.equal(form.send.disabled, answer !== true);
    assert.equal(form.reconcile.hidden, answer === true);
    assert.equal(orders("dispatch").length, 1);
  }
  assert.deepEqual(orders("reconcile"), Array.from({length: 4}, () => ({
    threadId: "east:thread:one", requestId: "previous-receipt"
  })));
  form.send.click();
  await microtasks();
  assert.equal(orders("dispatch").length, 2);
  assert.notEqual(orders("dispatch")[0].requestId, orders("dispatch")[1].requestId);
});

test("reply reconciliation falls back to the submitted ID, preserves scope and allows confirmed cancellations", async () => {
  const data = inventory();
  let cancelled = true;
  const {id, rows, editor, orders} = await dashboard(data, {
    dispatch: order => {
      if (cancelled) throw Error("실행을 취소했습니다.");
      return {state: "unknown", threadId: order.threadId};
    },
    reconcile: () => ({cleared: true})
  });
  id("reply").click();
  const reply = editor("reply");
  reply.message.input("재검토");
  reply.send.click();
  await microtasks(40);
  assert.equal(reply.send.disabled, false);
  assert.ok(reply.reconcile.hidden);
  cancelled = false;
  reply.send.click();
  await microtasks(40);
  assert.equal(reply.send.disabled, true);
  rows()[1].click();
  id("reply").click();
  const other = editor("reply");
  other.message.input("별도 지시");
  assert.equal(other.send.disabled, false);
  assert.ok(other.reconcile.hidden);
  rows()[0].click();
  id("reply").click();
  assert.ok(editor("reply").send.disabled);
  editor("reply").reconcile.click();
  await microtasks(40);
  assert.deepEqual(orders("reconcile"), [{threadId: "east:thread:one", requestId: orders("dispatch")[1].requestId}]);
  assert.equal(orders("dispatch").length, 2);
  assert.equal(editor("reply").send.disabled, false);
});

test("a completed worker arriving with familyChanged is linked once beside pending work, never confused with a fork", async () => {
  const data = inventory(["east"]);
  const parent = data.threads[0];
  parent.title = "[총괄] 검토";
  parent.pendingTasks = [
    {kind: "subagent", childThreadId: "east:active", description: "중복된 활성 작업"},
    {kind: "command", description: "빌드 진행"}
  ];
  const child = (id, kind = "worker", patch = {}) => thread("east", id, {
    title: id, childKind: kind, parentThreadId: parent.threadId, status: "completed", readOnly: kind === "worker", ...patch
  });
  data.threads.push(child("active", "worker", {status: "running"}), child("fork", "fork"),
    child("side", "side"), child("workflow", "workflow"), child("other-parent", "worker", {parentThreadId: "east:other"}),
    child("other-env", "worker", {environmentId: "west"}));
  let first = true;
  const {id, rows, orders} = await dashboard(data, {
    detail: ({threadId}) => {
      const familyChanged = first;
      if (first) data.threads.push(child("finished"));
      first = false;
      return {threadId, familyChanged, messages: [{role: "assistant", text: "결과 " + threadId, at: now}]};
    }
  });
  assert.equal(orders("snapshot").length, 2);
  assert.equal(orders("detail").length, 2);
  assert.match(id("tasks-summary").textContent, /하위 작업 2건.*완료 1건.*진행 중인 작업 1건/);
  const tasks = id("task-list");
  assert.match(tasks.textContent, /실행 중active.*완료finished.*빌드 진행/);
  assert.doesNotMatch(tasks.textContent, /fork|side|workflow|other-parent|other-env|중복된 활성 작업/);
  const result = tasks.querySelectorAll("button").find(n => n.dataset.childId === "east:finished");
  assert.equal(result.textContent, "결과 보기");
  id("tasks").open = true;
  result.click();
  await microtasks();
  assert.equal(orders("detail").at(-1).threadId, "east:finished");
  assert.match(id("messages").textContent, /결과 east:finished/);
  assert.equal(id("reply").disabled, true);
  assert.equal(id("parent-thread").hidden, false);
  id("parent-thread").click();
  await microtasks();
  assert.equal(id("detail-title").textContent, parent.title);
  const fork = rows().find(n => n.dataset.threadId === "east:fork");
  assert.match(fork.textContent, /포크/);
  assert.doesNotMatch(fork.textContent, /하위 작업/);
  fork.click();
  assert.match(id("detail-flags").textContent, /포크/);
  assert.ok(id("tasks").hidden);
});

test("family failures preserve messages, show a retry and do not report an empty family as complete", async () => {
  let warning = "하위 목록 연결 오류";
  const {id, orders} = await dashboard(inventory(["east"]), {
    detail: ({threadId}) => ({threadId, familyWarning: warning, messages: [{role: "assistant", text: "본문", at: now}]})
  });
  assert.match(id("messages").textContent, /본문/);
  assert.equal(id("detail-notice").hidden, false);
  assert.match(id("detail-notice").textContent, /하위 목록 연결 오류/);
  assert.equal(id("retry-detail").hidden, false);
  warning = "";
  id("retry-detail").click();
  await microtasks();
  assert.ok(id("detail-notice").hidden);
  assert.equal(orders("detail").length, 2);
});

test("older snapshot shapes use the opaque key, pending subagent links and remaining-percent fallback", async () => {
  const data = inventory(["east"]);
  data.projects = [{id: "east:p1", title: "이전 프로젝트"}];
  data.threads = data.threads.map(({threadId, projectId, title, model, providerInstanceId}) =>
    ({threadId, projectId, title, model, providerInstanceId, pendingTasks: [{kind: "subagent", childThreadId: "east:child"}]}));
  data.threads.push({threadId: "east:child", projectId: "east:p1", title: "이전 하위 대화", parentThreadId: "east:thread:one"});
  data.quotas = [{driver: "account1", windows: [{label: "이전 한도", remainingPercent: 0}]}];
  const {id, editor} = await dashboard(data);
  assert.match(id("detail-identity").textContent, /east:thread:one/);
  assert.match(id("task-list").textContent, /이전 하위 대화/);
  id("manager").click();
  assert.match(editor().quota.textContent, /이전 한도 · 이전 조회에서 소진 · 초과 사용 여부 미확인/);
});

test("only exact, visible remote workers link across projects, and a project filter never changes itself", async () => {
  const data = inventory();
  const parent = data.threads[0];
  const remote = thread("west", "done", {title: "원격 결과", status: "completed", childKind: "worker",
    parentThreadId: parent.threadId, readOnly: true});
  parent.pendingTasks = [{kind: "subagent", childThreadId: remote.threadId, description: "원격 작업 설명"}];
  data.threads.push(remote, {...remote, title: "다른 부모", threadId: "west:wrong", parentThreadId: "west:thread:one"},
    {...remote, title: "원격 포크", threadId: "west:fork", childKind: "fork"});
  const {id, choose, orders} = await dashboard(data, {open: () => ({opened: true})});
  const tasks = id("task-list");
  assert.match(tasks.textContent, /west.*원격 결과/);
  assert.doesNotMatch(tasks.textContent, /다른 부모|원격 포크|원격 작업 설명/);
  assert.equal(tasks.querySelectorAll("button").length, 1);
  tasks.querySelector("button").click();
  await microtasks();
  assert.equal(orders("detail").at(-1).threadId, "west:done");
  assert.equal(id("project").value, "");
  assert.equal(id("parent-thread").hidden, false);
  id("parent-thread").click();
  await microtasks();
  choose(id("project"), parent.projectId);
  assert.match(id("tasks-summary").textContent, /다른 프로젝트의 하위 작업 1건/);
  assert.doesNotMatch(tasks.textContent, /west|원격 결과|원격 작업 설명/);
  assert.equal(tasks.querySelectorAll("button").length, 1);
  assert.equal(tasks.querySelector("button").textContent, "원본 대화 열기");
  tasks.querySelector("button").click();
  await microtasks();
  assert.deepEqual(orders("open"), [{threadId: parent.threadId}]);
  assert.equal(id("project").value, parent.projectId);
  assert.equal(orders("dispatch").length, 0);
});

test("recorded is an accepted instruction with an exact result link, not a reason to send again", async () => {
  const data = inventory(["east"]);
  data.threads.push(thread("east", "local:thread:one", {title: "정확한 결과"}));
  const {id, editor, orders} = await dashboard(data, {
    dispatch: () => ({state: "recorded", threadId: "east:local:thread:one", message: "모델 보고 대기"})
  });
  id("manager").click();
  editor().message.input("요청");
  editor().send.click();
  await microtasks(40);
  assert.equal(id("new-editor").hidden, true);
  assert.match(id("outcome-text").textContent, /접수됨 · 실행 정보 확인 중.*모델 보고 대기/);
  assert.equal(id("outcome-view").hidden, false);
  id("outcome-view").click();
  await microtasks();
  assert.equal(id("detail-title").textContent, "정확한 결과");
  assert.equal(orders("detail").at(-1).threadId, "east:local:thread:one");
  id("manager").click();
  assert.equal(editor().message.value, "");
  assert.ok(editor().reconcile.hidden);
  assert.equal(orders("dispatch").length, 1);
  assert.equal(orders("reconcile").length, 0);
});

test("long labels never precede the row's environment ID, and equal provider labels expose their instances", async () => {
  const data = inventory(["east", "west"]);
  for (const project of data.projects) project.environmentLabel = "긴 환경 이름 ".repeat(30);
  data.projects.push({...data.projects[0], id: "east:p2"});
  data.models.push({...data.models[0], id: "other-account", provider: "account2"});
  data.threads.push(thread("east", "prefix-aaaaaaaaa-suffix"), thread("east", "prefix-bbbbbbbbb-suffix"));
  const {id, rows, editor, choose} = await dashboard(data);
  assert.equal(new Set(id("project").options.map(o => o.textContent)).size, 4);
  assert.match(rows()[0].querySelector(".thread-environment").textContent, /^east/);
  assert.match(rows()[1].querySelector(".thread-environment").textContent, /^west/);
  assert.notEqual(rows()[2].querySelector(".thread-id").textContent, rows()[3].querySelector(".thread-id").textContent);
  id("new").click();
  choose(editor().project, "east:p1");
  assert.deepEqual(editor().model.options.map(o => o.textContent), ["모델 선택", "a/one · account1", "b/two", "a/one · account2"]);
  choose(editor().model, "other-account");
  assert.ok(editor().quota.hidden);
});

test("a delayed unknown receipt locks its original project even after switching the editor", async () => {
  const data = inventory();
  let complete;
  const {id, editor, choose, orders} = await dashboard(data, {
    dispatch: () => new Promise(resolve => { complete = resolve; })
  });
  id("new").click();
  const form = editor();
  choose(form.project, "east:p1");
  choose(form.model, "astra");
  form.message.input("동일 내용");
  form.send.click();
  choose(form.project, "west:p1");
  choose(form.model, "astra");
  form.message.input("동일 내용");
  complete({state: "unknown", threadId: "east:thread:one"});
  await microtasks(40);
  assert.ok(form.reconcile.hidden);
  assert.equal(form.send.disabled, false);
  choose(form.project, "east:p1");
  assert.equal(form.reconcile.hidden, false);
  assert.equal(form.send.disabled, true);
  form.message.key("Enter", {metaKey: true});
  assert.equal(orders("dispatch").length, 1);
});

test("custom models with equal names and provider show their distinct slugs",async()=>{
  const data=inventory(["east"]);
  data.models=[
    {id:"one",model:"legacy-track-v1",provider:"account1",label:"Codex · Studio",projectIds:["east:p1"]},
    {id:"two",model:"main-track-v2",provider:"account1",label:"Codex · Studio",projectIds:["east:p1"]}
  ];
  const {id,editor}=await dashboard(data);
  id("new").click();
  const labels=editor().model.options.map(o=>o.textContent);
  assert.deepEqual(labels,["모델 선택","Codex · Studio · account1 · legacy-track-v1","Codex · Studio · account1 · main-track-v2"]);
});

test("progress is labeled separately and never linked as a final answer", async () => {
  const {id}=await dashboard(inventory(["east"]),{detail:({threadId})=>({
    threadId,messages:[],progress:{text:"지금 검증 중입니다",at:now}
  })});
  assert.match(id("messages").textContent,/진행 보고.*지금 검증 중입니다/);
  assert.equal(id("latest").hidden,true);
  const other=await dashboard(inventory(["east"]),{detail:({threadId})=>({
    threadId,messages:[{role:"assistant",scheduled:true,text:"결과",at:now}]
  })});
  assert.match(other.id("messages").textContent,/예약 작업 · 최근 답변/);
});

test("the three views count distinct shells, indent nested work, collapse and return from filtered results", async()=>{
  const data=inventory(["east"]);
  const root=data.threads[0];
  root.title="사이트 출시";
  root.pendingTasks=[{kind:"subagent",description:"중복 금지",childThreadId:"east:pay"}];
  data.threads.push(thread("east","pay",{title:"결제",status:"running",childKind:"worker",parentThreadId:root.threadId}),
    thread("east","receipt",{title:"영수증",status:"completed",childKind:"worker",parentThreadId:"east:pay"}),
    thread("east","access",{title:"접근성",status:"completed",childKind:"worker",parentThreadId:root.threadId}),
    thread("east","fork",{title:"복제",status:"completed",childKind:"fork",parentThreadId:root.threadId}));
  const {id,rows}=await dashboard(data);
  const ids=()=>rows().map(row=>row.dataset.threadId);
  assert.deepEqual(ids(),[root.threadId,"east:fork"]);
  assert.deepEqual(["chats","tasks","children"].map(k=>id("count-"+k).textContent),["2","5","3"]);
  assert.match(rows()[0].querySelector(".thread-family").textContent,/하위 2건.*실행 1.*완료 1/);
  id("view-tasks").click();
  assert.equal(id("scope-label").textContent,"전체 작업");
  assert.deepEqual(ids(),[root.threadId,"east:pay","east:receipt","east:access","east:fork"]);
  assert.deepEqual(rows().map(n=>n.dataset.depth),["0","1","2","1","0"]);
  rows()[2].click();
  id("fold-children").click();
  assert.deepEqual(ids(),[root.threadId,"east:fork"]);
  assert.equal(id("detail-title").textContent,root.title);
  id("search").value="영수증";
  id("search").emit("input");
  assert.deepEqual(ids(),["east:receipt"]);
  assert.equal(rows()[0].querySelector(".thread-parent").textContent,"상위 · 결제");
  assert.equal(id("fold-children").hidden,true);
  id("view-children").click();
  assert.equal(rows().length,3);
  id("parent-thread").click();
  assert.equal(id("detail-title").textContent,"결제");
  id("parent-thread").click();
  assert.equal(id("view-tasks").getAttribute("aria-pressed"),"true");
  assert.equal(id("detail-title").textContent,root.title);
  assert.equal(id("tasks").open,true);
});

test("cycles, self links, missing parents and out-of-scope workers never disappear or duplicate",async()=>{
  const data=inventory();
  for(const [key,parent] of [["one","two"],["two","one"],["self","self"],["away","absent"]])
    data.threads.push(thread("east",key,{title:key,childKind:"worker",parentThreadId:"east:"+parent}));
  data.threads.push(thread("west","remote",{title:"원격",childKind:"worker",parentThreadId:"east:thread:one"}));
  const {id,rows,choose}=await dashboard(data);
  id("view-tasks").click();
  assert.equal(rows().length,7);
  assert.equal(new Set(rows().map(n=>n.dataset.threadId)).size,7);
  choose(id("project"),"east:p1");
  assert.equal(rows().length,5);
  assert.equal(id("count-children").textContent,"4");
  id("view-children").click();
  assert.equal(rows().length,4);
  assert.match(rows().find(row=>row.dataset.threadId==="east:away").textContent,/상위 대화 미조회/);
  assert.doesNotMatch(id("threads").textContent,/원격/);
});

test("shells hydrate on the task view only, failed reads retry and older pages keep drafts",async()=>{
  const data=inventory(["east"]);
  data.familyRemaining={"":1,"east:p1":1};
  data.olderByProject={"east:p1":1};
  data.olderCount=1;
  let fails=true;
  const {id,rows,orders,editor}=await dashboard(data,{
    families:({projectId})=>{
      assert.equal(projectId,"east:p1");
      if(fails) {fails=false;throw Error("offline");}
      data.threads.push(thread("east","w",{title:"완료한 작업",status:"completed",childKind:"worker",parentThreadId:"east:thread:one"}));
      data.familyRemaining={};
      return {remaining:0,failed:0};
    },
    older:()=>{
      data.threads.push(thread("east","past",{title:"이전 대화",status:"completed"}));
      data.olderByProject={};
      data.olderCount=0;
    }
  });
  assert.equal(orders("families").length,0);
  assert.equal(id("count-tasks").dataset.partial,"true");
  id("view-tasks").click();
  await microtasks(50);
  assert.equal(id("load-families").hidden,false);
  assert.match(id("family-state").textContent,/미확인/);
  id("load-families").click();
  await microtasks(50);
  assert.equal(rows().length,2);
  assert.equal(orders("families").length,2);
  assert.equal(id("count-tasks").dataset.partial,"false");
  assert.equal(id("load-families").hidden,true);
  id("manager").click();
  editor().message.value="배포 지시 초안";
  editor().message.emit("input");
  id("load-older").click();
  await microtasks(50);
  assert.equal(id("load-older").hidden,true);
  assert.equal(rows().length,3);
  assert.equal(editor().message.value,"배포 지시 초안");
  assert.equal(orders("dispatch").length,0);
});

test("a cancelled native confirmation leaves a plain editable draft, no receipt or error",async()=>{
  const {id,orders,editor}=await dashboard(inventory(["east"]),{dispatch:()=>({state:"cancelled"})});
  id("manager").click();
  const form=editor();
  form.message.value="검토만 하고 실제 배포는 보류";
  form.message.emit("input");
  form.send.click();
  await microtasks(50);
  assert.equal(orders("dispatch").length,1);
  assert.equal(form.message.value,"검토만 하고 실제 배포는 보류");
  assert.equal(form.send.disabled,false);
  assert.ok(form.reconcile.hidden);
  assert.ok(id("outcome").hidden);
});
test("paging bounds the DOM without restricting the search space or hiding a selected result",async()=>{
  const data=inventory(["east"]);
  for (let i=1;i<=224;i++) data.threads.push(thread("east","test-"+i,{title:"검토 항목 "+i,status:"completed"}));
  const {id,rows,clock,orders}=await dashboard(data);
  assert.equal(id("count-chats").textContent,"225");
  assert.equal(rows().length,100);
  id("load-rows").click();
  assert.equal(rows().length,200);
  assert.ok(!id("load-rows").hidden);
  id("search").value="검토 항목 224";
  id("search").emit("input");
  assert.equal(rows().length,1);
  assert.equal(rows()[0].dataset.threadId,"east:test-224");
  id("search").value="";
  id("search").emit("input");
  assert.equal(rows().length,225);
  assert.equal(id("load-rows").hidden,true);
  const original=rows()[224];
  clock.tick(26000);
  await microtasks(70);
  assert.equal(orders("snapshot").length>=2,true);
  assert.equal(rows()[224],original);
  data.threads.at(-1).title="새 제목";
  id("refresh").click();
  await microtasks(70);
  assert.equal(id("detail-title").textContent,"새 제목");
});

test("an unchanged message follows a moved thread or worktree and never keeps an active stale link",async()=>{
  const data=inventory(["east"]);
  data.projects.push({...project("east"),id:"east:p2",title:"옮긴 프로젝트"});
  const msg=[{role:"assistant",text:"[파일](src/main.ts)",at:now}];
  const renders=[];
  let context={projectId:"p1",cwd:"/example/a",threadRef:{threadId:"thread:one",environmentId:"east"}};
  const {id,clock}=await dashboard(data,{
    history:v=>renders.push(v),
    detail:({threadId})=>({threadId,messages:msg,...context})
  });
  assert.equal(renders.at(-1).cwd,"/example/a");
  data.threads[0].projectId="east:p2";
  context={...context,projectId:"p2",cwd:"/example/b"};
  data.selectedContext={key:data.threads[0].threadId,...context};
  clock.tick(5200);await microtasks(60);
  assert.equal(renders.at(-2),null);
  assert.equal(renders.at(-1).cwd,"/example/b");
  context={...context,cwd:"/example/c"};
  data.selectedContext={key:data.threads[0].threadId,...context};
  id("refresh").click();await microtasks(60);
  assert.equal(renders.at(-1).cwd,"/example/c");
});

test("a poll keeps result buttons in place and requesting older history increases the message limit",async()=>{
  const data=inventory(["east"]);
  const parent=data.threads[0];
  data.threads.push(thread("east","worker",{title:"작업",childKind:"worker",status:"completed",parentThreadId:parent.threadId}));
  let reading=null;
  const {id,orders}=await dashboard(data,{
    detail:({threadId,limit})=>({threadId,hasEarlier:!limit,messages:[{role:"assistant",text:"본문",at:now}]}),
    history:value=>{reading=value;}
  });
  const first=id("task-list").querySelector("button");
  id("refresh").click();await microtasks(60);
  assert.equal(id("task-list").querySelector("button"),first);
  reading.showEarlier();await microtasks(60);
  assert.equal(orders("detail").at(-1).limit,24);
  assert.equal(reading.hasEarlier,false);
  data.threads[1].status="running";
  id("refresh").click();await microtasks(60);
  assert.notEqual(id("task-list").querySelector("button"),first);
  assert.match(id("task-list").textContent,/실행 중/);
});

test("the reading area owns the app width, with IDs and provider details available on demand",async()=>{
  const data=inventory(["east"]);
  const {id,doc,rows}=await dashboard(data);
  assert.equal(id("quota-panel").hidden,true);
  assert.equal(id("identity-panel").hidden,true);
  assert.equal(id("match-count").textContent,"");
  assert.equal(id("reply-hint").hidden,true);
  assert.equal(id("quota-toggle").getAttribute("aria-expanded"),"false");
  assert.equal(id("quota-toggle").dataset.state,"exhausted");
  assert.match(id("quota-badge").textContent,/소진/);
  id("quota-toggle").click();
  assert.equal(id("quota-panel").hidden,false);
  assert.equal(id("quota-toggle").getAttribute("aria-expanded"),"true");
  assert.match(id("quotas").textContent,/east 주간/);
  id("quota-close").key("Escape");
  assert.equal(id("quota-panel").hidden,true);
  assert.equal(doc.activeElement,id("quota-toggle"));
  id("identity-toggle").click();
  assert.equal(id("identity-panel").hidden,false);
  assert.match(id("detail-identity").textContent,/east.*thread:one/);
  id("identity-close").click();
  assert.equal(doc.activeElement,id("identity-toggle"));
  assert.equal(rows()[0].dataset.tone,"running");
  assert.ok(id("manager").closest(".toolbar"));
  assert.ok(id("new").closest(".toolbar"));
});

test("priority signals, quota warnings and the selected scope remain specific",async()=>{
  const data=inventory();
  data.threads[0].status="approval";
  data.threads[1].status="failed";
  data.quotas[1].windows[0]={...data.quotas[1].windows[0],remainingPercent:0,usedPercent:99.8};
  const {id,rows,choose,orders}=await dashboard(data);
  assert.equal(rows()[0].dataset.tone,"decision");
  assert.equal(rows()[1].dataset.tone,"issue");
  assert.equal(id("reply").hidden,true);
  assert.equal(id("reply-hint").hidden,false);
  assert.match(id("reply-hint").textContent,/승인/);
  assert.equal(id("open").disabled,false);
  assert.equal(id("quota-toggle").dataset.state,"exhausted");
  choose(id("project"),"west:p1");
  assert.notEqual(id("quota-toggle").dataset.state,"exhausted");
  assert.equal(id("match-count").textContent,"");
  assert.equal(orders("dispatch").length,0);
});

test("a quick filter toggles off, leaves search intact, and counts only matches",async()=>{
  const data=inventory(["east"]);
  data.threads.push(thread("east","other",{title:"새 작업",status:"failed"}));
  const {id,rows}=await dashboard(data);
  const failed=id("stats").querySelectorAll("button").find(x=>x.dataset.filter==="issue");
  failed.click();
  assert.equal(rows().length,1);
  assert.equal(failed.getAttribute("aria-pressed"),"true");
  id("search").value="새 작업";
  id("search").emit("input");
  failed.click();
  assert.equal(failed.getAttribute("aria-pressed"),"false");
  assert.equal(id("search").value,"새 작업");
  assert.match(id("match-count").textContent,/1/);
  assert.equal(rows()[0].dataset.threadId,"east:other");
});

test("the tree does not repeat all children in the reader unless the user opens it",async()=>{
  const data=inventory(["east"]);
  const root=data.threads[0];
  root.title="출시 점검";
  data.threads.push(thread("east","child",{title:"결제 점검",childKind:"worker",parentThreadId:root.threadId,status:"completed"}));
  const {id,rows}=await dashboard(data);
  id("view-tasks").click();
  assert.equal(rows().length,2);
  assert.equal(id("tasks").hidden,false);
  assert.equal(id("tasks").open,false);
  assert.equal(rows()[0].querySelector(".branch-value").textContent,"1/1");
  rows()[1].click();
  id("parent-thread").click();
  assert.equal(id("tasks").open,true);
});

test("one small trailing page is included, with no automatic retry or unbounded traversal",async()=>{
  for (const [remaining,failed,expected] of [[3,0,2],[24,0,2],[25,0,1],[4,1,1],[0,0,1]]) {
    const data=inventory(["east"]);
    data.familyRemaining={"east:p1":24+remaining};
    const {id,orders}=await dashboard(data,{families:()=>({checked:24,remaining,failed})});
    id("view-tasks").click();
    await microtasks(80);
    assert.equal(orders("families").length,expected);
  }
});

test("unambiguous projects use a short name in the picker and IDs stay reachable in details",async()=>{
  const data=inventory(["east"]);
  const {id}=await dashboard(data);
  assert.equal(id("project").options.at(-1).textContent,"테스트");
  assert.ok(id("identity-panel").hidden);
  id("identity-toggle").click();
  assert.match(id("detail-identity").textContent,/east/);
  id("quota-toggle").click();
  assert.equal(id("identity-panel").hidden,true);
  assert.equal(id("quota-panel").hidden,false);
  id("search").focus();
  assert.equal(id("quota-panel").hidden,true);
});

test("history checks update rows, filter counts and worker summaries without reporting a missing result",async()=>{
  const data=inventory(["east"]);
  const parent=data.threads[0];
  data.threads.push(thread("east","import",{status:"idle",historyResult:"unanswered"}),
    thread("east","child",{status:"idle",historyResult:"checking",parentThreadId:parent.threadId,childKind:"worker"}));
  const {id,rows}=await dashboard(data);
  id("view-tasks").click();await microtasks(40);
  const filter=key=>id("stats").querySelectorAll("button").find(n=>n.dataset.filter===key);
  assert.equal(filter("idle").querySelector("strong").textContent,"2");
  Object.assign(data.threads[2],{status:"completed",historyResult:"no-report"});
  id("refresh").click();await microtasks(40);
  assert.equal(filter("idle").querySelector("strong").textContent,"1");
  assert.equal(filter("completed").querySelector("strong").textContent,"1");
  filter("completed").click();
  assert.ok(rows().some(r=>r.textContent.includes("완료 · 결과 없음")));
  filter("idle").click();
  assert.ok(rows().some(r=>r.textContent.includes("답변 대기")));
});

test("status controls omit empty choices but preserve a selected status as its last item finishes",async()=>{
  const data=inventory(["east"]);
  const {id,rows,doc}=await dashboard(data);
  const filter=key=>id("stats").querySelectorAll("button").find(n=>n.dataset.filter===key);
  assert.deepEqual(["issue","decision","idle","completed"].map(key=>filter(key).hidden),[true,true,true,true]);
  filter("running").click();
  data.threads[0].status="completed";
  id("refresh").click();
  await microtasks(40);
  assert.equal(rows().length,0);
  assert.equal(filter("running").hidden,false);
  assert.equal(filter("completed").hidden,false);
  filter("running").focus();
  filter("running").click();
  assert.equal(filter("running").hidden,true);
  assert.equal(doc.activeElement,filter("all"));
  assert.equal(rows().length,1);
});

test("switching between new drafts with no active conversation keeps the composer accessible",async()=>{
  const data=inventory(["east"]);
  data.threads=[];
  const {doc,id}=await dashboard(data);
  id("manager").click();
  assert.equal(doc.documentElement.dataset.pane,"reading");
  id("new").click();
  assert.equal(doc.documentElement.dataset.pane,"reading");
  assert.equal(id("new-editor").hidden,false);
  id("new-editor").querySelector("button").click();
  assert.equal(doc.documentElement.dataset.pane,"list");
});

function linkedTasks() {
  const data=inventory(["east"]);
  const first=data.threads[0];
  first.title="출시 점검";
  const worker=(id,title,parent)=>thread("east",id,{title,childKind:"worker",parentThreadId:parent,status:"completed"});
  data.threads.push(worker("pay","결제 화면",first.threadId),worker("receipt","영수증","east:pay"),
    worker("qa","문구 검수",first.threadId),thread("east","second",{title:"웹 문서",status:"completed"}),
    worker("notes","공지 작성","east:second"));
  return data;
}

test("each disclosure keeps unrelated results, target and focus intact across filters and refresh",async()=>{
  const data=linkedTasks();
  const {id,rows,doc,orders}=await dashboard(data);
  id("view-tasks").click();
  const row=k=>rows().find(n=>n.dataset.threadId===k);
  const toggle=k=>row(k).parentElement.querySelector(".branch-switch");
  const top=data.threads[0].threadId;
  assert.ok(toggle(top),"disclosure must be an independent button");
  assert.equal(toggle(top).closest(".thread"),null);
  assert.equal(toggle(top).getAttribute("aria-expanded"),"true");
  row("east:notes").click();
  const reads=orders("detail").length;
  const stable=toggle(top);
  stable.click();
  assert.equal(stable.getAttribute("aria-expanded"),"false");
  assert.ok(doc.activeElement===stable,"focus or stable row identity");
  assert.equal(id("detail-title").textContent,"공지 작성");
  assert.equal(orders("detail").length,reads);
  assert.equal(rows().length,3);
  assert.equal(id("count-tasks").textContent,"6");
  assert.match(id("fold-children").getAttribute("aria-label"),/3건 접힘/);
  assert.equal(id("fold-children").dataset.count,"3");
  assert.equal(id("match-count").textContent,"");
  id("refresh").click();
  await microtasks(60);
  assert.equal(rows().length,3);
  assert.ok(toggle(top)===stable,"focus or stable row identity");
  id("search").input("영수증");
  assert.equal(rows()[0].dataset.threadId,"east:receipt");
  assert.equal(id("fold-children").hidden,true);
  id("search").input("");
  assert.equal(rows().length,3);
  id("fold-children").click();
  assert.equal(rows().length,6);
  assert.equal(orders("dispatch").length,0);
});

test("tree arrows only navigate the current branch, with independent nested collapse and IME guards",async()=>{
  const {id,rows,doc}=await dashboard(linkedTasks());
  id("view-tasks").click();
  const top=rows()[0];
  top.focus();
  top.key("ArrowRight");
  const pay=rows()[1];
  assert.ok(doc.activeElement===pay,"focus or stable row identity");
  assert.equal(id("detail-title").textContent,"출시 점검");
  pay.key("ArrowLeft",{isComposing:true});
  pay.key("ArrowLeft",{keyCode:229});
  pay.key("ArrowLeft",{metaKey:true});
  assert.equal(rows().length,6);
  pay.key("ArrowLeft");
  assert.equal(rows().length,5);
  pay.key("ArrowLeft");
  assert.ok(doc.activeElement===top,"focus or stable row identity");
  top.key("ArrowLeft");
  assert.equal(rows().length,3);
  top.key("ArrowRight");
  assert.equal(rows().length,5);
  rows()[1].key("ArrowRight");
  assert.equal(rows().length,6);
  rows()[1].key("ArrowRight");
  assert.ok(doc.activeElement===rows()[2],"focus or stable row identity");
  rows()[2].key("Enter");
  assert.equal(id("detail-title").textContent,"영수증");
  rows()[1].parentElement.querySelector(".branch-switch").click();
  assert.equal(id("detail-title").textContent,"결제 화면");
  assert.equal(rows().length,5);
  rows()[1].key("ArrowDown");
  assert.ok(doc.activeElement===rows()[2],"focus or stable row identity");
});

test("result navigation restores query, exact row, scroll, disclosure, and the originating action",async()=>{
  const data=linkedTasks();
  const {id,rows,doc,orders}=await dashboard(data);
  const from=data.threads[0].threadId;
  const childButton=()=>id("task-list").querySelectorAll("button").find(n=>n.dataset.childId==="east:qa");
  id("search").input("출시");
  id("threads").scrollTop=51;
  id("tasks").open=true;
  childButton().click();
  await microtasks(35);
  const back=id("return-location");
  assert.equal(id("detail-title").textContent,"문구 검수");
  assert.equal(id("search").value,"");
  assert.ok(back&&!back.hidden);
  assert.match(back.textContent,/검색/);
  back.click();
  await microtasks(35);
  assert.equal(id("search").value,"출시");
  assert.equal(id("view-chats").getAttribute("aria-pressed"),"true");
  assert.equal(rows().length,1);
  assert.equal(rows()[0].dataset.threadId,from);
  assert.equal(id("threads").scrollTop,51);
  assert.equal(id("tasks").open,true);
  assert.ok(doc.activeElement===childButton());
  assert.equal(back.hidden,true);
  assert.equal(orders("dispatch").length,0);
});

test("return navigation survives a live status change and cannot cross a project or a removed thread",async()=>{
  const data=linkedTasks();
  data.projects.push(project("west"));
  data.threads.push(thread("west","other",{status:"completed"}));
  const {id,choose,rows,orders}=await dashboard(data);
  id("view-children").click();
  const finished=id("stats").querySelectorAll("button").find(n=>n.dataset.filter==="completed");
  finished.click();
  const previous=rows()[0].dataset.threadId;
  id("parent-thread").click();
  const back=id("return-location");
  assert.ok(back&&!back.hidden);
  data.threads.find(n=>n.threadId===previous).status="running";
  id("refresh").click();
  await microtasks(60);
  back.click();
  assert.equal(finished.getAttribute("aria-pressed"),"true");
  assert.equal(id("view-children").getAttribute("aria-pressed"),"true");
  assert.ok(rows().every(n=>n.dataset.threadId!==previous));
  assert.equal(id("reply").disabled,true);
  rows()[0].click();
  const removed=rows()[0].dataset.threadId;
  id("parent-thread").click();
  data.threads=data.threads.filter(t=>t.threadId!==removed);
  id("refresh").click();
  await microtasks(60);
  assert.ok(back.hidden);
  id("view-children").click();
  id("parent-thread").click();
  assert.equal(back.hidden,false);
  choose(id("project"),"west:p1");
  assert.ok(back.hidden);
  assert.equal(orders("dispatch").length,0);
});

test("return shortcut respects composition and restores the prior folded branch without a history loop",async()=>{
  const {id,rows,orders}=await dashboard(linkedTasks());
  id("view-tasks").click();
  rows()[0].parentElement.querySelector(".branch-switch").click();
  assert.equal(rows().length,3);
  id("tasks").open=true;
  id("task-list").querySelectorAll("button").find(n=>n.dataset.childId==="east:qa").click();
  assert.equal(rows().length,6);
  id("detail-title").key("ArrowLeft",{altKey:true,isComposing:true});
  assert.equal(id("detail-title").textContent,"문구 검수");
  id("detail-title").key("ArrowLeft",{altKey:true});
  assert.equal(id("detail-title").textContent,"출시 점검");
  assert.equal(rows().length,3);
  assert.ok(id("return-location").hidden);
  id("task-list").querySelectorAll("button").find(n=>n.dataset.childId==="east:qa").click();
  id("parent-thread").click();
  assert.ok(id("return-location").hidden);
  assert.equal(rows().length,3);
  assert.equal(orders("dispatch").length,0);
});

test("the queue splitter has keyboard, exact range and reset paths with live bounds",async()=>{
  const {id,doc,orders}=await dashboard(linkedTasks());
  const bar=id("width-toggle");
  assert.ok(bar,"keyboard divider missing");
  const box=id("desk-panes");
  box.rect={width:1246,height:640,left:17,top:100};
  const width=()=>Number(bar.getAttribute("aria-valuenow"));
  assert.equal(bar.getAttribute("role"),"separator");
  assert.equal(bar.getAttribute("aria-controls"),"desk-queue");
  bar.focus();
  bar.key("Enter");
  assert.equal(width(),324);
  bar.key("ArrowRight");
  assert.equal(width(),336);
  bar.key("ArrowLeft",{isComposing:true});
  assert.equal(width(),336);
  bar.key("End");
  assert.equal(width(),520);
  bar.key("Home");
  assert.equal(width(),264);
  bar.click();
  assert.equal(id("width-panel").hidden,false);
  assert.ok(doc.activeElement===id("width-range"));
  id("width-range").input("427");
  assert.equal(width(),427);
  assert.equal(box.style["--queue-width"],"427px");
  id("width-reset").click();
  assert.equal(width(),324);
  id("width-range").key("Escape");
  assert.ok(doc.activeElement===bar);
  assert.equal(id("width-panel").hidden,true);
  box.rect={width:812,height:690,left:0,top:40};
  bar.key("End");
  assert.ok(width()<=404 && width()>=280);
  assert.equal(orders("dispatch").length,0);
});

test("a drag ignores other pointers, cancels to its original width and never leaves the dashboard",async()=>{
  const {id,orders}=await dashboard(linkedTasks());
  const bar=id("width-toggle");
  assert.ok(bar,"pointer divider missing");
  id("desk-panes").rect={width:1246,height:640,left:0,top:100};
  const width=()=>Number(bar.getAttribute("aria-valuenow"));
  const pointer=(type,x,pointerId=11)=>bar.emit(type,{pointerId,clientX:x,button:0,isPrimary:true});
  bar.key("Enter");
  pointer("pointerdown",324);
  pointer("pointermove",500,99);
  assert.equal(width(),324);
  pointer("pointermove",458);
  assert.equal(width(),458);
  bar.key("Escape");
  assert.equal(width(),324);
  pointer("pointerup",458);
  pointer("pointerdown",324);
  pointer("pointermove",420);
  pointer("pointercancel",420);
  assert.equal(width(),324);
  pointer("pointerdown",324);
  pointer("pointermove",401);
  pointer("pointerup",401);
  assert.equal(width(),401);
  assert.equal(id("width-panel").hidden,true);
  assert.equal(orders("close").length,0);
  assert.equal(orders("dispatch").length,0);
});

test("search marks exact grapheme spans, keeps pinned text literal and removes old highlights",async()=>{
  const data=linkedTasks(),root=data.threads[0];
  root.title="결제 ＱＡ <i>🔖검토</i>";
  root.pinned=true;
  const {id,rows}=await dashboard(data);
  const title=()=>rows()[0].querySelector(".thread-title");
  id("search").input("결제qa");
  assert.equal(title().querySelector("mark")?.textContent,"결제 ＱＡ");
  assert.equal(title().textContent,root.title);
  assert.ok(title().querySelector("svg"));
  assert.ok(!title().querySelector("i"));
  id("search").input("🔖검");
  assert.equal(title().querySelector("mark")?.textContent,"🔖검");
  id("search").input("");
  assert.equal(title().querySelector("mark"),null);
  assert.equal(title().textContent,root.title);
});

test("the same parent and back target share one visible destination with a descriptive name",async()=>{
  const {id}=await dashboard(linkedTasks());
  id("search").input("출시");
  id("tasks").open=true;
  id("task-list").querySelector("button").click();
  assert.equal(id("return-location").dataset.parent,"true");
  assert.match(id("return-location").textContent,/검색으로.*출시 점검/);
  id("return-location").click();
  assert.equal(id("return-location").hidden,true);
  assert.equal(id("search").value,"출시");
});
