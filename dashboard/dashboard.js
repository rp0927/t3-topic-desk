export function startDashboard(document, window) {

  const byId = id => document.getElementById(id);
  const array = value => Array.isArray(value) ? value : [];
  const text = value => typeof value === "string" ? value : "";
  const fold = value => text(value).normalize("NFKC").toLocaleLowerCase().replace(/\s+/gu, "");
  const titleOf = thread => text(thread.title).trim() || "제목 없는 대화";
  const count = value => value.toLocaleString("ko-KR");
  const hasBridge = () => typeof window.t3Desk?.call === "function";
  const current = () => state.threads.get(state.selected?.threadId);
  const projectName = id => state.projects.get(id)?.title || "프로젝트 미확인";
  const selectedModel = (id, projectId) => availableModels(projectId).find(model => model.id === id);
  const availableModels = projectId => (state.data?.models || []).filter(model =>
    model.projectIds === undefined || array(model.projectIds).includes(projectId));
  const modes = { manager: "총괄 실행", new: "개별 실행", reply: "후속 지시" };
  // Keep search, counts and selection over the complete snapshot. Only create
  // buttons as the list grows. The same keyboard endpoints remain reachable.
  const pageSize=100;
  const state = {
    rowLimit:pageSize, renderDay:"", panel:null,
    view:"chats", parents:new Map(), children:new Map(), depths:new Map(),
    folded:new Set(), branches:new Set(), obscured:0, trail:[], term:"",
    familyScope:null, familyRequest:null, familyResult:null, olderBusy:false,
    data: null, projects: new Map(), threads: new Map(), scope: "", filter: "all",
    visible: [], selected: null, detail: null, detailError: "", snapshotError: "",
    historyLimit: 12, jump: 0, focusTicket: 0, expanded: false,
    reading: null, timer: null, detailVersion: 0, pendingDetails: new Map(),
    editors: new Map(), drafts: new Map(), holds: new Map(), dispatch: null, resultId: null,
    environments: new Map(), projectCounts: new Map(), shortIds: new Map(),
    opening: false, closing: false, composing: false, leaving: null, refreshQueued: false
  };

  const projectGroup = project => JSON.stringify([project.environmentId, project.title]);

  // Scope keys stay opaque. Only shorten display IDs if the result is unambiguous.
  function indexIdentities(data) {
    state.environments = new Map(data.projects.filter(p => p.environmentId)
      .map(p => [p.environmentId, text(p.environmentLabel)]));
    state.projectCounts.clear();
    for (const project of data.projects) {
      const group = projectGroup(project);
      state.projectCounts.set(group, (state.projectCounts.get(group) || 0) + 1);
    }
    const aliases = new Map();
    state.shortIds.clear();
    const ids = new Set([...state.environments.keys(), ...data.projects.map(p => p.id), ...data.threads.map(localId)]);
    for (const id of ids) {
      if (typeof id !== "string" || id.length <= 18) continue;
      const compact = id.slice(0, 6) + "…" + id.slice(-6);
      if (ids.has(compact)) continue;
      const prior = aliases.get(compact);
      if (prior && prior !== id) {
        state.shortIds.delete(prior);
        aliases.set(compact, null);
      } else if (prior !== null) {
        aliases.set(compact, id);
        state.shortIds.set(id, compact);
      }
    }
  }

  const localId = thread => text(thread.localId) || thread.threadId;
  const shortId = id => state.shortIds.get(id) || id;
  const childLabel = thread => ({worker: "하위 작업", fork: "포크", side: "보조 대화", workflow: "워크플로"})[thread.childKind] || "";

  function environmentName(record, full = false) {
    const project = state.projects.get(record.projectId);
    const id = text(record.environmentId) || text(project?.environmentId);
    const label = text(record.environmentLabel) || state.environments.get(id);
    if (!id) return label || "환경 미확인";
    const key = full ? id : shortId(id);
    return label && label !== id ? label + " (" + key + ")" : key;
  }

  function projectLabel(project) {
    const name = text(project.title) || "제목 없는 프로젝트";
    const duplicate = !project.environmentId || state.projectCounts.get(projectGroup(project)) > 1;
    const sameName=[...state.projects.values()].some(p=>p.id!==project.id && fold(p.title)===fold(name));
    return sameName || duplicate ? [name,environmentName(project),duplicate && shortId(project.id)].filter(Boolean).join(" · ") : name;
  }

  function threadIdentity(thread, full = false) {
    return environmentName(thread, full) + " · 대화 " + (full ? localId(thread) : shortId(localId(thread)));
  }

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const use = document.createElementNS(ns, "use");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }

  function button(label, className, action, glyph) {
    const node = element("button", className);
    node.type = "button";
    if (glyph) node.append(icon(glyph));
    if (label) node.append(label);
    node.addEventListener("click", action);
    return node;
  }

  function show(node, value) {
    node.hidden = !value;
    if (node.textContent !== value) node.textContent = value;
  }

  function userError(error, fallback) {
    const message = text(error?.message).trim();
    return message && message.length <= 350 && !/[\r\n]/u.test(message) ? message : fallback;
  }

  function dateLabel(value, format = "full") {
    const d = new Date(value);
    if (!value || !Number.isFinite(d.getTime())) return "시각 미확인";
    const now = new Date();
    const today = now.toDateString() === d.toDateString();
    const pad = n => String(n).padStart(2, "0");
    const date = (d.getFullYear() === now.getFullYear() ? "" : d.getFullYear() + ". ") +
      (d.getMonth() + 1) + ". " + d.getDate() + ".";
    const time = pad(d.getHours()) + ":" + pad(d.getMinutes());
    if (format === "row") return today ? time : date;
    if (format === "read") return (today ? "" : date + " ") + time + ":" + pad(d.getSeconds());
    return date + " " + time;
  }

  function stamp(value, format) {
    const node = element("time", "stamp", dateLabel(value, format));
    if (value && Number.isFinite(Date.parse(value))) {
      node.dateTime = value;
      node.title = new Date(value).toLocaleString("ko-KR");
    }
    return node;
  }

  // A running background task is not a request for a human decision.
  function phase(thread) {
    if (thread.waitingForInput || ["input", "action", "approval", "request"].includes(thread.status)) {
      return ["decision", "결정 대기", 0];
    }
    switch (thread.status) {
      case "running": case "working": return ["running", "실행 중", 1];
      case "starting": case "preparing": return ["running", "준비 중", 1];
      case "failed": case "error": return ["issue", "오류", 2];
      case "interrupted": return ["issue", "중단", 2];
      case "cancelled": return ["issue", "취소됨", 2];
      case "rolled_back": return ["issue", "되돌림", 2];
      case "offline": return ["issue", "연결 끊김", 2];
      case "idle": case "ready":
        if (thread.historyResult === "unanswered") return ["idle", "답변 대기", 3];
        if (thread.historyResult === "checking") return ["idle", "내역 확인 중", 4];
        if (thread.historyResult === "unverified") return ["idle", "종료 미확인", 4];
        return ["idle", "대기 중", 4];
      case "queued": return ["idle", "실행 대기", 3];
      case "waiting": return ["idle", "응답 대기", 3];
      case "connecting": case "reconnecting": return ["idle", "연결 중", 3];
      case "completed": return ["completed", thread.historyResult === "no-report" ? "완료 · 결과 없음" : "완료", 5];
      default:
        if (thread.settledAt) return ["idle", "정리됨", 5];
        return ["idle", "상태 미확인", 4];
    }
  }

  function paintPhase(node, thread) {
    const [tone, label] = phase(thread);
    if (node.dataset.tone === tone && node.textContent === label) return;
    node.dataset.tone = tone;
    node.replaceChildren(icon(tone), label);
  }

  function setOptions(select, values, selected) {
    // Native selects remain mounted during polling, including large model catalogs.
    const unchanged = select.options.length === values.length &&
      values.every(([id, label], i) => select.options[i].value === id && select.options[i].textContent === label);
    if (!unchanged) {
      select.replaceChildren(...values.map(([id, label]) => {
        const option = element("option", "", label);
        option.value = id;
        return option;
      }));
    }
    if (select.value !== selected) select.value = selected;
    select.title = select.selectedOptions[0]?.textContent || "";
  }

  function outcome(message, tone = "", threadId = null) {
    const panel = byId("outcome");
    panel.className = "notice " + tone;
    byId("outcome-text").textContent = message;
    panel.hidden = !message;
    state.resultId = threadId;
    byId("outcome-view").hidden = !threadId || !state.threads.has(threadId);
    byId("outcome-dismiss").hidden = Boolean(state.dispatch) && tone === "";
    if (message) panel.parentElement.scrollTop = panel.parentElement.scrollHeight;
  }

  function closePanel(refocus=false) {
    if (!state.panel) return;
    const key=state.panel;
    state.panel=null;
    byId(key+"-panel").hidden=true;
    const trigger=byId(key+"-toggle");
    if (key!=="width") trigger.setAttribute("aria-expanded","false");
    if(refocus) trigger.focus({preventScroll:true});
  }

  function togglePanel(key) {
    const previous=state.panel;
    closePanel();
    if(previous===key) return;
    state.panel=key;
    if (key!=="width") byId(key+"-toggle").setAttribute("aria-expanded","true");
    byId(key+"-panel").hidden=false;
    byId(key==="width" ? "width-range" : key+"-close").focus({preventScroll:true});
  }

  // This preference belongs to the current desk. Never overwrite T3's sidebar
  // width or turn a temporary viewport clamp into a new user choice.
  function setupDivider() {
    const panes=byId("desk-panes"), handle=byId("width-toggle"), range=byId("width-range");
    const lower=264;
    let preferred=null,drag=null,blockClick=false;
    const bounds=()=>{
      const width=panes.getBoundingClientRect().width;
      const upper=Math.max(lower,Math.min(520,Math.floor(width*.48),Math.floor(width-408)));
      return {upper,normal:Math.min(374,Math.max(278,Math.round(width*.26)))};
    };
    const clamp=(n,limits)=>Math.max(lower,Math.min(limits.upper,Math.round(n)));
    function paint(limits=bounds()) {
      const value=clamp(preferred ?? limits.normal,limits);
      const px=value+"px";
      panes.style.setProperty("--queue-width",px);
      handle.setAttribute("aria-valuemax",String(limits.upper));
      handle.setAttribute("aria-valuenow",String(value));
      handle.setAttribute("aria-valuetext",px);
      range.max=String(limits.upper);
      range.value=String(value);
      byId("width-value").textContent=px;
    }
    function finish(commit) {
      if (!drag) return;
      const pending=drag;
      drag=null;
      blockClick=pending.moved || !commit;
      if (!commit) preferred=pending.original;
      handle.removeAttribute("data-resizing");
      if (handle.hasPointerCapture?.(pending.id)) handle.releasePointerCapture(pending.id);
      paint();
    }
    handle.addEventListener("pointerdown",event=>{
      if (event.isPrimary===false || event.button!==0 || drag) return;
      blockClick=false;
      const limits=bounds();
      drag={id:event.pointerId,x:event.clientX,original:preferred,
        width:clamp(preferred ?? limits.normal,limits),limits,moved:false};
      handle.focus({preventScroll:true});
      handle.setPointerCapture?.(event.pointerId);
    });
    handle.addEventListener("pointermove",event=>{
      if (!drag || drag.id!==event.pointerId) return;
      const delta=event.clientX-drag.x;
      if (!drag.moved && Math.abs(delta)<4) return;
      if (!drag.moved) {
        if (state.panel==="width") closePanel();
        handle.setAttribute("data-resizing","");
        drag.moved=true;
      }
      preferred=clamp(drag.width+delta,drag.limits);
      paint(drag.limits);
    });
    handle.addEventListener("pointerup",event=>{if (drag?.id===event.pointerId) finish(true);});
    for (const type of ["pointercancel","lostpointercapture"]) {
      handle.addEventListener(type,event=>{if (drag?.id===event.pointerId) finish(false);});
    }
    handle.addEventListener("click",event=>{
      if (!blockClick || event.detail===0) {paint();togglePanel("width");}
      blockClick=false;
    });
    handle.addEventListener("keydown",event=>{
      if (event.isComposing || state.composing || event.keyCode===229 || event.ctrlKey || event.metaKey || event.altKey) return;
      if (drag) {
        if (event.key==="Escape") {event.preventDefault();event.stopPropagation();finish(false);}
        return;
      }
      const limits=bounds();
      const value=clamp(preferred ?? limits.normal,limits);
      const step=event.shiftKey ? 40 : 12;
      switch (event.key) {
        case "ArrowLeft": preferred=clamp(value-step,limits);break;
        case "ArrowRight": preferred=clamp(value+step,limits);break;
        case "Home": preferred=lower;break;
        case "End": preferred=limits.upper;break;
        case "Enter": preferred=null;break;
        case " ": if (!event.repeat) togglePanel("width");break;
        default: return;
      }
      event.preventDefault();event.stopPropagation();
      paint(limits);
    });
    range.addEventListener("input",()=>{
      const limits=bounds();
      if (Number.isFinite(Number(range.value))) preferred=clamp(Number(range.value),limits);
      paint(limits);
    });
    byId("width-reset").addEventListener("click",()=>{preferred=null;paint();range.focus({preventScroll:true});});
    byId("width-close").addEventListener("click",()=>closePanel(true));
    window.observeSize?.(panes,()=>{
      if (drag) finish(false);
      if (state.panel==="width" && window.matchMedia?.("(max-width: 760px)").matches) closePanel();
      paint();
    });
    window.addEventListener("pagehide",()=>finish(false));
    paint();
  }

  function usePane(pane,focus=false) {
    document.documentElement.dataset.pane=pane;
    if(!focus || !window.matchMedia?.("(max-width: 760px)").matches) return;
    const target=pane==="reading" ? byId("detail-title") :
      byId("threads").querySelector('[aria-current="true"]') || byId("search");
    target.focus({preventScroll:true});
    if(pane==="list") target.scrollIntoView({block:"nearest"});
  }

  // Compact labels are only for scanning. The chooser and confirmation use exact IDs.
  function modelName(value) {
    return text(value).replace(/^gpt-(\d+(?:\.\d+)*)(?:-([a-z]+))?$/i,(_,v,name)=>
      "GPT-"+v+(name?" "+name[0].toUpperCase()+name.slice(1):""))
      .replace(/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)$/i,(_,n,a,b)=>n[0].toUpperCase()+n.slice(1)+" "+a+"."+b)
      .replace(/^gemini-(\d+)-([a-z]+)$/i,(_,v,n)=>"Gemini "+v+" "+n[0].toUpperCase()+n.slice(1));
  }

  function paintHealth() {
    const failure = state.snapshotError;
    const data = state.data;
    const warnings = array(data?.warnings).filter(item => typeof item === "string" && item.trim());
    const health = failure ? "error" : warnings.length ? "warning" : "ok";
    byId("connection").dataset.health = health;
    show(byId("connection-label"), failure ? (data ? "갱신 실패" : "연결 안 됨") :
      warnings.length ? "일부 확인 필요" : "연결됨");
    byId("read-at").textContent = data ? dateLabel(data.readAt, "read") + " 조회" : "";
    byId("refresh").title=["새로고침",byId("connection-label").textContent,byId("read-at").textContent].filter(Boolean).join(" · ");
    show(byId("read-error"), failure ? failure + (data ? " 마지막으로 조회한 내용을 표시합니다." : "") : "");
    byId("warnings").hidden = !warnings.length;
    byId("warning-summary").textContent = "확인이 필요한 항목 " + count(warnings.length) + "건";
    byId("warning-list").replaceChildren(...warnings.map(item => element("li", "", item)));
    byId("outcome-view").hidden = !state.threads.has(state.resultId);
    if (!data) {
      setOptions(byId("project"), [["", "프로젝트 미연결"]], "");
      byId("list-empty-text").textContent = "대화 목록을 조회할 수 없습니다.";
      byId("no-selection-title").textContent = "T3 Code 연결을 확인해 주세요";
      byId("no-selection-hint").textContent = "연결 후 상단의 새로고침을 누르면 대화를 다시 불러옵니다.";
      byId("quotas").replaceChildren(element("p", "meta", "사용 한도를 조회할 수 없습니다."));
    }
    syncActions();
  }

  function quotaSources(projectId) {
    const project = state.projects.get(projectId);
    return state.data.quotas.filter(source => {
      if (!projectId) return !Array.isArray(source.projectIds) || source.projectIds.some(id => state.projects.has(id));
      if (!project) return false;
      if (source.environmentId && project.environmentId && source.environmentId !== project.environmentId) return false;
      if (Array.isArray(source.projectIds)) return source.projectIds.includes(projectId);
      // An older, unscoped account cannot be attributed to one of several environments.
      return state.projects.size === 1 || Boolean(source.environmentId && source.environmentId === project.environmentId);
    });
  }

  function staleQuota(source) {
    const at = Date.parse(source.checkedAt);
    return Boolean(state.snapshotError) || !Number.isFinite(at) || Date.now() - at > 5 * 60_000 || at > Date.now() + 60_000;
  }

  function exhausted(windowData) {
    // T3 rounds the displayed remainder, so 99.7% spent can also display as 0%.
    return Number.isFinite(windowData.usedPercent) ? windowData.usedPercent >= 100 : windowData.remainingPercent === 0;
  }

  function overage(windowData) {
    return windowData.overageAllowed === true ? "초과 사용 가능" :
      windowData.overageAllowed === false ? "초과 사용 불가" : "초과 사용 여부 미확인";
  }

  function appliesToModel(source, windowData, slug) {
    const models = array(windowData.modelIds);
    const providers = array(windowData.providerIds);
    if (models.length && !models.includes(slug)) return false;
    if (providers.length && !providers.includes(slug.split("/")[0])) return false;
    // T3 also uses provider-specific pools when explicit model IDs are absent.
    const id = text(windowData.id);
    const has = (...ids) => source.windows.some(item => ids.includes(item.id));
    if (source.driver === "codex" && id === "individual" && has("primary", "secondary")) return false;
    if (source.driver === "claudeAgent") {
      if (id === "monthly_spend" && has("five_hour", "seven_day")) return false;
      if (id.startsWith("seven_day_")) return slug.toLowerCase().replace(/[^a-z0-9]+/g, "_").includes(id.slice(10));
    }
    if (source.driver === "antigravity" && /^(gemini|3p)-/.test(id) && /^(gemini|claude|gpt)-/.test(slug)) {
      return id.startsWith("gemini-") === slug.startsWith("gemini-");
    }
    if (source.driver === "opencode" && id.startsWith("go_")) return slug.startsWith("opencode-go/");
    if (source.driver === "cursor") {
      const automatic = /^(auto|default|grok|composer)/.test(slug);
      if (id === "autoPercentUsed") return automatic;
      if (id === "totalPercentUsed" && has("apiPercentUsed") && has("autoPercentUsed")) return false;
      if (id === "apiPercentUsed" && automatic && has("autoPercentUsed")) {
        return source.windows.some(w => w.id === "autoPercentUsed" && exhausted(w));
      }
    }
    return true;
  }

  function paintModelQuota(editor) {
    const { mode, draft, projectId } = editor;
    const model = mode === "reply" ? current() :
      selectedModel(mode === "manager" ? state.data.managerModelId : draft.modelId, projectId);
    const provider = mode === "reply" ? model?.providerInstanceId : model?.provider;
    const slug = text(model?.model);
    const warnings = [];
    if (projectId && provider && slug) {
      const sources = quotaSources(projectId).filter(source => (source.instanceId || source.driver) === provider);
      for (const source of sources) {
        for (const w of source.windows) {
          if (!exhausted(w) || !appliesToModel(source, w, slug)) continue;
          const elapsed = Date.parse(w.resetsAt) <= Date.now();
          const status = elapsed ? "조회 당시 소진 · 초기화 시각 지남" : staleQuota(source) ? "이전 조회에서 소진" : "한도 소진";
          warnings.push([w.label || w.kind || "사용 한도", status, overage(w)].join(" · "));
        }
      }
    }
    show(editor.quota, warnings.length ? slug + " · " + warnings.join("\n") : "");
  }

  function paintQuotas() {
    if (!state.data) return;
    const root = byId("quotas");
    const projectId = state.editors.get("new")?.projectId || state.editors.get("reply")?.projectId || state.scope;
    const project = state.projects.get(projectId);
    byId("quota-scope").textContent = project ? projectLabel(project) : projectId ? "프로젝트 연결 끊김" : "전체 프로젝트";
    const rows = [];
    const sources=quotaSources(projectId);
    let spent=0,unconfirmed=0;
    for (const source of sources) {
      const section = element("section", "provider");
      const top = element("div", "quota-top");
      const provider = source.displayName || source.driver || "제공자 미확인";
      top.append(element("h3", "", provider));
      if (source.plan) top.append(element("span", "plan", source.plan));
      section.append(top);
      const account = [environmentName(source), text(source.instanceId)].filter(Boolean).join(" · ");
      section.append(element("p", "quota-account meta", account));
      const checkedAt = Date.parse(source.checkedAt);
      const stale = staleQuota(source);
      const checked = element("div", "checked");
      checked.dataset.old = String(stale);
      checked.append(stale ? "이전 조회" : "조회 시각", stamp(source.checkedAt));
      if (!Number.isFinite(checkedAt)) checked.textContent = "조회 시각 미확인";
      section.append(checked);
      if (!array(source.windows).length) {
        unconfirmed++;
        section.append(element("p", "window meta", "제공된 한도 정보가 없습니다."));
      }
      for (const windowData of array(source.windows)) {
        const w = element("div", "window");
        const reset = Date.parse(windowData.resetsAt);
        const elapsed = Number.isFinite(reset) && reset <= Date.now();
        w.dataset.old = String(stale || elapsed);
        const label = windowData.label || windowData.kind || "사용 한도";
        const left = windowData.remainingPercent;
        const valid = Number.isFinite(left) && left >= 0 && left <= 100;
        if(stale || elapsed || (!valid && !exhausted(windowData))) unconfirmed++;
        else if(exhausted(windowData)) spent++;
        const line = element("div", "window-top");
        const remainder = !valid ? "미확인" : left === 0 && !exhausted(windowData) ? "1% 미만" : left + "%";
        line.append(element("span", "", label), element("strong", "", remainder));
        w.append(line);
        if (valid) {
          const bar = element("progress");
          bar.max = 100;
          bar.value = left;
          bar.setAttribute("aria-label", provider + " " + label + " 조회 당시 잔여량");
          w.append(bar);
        }
        w.append(element("p", "reset", Number.isFinite(reset)
          ? dateLabel(windowData.resetsAt) + (elapsed ? " 초기화 시각 지남" : " 초기화")
          : "초기화 시각 미확인"));
        if (exhausted(windowData)) {
          w.append(element("p", "exhausted", (elapsed || stale ? "조회 당시 소진" : "한도 소진") + " · " + overage(windowData)));
        }
        const providers = array(windowData.providerIds).filter(id => text(id));
        if (providers.length) w.append(element("p", "applicable", "적용 제공자 · " + providers.join(", ")));
        const ids = array(windowData.modelIds).filter(id => typeof id === "string" && id.length);
        if (ids.length) w.append(element("p", "applicable", "적용 모델 · " + ids.join(", ")));
        section.append(w);
      }
      rows.push(section);
    }
    if (!rows.length) rows.push(element("p", "meta", "조회된 한도 정보가 없습니다."));
    const trigger=byId("quota-toggle");
    const unknown=!sources.length || unconfirmed>0;
    trigger.dataset.state=spent ? "exhausted" : unknown ? "unknown" : "normal";
    show(byId("quota-badge"),spent ? "소진 "+count(spent) : "");
    const notice=spent ? "한도 소진 "+count(spent)+"개 구간" : unknown ? "일부 미확인" : "제공자별 잔여량";
    trigger.setAttribute("aria-label","사용 한도 · "+notice);
    trigger.title="사용 한도 · "+notice+" · 조회 기준과 초기화 시각 보기";
    const scroll = root.closest(".rail").scrollTop;
    root.replaceChildren(...rows);
    root.closest(".rail").scrollTop = scroll;
  }

  function scopedThreads() {
    return [...state.threads.values()].filter(thread => !state.scope || thread.projectId === state.scope);
  }

  const viewLabels = {chats:"전체 대화",tasks:"전체 작업",children:"하위 작업"};
  const isWorker = thread => thread?.childKind === "worker" || state.parents.has(thread?.threadId);

  // Preserve scoped IDs. A fork, workflow or side chat is never a delegated task.
  // For older clients, trust an explicit pending link only within the same project.
  function indexFamilies(rows) {
    const parentOf = new Map(), childrenOf = new Map();
    const scoped = new Map(rows.map(row => [row.threadId,row]));
    const attach = (parent, child) => {
      if (parentOf.has(child.threadId)) return;
      parentOf.set(child.threadId,parent);
      const children = childrenOf.get(parent.threadId) || [];
      children.push(child);
      childrenOf.set(parent.threadId,children);
    };
    for (const child of rows) {
      const parent = scoped.get(child.parentThreadId);
      if (linkedWorker(parent,child)) attach(parent,child);
    }
    for (const parent of rows) {
      for (const task of array(parent.pendingTasks)) {
        const child = scoped.get(task.childThreadId);
        if (task.kind === "subagent" && child && !child.childKind && relatedThread(parent,child) &&
            (!child.parentThreadId || child.parentThreadId === parent.threadId)) attach(parent,child);
      }
    }
    state.parents=parentOf;
    state.children=childrenOf;
  }

  // Iterative traversal handles long chains and incomplete or cyclic snapshots.
  function orderedTasks(matches) {
    state.depths.clear();
    if (state.view !== "tasks") return matches;
    const n=matches.length;
    if (!n || !state.parents.size) return matches;
    const positions=new Map();
    for(let i=0;i<n;i++) positions.set(matches[i].threadId,i);
    // Three compact links per row; -1 means no link, -2 means root or visited.
    // Reverse insertion preserves the sorted order within each group.
    const Links=n<32768 ? Int16Array : Int32Array;
    const parents=new Links(n),first=new Links(n).fill(-1),next=new Links(n);
    for(let i=n-1;i>=0;i--) {
      const p=positions.get(state.parents.get(matches[i].threadId)?.threadId);
      if (p===undefined || p===i) next[i]=-2;
      else {
        parents[i]=p;
        next[i]=first[p];
        first[p]=i;
      }
    }
    const result=new Array(n);
    let count=0;
    for(let pass=0;pass<2;pass++) for(let start=0;start<n && count<n;start++) {
      if(first[start]===-2 || (pass===0 && next[start]!==-2)) continue;
      let row=start,depth=0;
      for(;;) {
        const child=first[row];
        if(child!==-2) {
          first[row]=-2;
          const thread=matches[row];
          result[count++]=thread;
          state.depths.set(thread.threadId,depth);
          if(child>=0) {row=child;depth++;continue;}
        }
        while(depth>0 && next[row]<0) {row=parents[row];depth--;}
        if(depth===0) break;
        row=next[row];
      }
    }
    return result;
  }

  function expandAncestors(thread) {
    const visited=new Set();
    for (let parent=state.parents.get(thread?.threadId);parent && !visited.has(parent.threadId);parent=state.parents.get(parent.threadId)) {
      visited.add(parent.threadId);
      state.folded.delete(parent.threadId);
    }
  }

  // Only fold real edges of the rendered tree. Filtered results stay reachable,
  // including orphans and cyclic snapshots where raw parent links can loop.
  function filterBranches(tree,enabled) {
    state.branches.clear();
    state.obscured=0;
    if (!enabled) return tree;
    const visible=[];
    let cutoff=Infinity;
    for (let i=0;i<tree.length;i++) {
      const item=tree[i];
      const depth=state.depths.get(item.threadId) ?? 0;
      const hasChildren=(state.depths.get(tree[i+1]?.threadId) ?? -1)>depth;
      if (hasChildren) state.branches.add(item.threadId);
      if (depth>cutoff) {state.obscured++;continue;}
      visible.push(item);
      cutoff=hasChildren && state.folded.has(item.threadId) ? depth : Infinity;
    }
    return visible;
  }

  function toggleBranch(id) {
    if (!state.branches.has(id)) return;
    if (state.folded.has(id)) state.folded.delete(id);
    else state.folded.add(id);
    applyFilters(false,null,true);
  }

  function taskSummary(thread) {
    const children=state.children.get(thread.threadId) || [];
    if (!children.length) return "";
    const totals={decision:0,running:0,completed:0,issue:0,idle:0};
    for (const child of children) totals[phase(child)[0]]++;
    return ["하위 "+count(children.length)+"건",totals.running && "실행 "+count(totals.running),
      totals.decision && "결정 "+count(totals.decision),totals.issue && "오류·중단 "+count(totals.issue),
      totals.completed && "완료 "+count(totals.completed)].filter(Boolean).join(" · ");
  }

  function paintLoaders() {
    const older=byId("load-older"), more=byId("load-families");
    const info=state.familyResult, checking=Boolean(state.familyRequest);
    const pending = state.scope ? state.data?.olderByProject?.[state.scope] : state.data?.olderCount;
    const active=state.view !== "chats";
    const failed=state.data?.olderFailed;
    older.hidden=!(pending || failed || state.olderBusy);
    older.disabled=Boolean(state.olderBusy || state.data?.olderLoading || state.data?.olderExhausted);
    older.textContent=state.data?.olderExhausted ? "남은 대화 수 확인 필요" : older.disabled ? "이전 대화 조회 중…" :
      failed ? "이전 대화 다시 조회" : "이전 대화 더 보기 ("+count(pending||0)+")";
    const unvisited=Number(state.data?.familyRemaining?.[state.scope] ?? info?.remaining ?? 0);
    more.hidden=!active || checking || !(unvisited || info?.failed);
    more.textContent=info?.failed ? "하위 작업 다시 조회" : "나머지 "+count(unvisited)+"개 대화 확인";
    const label = !active ? "" : checking ? "하위 작업 확인 중…" : info?.failed ?
      "일부 미확인" : unvisited ? "일부만 조회" : "";
    if (byId("family-state").textContent !== label) byId("family-state").textContent=label;
  }

  async function loadFamilies() {
    const scope=state.scope;
    if (state.familyRequest || !hasBridge() || state.closing) return;
    if (!state.data?.familyRemaining && !state.data?.canReadFamilies) return;
    const ticket={scope};
    state.familyRequest=ticket;
    state.familyScope=scope;
    paintLoaders();
    try {
      let result=await window.t3Desk.call("families",{projectId:scope});
      // A small remaining page can finish in the same visit. Keep larger
      // inventories explicit, and never loop, retry errors or cross a scope.
      if (!state.closing && !document.hidden && state.view!=="chats" && state.scope===scope &&
          result?.checked>0 && result.failed===0 && result.remaining>0 && result.remaining<=24) {
        result=await window.t3Desk.call("families",{projectId:scope});
      }
      if (!state.closing && state.scope===scope) state.familyResult=result;
    } catch {
      if (state.scope===scope) state.familyResult={failed:1};
    } finally {
      state.familyRequest=null;
      if (!state.closing) {
        await refresh();
        paintLoaders();
        if (state.view!=="chats" && state.scope!==scope) loadFamilies();
      }
    }
  }

  async function loadOlder() {
    if (state.olderBusy || !hasBridge() || state.closing) return;
    state.olderBusy=true;
    paintLoaders();
    try { await window.t3Desk.call("older",{projectId:state.scope}); }
    catch { outcome("이전 대화를 불러오지 못했습니다. 다시 조회해 주세요.","error"); }
    finally {
      state.olderBusy=false;
      if (!state.closing) { await refresh(); paintLoaders(); }
    }
  }

  function chooseView(view) {
    if (!Object.hasOwn(viewLabels,view) || !state.data) return;
    state.trail=[];
    const previous=current();
    state.view=view;
    usePane("list");
    state.filter="all";
    byId("search").value="";
    const parent = view==="chats" && isWorker(previous) ? state.parents.get(previous.threadId) : null;
    applyFilters(false,parent && !isWorker(parent) ? parent : null);
    byId("tasks").open=false;
    if (view!=="chats" && (state.familyScope !== state.scope || state.data?.familyRemaining?.[state.scope])) loadFamilies();
    byId("threads").querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"});
  }

  function paintCountsHint() {
    const partial=Boolean(state.data?.familyRemaining?.[state.scope] || state.familyResult?.failed || state.familyRequest);
    for (const key of ["tasks","children"]) {
      const n=byId("count-"+key);
      n.dataset.partial=String(partial);
      n.title=partial ? "현재 확인한 수입니다. 전체 작업에서 완료된 하위 작업도 불러올 수 있습니다." : "";
    }
  }

  function viewRows() {
    const rows=scopedThreads();
    indexFamilies(rows);
    const conversations=rows.filter(t=>!isWorker(t));
    const workers=rows.filter(isWorker);
    const groups={chats:conversations,tasks:rows,children:workers};
    paintCountsHint();
    for (const [key,items] of Object.entries(groups)) {
      byId("view-"+key).setAttribute("aria-pressed",String(state.view===key));
      byId("count-"+key).textContent=state.projects.size ? count(items.length) : "—";
    }
    byId("scope-label").textContent=viewLabels[state.view];
    byId("threads").setAttribute("aria-label",viewLabels[state.view]+" 선택");
    paintLoaders();
    return groups[state.view];
  }

  function paintStats(threads) {
    const totals = { all: threads.length, running: 0, decision: 0, idle: 0, completed: 0, issue: 0 };
    for (const thread of threads) {
      const [key] = phase(thread);
      totals[key]++;
    }
    const unknown = !state.projects.size || (state.scope && !state.projects.has(state.scope));
    const buttons = [...byId("stats").querySelectorAll("button")];
    const focused = document.activeElement;
    for (const node of buttons) {
      const filter = node.dataset.filter;
      // Preserve the escape route if a live refresh empties the selected filter.
      node.hidden = !unknown && filter !== "all" && filter !== state.filter && totals[filter] === 0;
      node.querySelector("strong").textContent = unknown ? "—" : count(totals[filter]);
      node.setAttribute("aria-pressed", String(filter === state.filter));
      node.dataset.present=String(!unknown && totals[filter]>0);
      if(filter==="all") node.setAttribute("aria-label","모든 상태 보기");
      node.disabled = Boolean(unknown);
    }
    if (buttons.includes(focused) && focused.hidden) {
      buttons.find(node => node.dataset.filter === state.filter)?.focus({preventScroll:true});
    }
  }

  function createRow(thread) {
    const node = button("", "thread", () => {
      const target=state.threads.get(node.dataset.threadId);
      if (!target) return;
      if (target.threadId!==current()?.threadId) state.trail=[];
      selectThread(target);
      usePane("reading",true);
    });
    node.dataset.threadId = thread.threadId;
    const meta = element("span", "thread-meta");
    meta.append(element("span", "state"), element("span", "thread-context"));
    const identity = element("span", "thread-identity");
    identity.append(element("span", "thread-environment"), element("span", "thread-id"));
    const branch=element("span","branch-count");
    branch.append(icon("branch"),element("span","branch-value"));
    node.append(element("span","thread-parent"),element("span","thread-title"),stamp(null),identity,meta,element("span","thread-family sr-only"),branch);
    const entry=element("div","thread-entry");
    entry.dataset.key=thread.threadId;
    entry.append(node);
    return entry;
  }

  function paintBranch(node,thread,summary,value,tone) {
    const entry=node.parentElement;
    let trigger=entry.querySelector(".branch-switch");
    if (!state.branches.has(thread.threadId)) {
      if (trigger) {
        if (trigger===document.activeElement) node.focus({preventScroll:true});
        trigger.remove();
      }
      return;
    }
    if (!trigger) {
      trigger=button("","branch-switch",()=>toggleBranch(thread.threadId));
      trigger.append(element("span","branch-number"),icon("next"));
      trigger.setAttribute("aria-keyshortcuts","ArrowLeft ArrowRight");
      entry.append(trigger);
    }
    const expanded=!state.folded.has(thread.threadId);
    const action=expanded ? "하위 작업 접기" : "하위 작업 펼치기";
    const caption=[action,titleOf(thread),summary].join(" · ");
    if (trigger.getAttribute("aria-label")!==caption) {
      trigger.setAttribute("aria-label",caption);
      trigger.title=caption+(expanded?" (←)":" (→)");
    }
    if (trigger.getAttribute("aria-expanded")!==String(expanded)) trigger.setAttribute("aria-expanded",String(expanded));
    if (trigger.dataset.tone!==tone) trigger.dataset.tone=tone;
    const number=trigger.querySelector(".branch-number");
    if (number.textContent!==value) number.textContent=value;
  }

  const highlights=new WeakMap();
  let segments;
  function titleParts(name,term) {
    if (!term) return [name];
    const offset=fold(name).indexOf(term);
    if (offset<0) return [name];
    // The index is normalized for comparison, while the visible text stays in
    // its original spelling. Avoid slicing through Hangul clusters or emoji.
    segments ??=new Intl.Segmenter("ko",{granularity:"grapheme"});
    let seen=0,first=-1;
    for (const {segment,index} of segments.segment(name)) {
      seen+=fold(segment).length;
      if (first<0 && seen>offset) first=index;
      if (seen>=offset+term.length && first>=0) {
        const end=index+segment.length;
        return [name.slice(0,first),element("mark","title-hit",name.slice(first,end)),name.slice(end)];
      }
    }
    return [name];
  }

  function updateRow(node, thread, selected) {
    const name = titleOf(thread);
    const label = node.querySelector(".thread-title");
    const tone=phase(thread)[0];
    if(node.dataset.tone!==tone) node.dataset.tone=tone;
    const depth=state.depths.get(thread.threadId) || 0;
    const indent=String(Math.min(3,depth));
    if (node.dataset.depth!==indent) node.dataset.depth=indent;
    const parent=state.parents.get(thread.threadId);
    const contextLabel = node.querySelector(".thread-parent");
    const parentText = isWorker(thread) && (!depth || depth>=3)
      ? parent ? "상위 · "+titleOf(parent) : "상위 대화 미조회" : "";
    if (contextLabel.textContent!==parentText) contextLabel.textContent=parentText;
    if (contextLabel.hidden!==!parentText) contextLabel.hidden=!parentText;
    const family=node.querySelector(".thread-family");
    const summary=taskSummary(thread);
    if (family.textContent!==summary) family.textContent=summary;
    if (family.hidden!==!summary) family.hidden=!summary;
    const branch=node.querySelector(".branch-count");
    if(branch.hidden!==!summary) branch.hidden=!summary;
    if(summary && branch.title!==summary) {
      branch.title=summary;
      branch.setAttribute("aria-hidden","true");
      const jobs=state.children.get(thread.threadId);
      const waiting=jobs.filter(job=>phase(job)[0]==="decision").length;
      const issues=jobs.filter(job=>phase(job)[0]==="issue").length;
      const done=jobs.filter(job=>phase(job)[0]==="completed").length;
      branch.dataset.tone=waiting?"decision":issues?"issue":done===jobs.length?"completed":"running";
      branch.querySelector(".branch-value").textContent=waiting ? "결정 "+count(waiting) :
        issues ? "오류·중단 "+count(issues) : count(done)+"/"+count(jobs.length);
    }
    if (summary || node.parentElement.children.length>1) {
      paintBranch(node,thread,summary,branch.querySelector(".branch-value").textContent,branch.dataset.tone);
    }
    const duplicate=String(state.duplicateTitles.has(fold(name)));
    if(node.dataset.ambiguous!==duplicate) node.dataset.ambiguous=duplicate;
    const meta = node.querySelector(".thread-meta");
    const context = meta.querySelector(".thread-context");
    const prefix=[thread.snoozed && "나중에",!isWorker(thread) && childLabel(thread)].filter(Boolean);
    const crossProject=parent && thread.projectId!==parent.projectId;
    const location=!state.scope && state.projects.size>1 && (!parent || crossProject) ? projectName(thread.projectId) : "";
    const info=[...prefix,location,isWorker(thread) && modelName(thread.model)].filter(Boolean).join(" · ");
    if (label.textContent !== name || Boolean(label.querySelector("svg")) !== Boolean(thread.pinned) ||
        highlights.get(label)!==state.term) {
      label.replaceChildren(...(thread.pinned ? [icon("pin")] : []),...titleParts(name,state.term));
      highlights.set(label,state.term);
    }
    const environment = node.querySelector(".thread-environment");
    const id = node.querySelector(".thread-id");
    // In a narrow row the disambiguating ID must precede a potentially long shared label.
    const envId = text(thread.environmentId) || text(state.projects.get(thread.projectId)?.environmentId);
    const envLabel = state.environments.get(envId);
    const envName = envId && envLabel && envLabel !== envId ? shortId(envId) + " · " + envLabel : environmentName(thread);
    const identifier = "대화 " + shortId(localId(thread));
    if (environment.textContent !== envName) environment.textContent = envName;
    if (id.textContent !== identifier) id.textContent = identifier;
    paintPhase(meta.querySelector(".state"), thread);
    if (context.textContent !== info) context.textContent = info;
    const date = thread.updatedAt || thread.createdAt;
    const time = node.querySelector("time");
    if (time.dateTime !== (date || "") || time.textContent !== dateLabel(date, "row")) {
      time.replaceWith(stamp(date, "row"));
    }
    const tooltip=[name,phase(thread)[1],location || projectName(thread.projectId),thread.model,summary].filter(Boolean).join(" · ");
    if (node.title!==tooltip) node.title=tooltip;
    if (node.getAttribute("aria-current")!==String(selected)) node.setAttribute("aria-current",String(selected));
  }

  function growRows(count=pageSize) {
    if (state.rowLimit>=state.visible.length) return;
    state.rowLimit=Math.min(state.visible.length,state.rowLimit+count);
    paintRows(true);
  }

  function paintRows(keepPosition) {
    const root = byId("threads");
    const focus = document.activeElement;
    const focusedRow = root.contains(focus) ? focus.closest(".thread-entry")?.dataset.key : null;
    const scroll = root.scrollTop;
    const rows = new Map([...root.children].map(node => [node.dataset.key, node]));
    if (!keepPosition) state.rowLimit=pageSize;
    const selectedAt=state.visible.findIndex(t=>t.threadId===state.selected?.threadId);
    if (selectedAt>=state.rowLimit) state.rowLimit=Math.ceil((selectedAt+1)/pageSize)*pageSize;
    const shown=state.visible.slice(0,state.rowLimit);
    const visibleIds = new Set(shown.map(thread => thread.threadId));
    const focusId = visibleIds.has(focusedRow) ? focusedRow :
      visibleIds.has(state.selected?.threadId) ? state.selected.threadId : state.visible[0]?.threadId;
    let slot = root.firstElementChild;
    for (let i=0;i<shown.length;i++) {
      const thread=shown[i], id=thread.threadId;
      const entry = rows.get(id) || createRow(thread);
      rows.delete(id);
      const depth=state.depths.get(id);
      const line=depth && depth===state.depths.get(shown[i+1]?.threadId) &&
        state.parents.get(id)===state.parents.get(shown[i+1]?.threadId) ? String(Math.min(3,depth)) : "";
      if (entry.dataset.line!==line) entry.dataset.line=line;
      updateRow(entry.firstElementChild, thread, id === state.selected?.threadId);
      setRowTabStop(entry,id===focusId);
      if (slot !== entry) root.insertBefore(entry, slot);
      slot = entry.nextElementSibling;
    }
    for (const row of rows.values()) row.remove();
    if (focusedRow && (!focus.isConnected || document.activeElement !== focus)) {
      (focus.isConnected ? focus : root.querySelector('[tabindex="0"]') || byId("search")).focus({ preventScroll: true });
    }
    root.scrollTop = keepPosition ? scroll : 0;
    const empty = !state.visible.length;
    root.hidden = empty;
    byId("list-empty").hidden = !empty;
    const filtered = Boolean(byId("search").value.trim()) || state.filter !== "all";
    byId("list-empty-text").textContent = filtered ? "조건에 맞는 항목이 없습니다." :
      state.view==="children" && state.projects.size ? (state.familyRequest ? "하위 작업을 확인하는 중입니다." : "조회된 하위 작업이 없습니다.") :
      state.projects.size ? "조회된 대화가 없습니다." : "프로젝트를 먼저 연결해 주세요.";
    byId("reset-filter").hidden = !filtered;
    const more=byId("load-rows");
    const left=state.visible.length-shown.length;
    more.hidden=!left;
    more.textContent=left ? "다음 "+count(Math.min(pageSize,left))+"건 보기" : "";
    const label=state.projects.size && (left || filtered) ?
      (left ? count(shown.length)+" / " : "")+count(state.visible.length)+"건" : "";
    const counter=byId("match-count");
    if (counter.textContent!==label) {
      counter.textContent=label;
      counter.title=left ? "현재 보이는 항목 / 조건에 맞는 전체 항목" : "조건에 맞는 항목";
    }
    state.renderDay=new Date().toDateString();
  }

  function applyFilters(automatic = false, requested = null, keepPosition = false, restore = false) {
    if (!state.data) return;
    const rows = viewRows();
    const names=new Set();
    state.duplicateTitles=new Set();
    for (const t of rows) {
      const key=fold(titleOf(t));
      if (names.has(key)) state.duplicateTitles.add(key);
      names.add(key);
    }
    paintStats(rows);
    const query = fold(byId("search").value);
    state.term=query;
    const matches = rows.filter(thread => {
      if (state.filter !== "all" && phase(thread)[0] !== state.filter) return false;
      return !query || fold([thread.title, thread.groupName, thread.model, projectName(thread.projectId),
        threadIdentity(thread, true), thread.threadId, childLabel(thread),state.parents.get(thread.threadId)?.title]
        .filter(Boolean).join(" ")).includes(query);
    });
    // Leave existing rows in place while a reader is navigating the list.
    const root = byId("threads");
    const preserveOrder = automatic && (root.scrollTop > 0 || root.contains(document.activeElement));
    const rank = new Map(state.visible.map((thread, index) => [thread.threadId, index]));
    matches.sort((a, b) => {
      if (preserveOrder) {
        const difference = (rank.get(a.threadId) ?? Infinity) - (rank.get(b.threadId) ?? Infinity);
        if (difference) return difference;
      }
      return phase(a)[2] - phase(b)[2] || Number(b.pinned) - Number(a.pinned) ||
        (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0);
    });
    const tree=orderedTasks(matches);
    const canFold=state.view==="tasks" && !query && state.filter==="all" && state.parents.size>0;
    state.visible=filterBranches(tree,canFold);
    const foldButton=byId("fold-children");
    foldButton.hidden=!state.branches.size;
    const allOpen=!state.obscured;
    foldButton.setAttribute("aria-expanded",String(allOpen));
    const collapseText=allOpen ? "하위 접기" : "하위 펼치기 · "+count(state.obscured)+"건 접힘";
    const folded=allOpen ? "" : count(state.obscured);
    if (foldButton.dataset.count!==folded) foldButton.dataset.count=folded;
    if(foldButton.title!==collapseText) {
      foldButton.title=collapseText;
      foldButton.setAttribute("aria-label",collapseText);
      foldButton.replaceChildren(icon(allOpen?"fold":"unfold"));
    }
    const previous = state.selected;
    const stillVisible = state.visible.find(thread => thread.threadId === previous?.threadId);
    // A poll can remove the chosen row from a filter. Never silently retarget a reply.
    let anchor=requested || stillVisible;
    if (!anchor && !automatic && state.obscured && previous && state.depths.has(previous.threadId)) {
      // Collapsing a branch containing the current selection moves to its nearest
      // visible ancestor. Never redirect a reply merely because data refreshed.
      const available=new Set(state.visible.map(row=>row.threadId));
      let item=previous;
      for (let i=0;i<tree.length && item && !anchor;i++) {
        item=state.parents.get(item.threadId);
        if (available.has(item?.threadId)) anchor=item;
      }
    }
    const next = restore ? state.visible.find(item=>item.threadId===requested?.threadId) :
      anchor || (automatic && previous ? current() || previous : state.visible[0]);
    if (next?.threadId !== previous?.threadId) selectThread(next, false);
    else {
      state.selected = next || null;
      paintDetailHeader();
    }
    paintRows(automatic || keepPosition);
  }

  function selectThread(thread, repaint = true) {
    if (state.selected?.threadId === thread?.threadId) return;
    if(state.panel==="identity") closePanel();
    closeEditor("reply", false);
    state.selected = thread || null;
    state.detail = null;
    state.detailError = "";
    state.detailVersion++;
    state.historyLimit = 12;
    state.taskListSignature=null;
    state.jump = 0;
    window.t3Desk?.history?.(null);
    byId("messages").replaceChildren();
    byId("messages").scrollTop = 0;
    // Child rows already occupy the task list. Expand here only on demand
    // or when returning from a specific result.
    byId("tasks").open = false;
    byId("latest").hidden = true;
    byId("latest-label").textContent = "최근 답변";
    paintDetailHeader();
    if (repaint) paintRows(true);
    if (thread) readDetail();
  }

  function lastLocation() {
    while (state.trail.length) {
      const saved=state.trail.at(-1);
      const thread=state.threads.get(saved.id);
      if (saved.scope===state.scope && thread && thread.projectId===saved.project && state.projects.has(saved.project)) return saved;
      state.trail.pop();
    }
    return null;
  }

  function paintReturn() {
    const saved=lastLocation();
    const back=byId("return-location");
    back.hidden=!saved;
    if (!saved) {
      back.removeAttribute("title");
      back.removeAttribute("aria-label");
      back.dataset.parent="false";
      byId("return-label").textContent="이전 보기";
      return;
    }
    const target=state.threads.get(saved.id);
    const label=saved.query ? "검색으로" : saved.filter!=="all" ? "필터로" : "이전 보기";
    const item=current();
    const sameParent=saved.id===(state.parents.get(item?.threadId)?.threadId || item?.parentThreadId);
    const title=[label+" 돌아가기",viewLabels[saved.view],sameParent && "상위 대화",titleOf(target)].filter(Boolean).join(" · ");
    back.dataset.parent=String(sameParent);
    byId("return-label").textContent=sameParent ?
      ((saved.query || saved.filter!=="all" ? label : "상위 대화")+" · "+titleOf(target)) : label;
    back.title=title+" (Alt+←)";
    back.setAttribute("aria-label",title);
  }

  // Keep the navigation trail inside the open desk. It contains scoped keys
  // and list state, never response text, execution parameters or credentials.
  function rememberLocation(destination) {
    const source=current();
    if (!source || source.threadId===destination || !state.visible.some(t=>t.threadId===source.threadId)) return;
    const tasks=byId("tasks");
    state.trail.push({id:source.threadId,project:source.projectId,scope:state.scope,view:state.view,
      filter:state.filter,query:byId("search").value,folded:new Set(state.folded),
      scroll:byId("threads").scrollTop,limit:state.rowLimit,details:tasks.open,detailScroll:tasks.scrollTop,
      nearChild:document.activeElement?.dataset?.childId || "",fromParent:document.activeElement===byId("parent-thread")});
    if (state.trail.length>8) state.trail.shift();
  }

  function returnToLocation() {
    const saved=lastLocation();
    if (!saved || state.closing || state.dispatch) return;
    state.trail.pop();
    closePanel();
    state.view=saved.view;
    state.filter=saved.filter;
    state.folded=saved.folded;
    state.rowLimit=saved.limit;
    byId("search").value=saved.query;
    applyFilters(false,state.threads.get(saved.id),true,true);
    const list=byId("threads");
    list.scrollTop=saved.scroll;
    const target=current();
    if (!target) {
      // The task may have finished and left a status filter during the detour.
      // Return to the filtered queue without silently targeting another reply.
      byId("no-selection-title").textContent="이전 대화의 상태가 바뀌었습니다";
      byId("no-selection-hint").textContent="목록에서 확인할 대화를 선택하세요.";
      usePane("list");
      byId("search").focus({preventScroll:true});
      return;
    }
    const tasks=byId("tasks");
    tasks.open=Boolean(saved.details && !state.editors.size && !tasks.hidden);
    usePane("reading");
    tasks.scrollTop=saved.detailScroll;
    const action=tasks.open && saved.nearChild && [...byId("task-list").querySelectorAll("button")]
      .find(n=>n.dataset.childId===saved.nearChild);
    const parent=byId("parent-thread");
    (action || (saved.fromParent && !parent.hidden && parent) || byId("detail-title")).focus({preventScroll:true});
  }

  function revealThread(id) {
    const target = state.threads.get(id);
    if (!target) return;
    if (state.scope && state.scope !== target.projectId) return;
    if (lastLocation()?.id===id) {returnToLocation();return;}
    rememberLocation(id);
    expandAncestors(target);
    if ((state.view==="chats" && isWorker(target)) || (state.view==="children" && !isWorker(target))) state.view="tasks";
    state.filter = "all";
    byId("search").value = "";
    const from=current();
    applyFilters(false, target);
    if(from?.parentThreadId===id && !state.editors.size) byId("tasks").open=true;
    const row = byId("threads").querySelector('[aria-current="true"]');
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    usePane("reading",true);
  }

  function relatedThread(thread, other) {
    return other && other.threadId !== thread.threadId && other.projectId === thread.projectId &&
      (!thread.environmentId || !other.environmentId || thread.environmentId === other.environmentId);
  }

  function linkedWorker(parent, child) {
    if (!parent || child?.childKind !== "worker" || child.parentThreadId !== parent.threadId ||
        parent.threadId === child.threadId) return false;
    if (relatedThread(parent, child)) return true;
    // A remote delegate is linked only by the scoped parent key from the visible inventory.
    return parent.projectId !== child.projectId && [parent, child].every(thread =>
      thread.environmentId && state.projects.get(thread.projectId)?.environmentId === thread.environmentId);
  }

  function paintTasks() {
    const thread = state.selected;
    const parent = state.parents.get(thread.threadId) || state.threads.get(thread.parentThreadId);
    const back = byId("parent-thread");
    back.hidden = !relatedThread(thread, parent) && (Boolean(state.scope) || !linkedWorker(parent, thread));
    back.textContent = back.hidden ? "상위 대화" : "↑ 상위 대화 · "+titleOf(parent);
    back.title = back.hidden ? "" : titleOf(parent) + " · " + threadIdentity(parent, true);
    const workers = new Map();
    const other = [];
    let outside = 0;
    for (const task of array(state.detail?.pendingTasks ?? thread.pendingTasks)) {
      const child = state.threads.get(task.childThreadId);
      if (task.kind === "subagent" && linkedWorker(thread, child)) continue;
      if (task.kind === "subagent" && relatedThread(thread, child) &&
          (!child.childKind || child.childKind === "worker") &&
          (!child.parentThreadId || child.parentThreadId === thread.threadId)) {
        workers.set(child.threadId, child);
      } else {
        other.push(element("li", "", text(task.description) || "작업 내용 미확인"));
      }
    }
    // Completed workers have already left pendingTasks. A fork alone is not a worker.
    for (const child of state.threads.values()) {
      if (!linkedWorker(thread, child)) continue;
      if (state.scope && child.projectId !== state.scope) outside++;
      else workers.set(child.threadId, child);
    }
    // Preserve real focus targets, including when the host refreshes a running
    // thread just as the reader clicks a worker result.
    const signature=JSON.stringify([thread.threadId,thread.link,outside,state.scope,
      [...workers.values()].map(c=>[c.threadId,titleOf(c),phase(c),c.model,threadIdentity(c,true),
        projectLabel(state.projects.get(c.projectId)),state.duplicateTitles.has(fold(titleOf(c)))]),
      other.map(row=>row.textContent)]);
    if(signature===state.taskListSignature) return;
    state.taskListSignature=signature;
    const previous = document.activeElement;
    const children = [...workers.values()].sort((a, b) => phase(a)[2] - phase(b)[2]).map(child => {
      const item = element("li", "worker");
      const badge = element("span", "state");
      paintPhase(badge, child);
      const jump = button(phase(child)[0] === "completed" && child.historyResult !== "no-report" ? "결과 보기" : "대화 보기",
        "link-button", () => revealThread(child.threadId));
      jump.dataset.childId = child.threadId;
      jump.title = titleOf(child) + " · " + threadIdentity(child, true);
      jump.setAttribute("aria-label", jump.textContent + " · " + jump.title);
      const name = [child.projectId !== thread.projectId && projectLabel(state.projects.get(child.projectId)),
        titleOf(child),state.duplicateTitles.has(fold(titleOf(child))) && shortId(localId(child))].filter(Boolean).join(" · ");
      jump.append(icon("next"));
      const caption=element("span","worker-title",name);
      caption.title=[titleOf(child),child.model].filter(Boolean).join(" · ");
      item.append(badge,caption,element("span","worker-model",modelName(child.model)),jump);
      return item;
    });
    const progress={completed:0,running:0,decision:0,issue:0,idle:0};
    for (const item of workers.values()) progress[phase(item)[0]]++;
    const completed=progress.completed;
    const summary = [workers.size && "하위 작업 " + count(workers.size) + "건",
      completed && "완료 " + count(completed) + "건", other.length && "진행 중인 작업 " + count(other.length) + "건",
      outside && "다른 프로젝트의 하위 작업 " + count(outside) + "건"];
    children.push(...other);
    if (outside) {
      const note = element("li", "", "현재 프로젝트 밖의 하위 작업은 상위 원본 대화에서 확인하세요. ");
      if (thread.link) {
        const open = button("원본 대화 열기", "link-button", () => requestLeave(true));
        open.dataset.childId = thread.threadId;
        note.append(open);
      }
      children.push(note);
    }
    byId("tasks").hidden = !children.length;
    const finishedFraction=workers.size ? Math.round(completed/workers.size*100) : 0;
    byId("tasks").dataset.complete=String(finishedFraction===100);
    const totals=summary.filter(Boolean).join(" · ");
    const summaryNode=byId("tasks-summary");
    const completedText=workers.size ? count(completed)+"/"+count(workers.size)+" 완료" : "";
    const main=workers.size ? "하위 작업" : "진행 중인 작업";
    const attention=progress.decision;
    const problems=progress.issue;
    const extra=[attention && "결정 대기 "+count(attention),problems && "오류·중단 "+count(problems),
      other.length && (workers.size ? "별도 진행 " : "")+count(other.length)+"건",
      outside && "범위 밖 "+count(outside)+"건"].filter(Boolean).join(" · ");
    const meter=element("span","worker-meter");
    meter.setAttribute("aria-hidden","true");
    const stages={completed:"완료",running:"실행 중",decision:"결정 대기",issue:"오류·중단",idle:"대기"};
    const stageText=[];
    for (const [key,label] of Object.entries(stages)) {
      if (!progress[key]) continue;
      const part=element("span","meter-part");
      part.dataset.tone=key;
      part.style.setProperty("--units",String(progress[key]));
      meter.append(part);
      stageText.push(label+" "+count(progress[key])+"건");
    }
    meter.title=stageText.join(" · ");
    summaryNode.dataset.priority=attention?"decision":problems?"issue":"normal";
    summaryNode.setAttribute("aria-label",[summary[0],...stageText,...summary.slice(2)].filter(Boolean).join(" · "));
    meter.hidden=!workers.size;
    summaryNode.replaceChildren(element("span","sr-only",totals),icon("next"),icon("branch"),
      element("span","task-caption",main),meter,element("span","task-total",completedText),element("span","task-extra",extra));
    const root = byId("task-list");
    const focusedChild = root.contains(previous) && previous.dataset.childId;
    root.replaceChildren(...children);
    if (focusedChild) {
      const target = [...root.querySelectorAll("button")].find(node => node.dataset.childId === focusedChild);
      (target || byId(children.length ? "tasks-summary" : "messages")).focus({ preventScroll: true });
    }
  }

  function replyProblem(thread) {
    if (!thread) return "선택한 대화를 다시 확인해 주세요.";
    if (phase(thread)[0] === "decision") return "승인이나 입력을 기다리고 있습니다. 원본 대화에서 확인하세요.";
    if (thread.readOnly) return "읽기 전용 대화입니다. 원본에서 확인하세요.";
    if (["offline", "connecting", "reconnecting"].includes(thread.status)) return "대화 연결 후 보낼 수 있습니다.";
    if (!state.projects.has(thread.projectId)) return "연결된 프로젝트를 확인할 수 없습니다.";
    if (state.snapshotError) return "목록을 새로고침한 뒤 보낼 수 있습니다.";
    return "";
  }

  function paintDetailHeader() {
    const thread = state.selected;
    paintReturn();
    byId("detail").hidden = !thread;
    byId("no-selection").hidden = !!thread;
    if (!thread) {
      syncActions();
      byId("no-selection-title").textContent = "선택한 대화가 없습니다";
      byId("no-selection-hint").textContent = state.projects.size
        ? "목록에서 대화를 선택하거나 새 작업을 시작하세요." : "연결된 프로젝트를 확인해 주세요.";
      return;
    }
    paintPhase(byId("detail-state"), thread);
    const flags = [childLabel(thread), thread.readOnly && "읽기 전용", thread.snoozed && "나중에", thread.groupName];
    byId("detail-flags").textContent = flags.filter(Boolean).join(" · ");
    byId("detail-flags").title = byId("detail-flags").textContent;
    byId("detail-title").textContent = titleOf(thread);
    byId("detail-title").title = titleOf(thread);
    byId("detail-project").textContent = projectName(thread.projectId);
    byId("detail-project").disabled = !state.projects.has(thread.projectId);
    byId("detail-project").title = projectName(thread.projectId) + " 대화만 보기";
    byId("detail-identity").textContent = threadIdentity(thread, true);
    byId("detail-identity").title = byId("detail-identity").textContent;
    byId("detail-model").textContent = modelName(thread.model);
    byId("detail-model").title = [thread.providerInstanceId, thread.model].filter(Boolean).join(" · ");
    byId("detail-engine").textContent=byId("detail-model").title;
    byId("detail").dataset.tone=phase(thread)[0];
    paintTasks();
    paintDetailNotice();
    syncActions();
  }

  function paintDetailNotice() {
    const thread = state.selected;
    const error = state.detailError;
    const familyWarning = text(state.detail?.familyWarning).trim();
    const busy = state.pendingDetails.has(thread?.threadId);
    const absent = thread && !current();
    const outside = thread && !state.visible.some(item => item.threadId === thread.threadId);
    const note = absent ? "목록에서 사라진 대화입니다. 마지막으로 조회한 내용을 표시합니다." :
      error ? error + (state.detail ? " 이전 내용을 표시합니다." : "") :
      !state.detail && busy ? "대화 내용을 불러오는 중입니다." :
      familyWarning || (outside ? "선택한 대화가 현재 필터 범위에서 벗어났습니다." : "");
    byId("detail-notice").hidden = !note;
    byId("detail-notice").className = "detail-notice" + (error ? " error" : absent || outside || familyWarning ? " warning" : "");
    byId("detail-notice-text").textContent = note;
    byId("retry-detail").hidden = (!error && !familyWarning) || busy || absent;
    byId("messages").setAttribute("aria-busy", String(busy));
  }

  function goToMessage(node) {
    const root = byId("messages");
    if (node) root.scrollTop += node.getBoundingClientRect().top - root.getBoundingClientRect().top;
  }

  function showHistory(detail) {
    window.t3Desk.history({...detail, running: Boolean(current() && phase(current())[0] === "running"), jump: state.jump,
      openOriginal: () => {
        if (current()?.threadId === detail.threadId) requestLeave(true);
      },
      sync: () => {
        if (current()?.threadId === detail.threadId && !state.pendingDetails.has(detail.threadId)) readDetail();
      },
      showEarlier: () => {
        if (current()?.threadId !== detail.threadId || state.pendingDetails.has(detail.threadId)) return;
        state.historyLimit += 12;
        readDetail();
      }
    });
  }

  function paintMessages(detail) {
    if (window.t3Desk?.history) {
      const box = byId("messages");
      if (!box.querySelector("slot")) {
        const slot = element("slot");
        slot.name = "history";
        box.removeAttribute("tabindex");
        box.removeAttribute("role");
        box.removeAttribute("aria-label");
        box.replaceChildren(slot);
      }
      byId("latest").hidden = !detail.messages.some(m => m.role === "assistant");
      showHistory(detail);
      return;
    }
    const rows = detail.messages.filter(message =>
      (message.role === "user" || message.role === "assistant") && text(message.text).trim());
    const root = byId("messages");
    const first = !state.detail;
    const scroll = root.scrollTop;
    const assistant = rows.map(message => message.role).lastIndexOf("assistant");
    byId("latest").hidden = assistant === -1;
    const articles = rows.map((message, index) => {
      const article = element("article", "message " + message.role);
      const header = element("header", "message-head");
      const user = message.role === "user";
      const label = user ? "내 지시" : (message.scheduled ? "예약 작업 · " : "") + (index === assistant ? "최근 답변" : "답변");
      header.append(icon(user ? "user" : "new"), element("strong", "", label), stamp(message.at));
      article.append(header, element("div", "message-body", message.text));
      if (index === assistant) article.dataset.latest = "true";
      return article;
    });
    if (text(detail.progress?.text).trim()) {
      const notice = element("article", "message progress-report");
      const header = element("header", "message-head");
      header.append(icon("running"), element("strong", "", "진행 보고"), stamp(detail.progress.at));
      notice.append(header, element("div", "message-body", detail.progress.text));
      articles.push(notice);
    }
    if (!articles.length) {
      const empty = element("div", "empty small");
      empty.append(element("p", "", current() && phase(current())[0] === "running"
        ? "작업 중입니다. 이전 지시와 상세 진행 상황은 원본 대화에서 볼 수 있습니다."
        : "최근 내역에 표시할 지시나 답변이 없습니다. 원본 대화에서 확인하세요."));
      articles.push(empty);
    }
    root.replaceChildren(...articles);
    if (first) {
      const completedWorker = current()?.childKind === "worker" && phase(current())[0] === "completed";
      goToMessage(completedWorker && assistant >= 0 ? articles[assistant] : root.lastElementChild);
    }
    else {
      root.scrollTop = scroll;
      if (assistant >= 0) byId("latest-label").textContent = "최근 답변 보기";
    }
  }

  async function readDetail() {
    const id = current()?.threadId;
    if (!id || !hasBridge() || document.hidden || state.closing) return;
    const version = ++state.detailVersion;
    const source = current();
    let request = state.pendingDetails.get(id);
    if (!request) {
      request = Promise.resolve().then(() => window.t3Desk.call("detail", { threadId: id, ...(state.historyLimit > 12 ? {limit: state.historyLimit} : {}) }));
      state.pendingDetails.set(id, request);
    }
    state.detailError = "";
    paintDetailNotice();
    try {
      const detail = await request;
      if (state.closing || version !== state.detailVersion || state.selected?.threadId !== id || !current()) return;
      if (detail?.threadId !== id || !Array.isArray(detail.messages) ||
          !detail.messages.every(item => item && typeof item === "object") ||
          !array(detail.pendingTasks).every(task => task && typeof task === "object")) {
        throw Error("선택한 대화의 내용을 확인할 수 없습니다.");
      }
      if (!state.detail || detail.native !== state.detail.native ||
          detail.hasEarlier !== state.detail.hasEarlier || detail.status !== state.detail.status ||
          detail.projectId!==state.detail.projectId || detail.cwd!==state.detail.cwd ||
          JSON.stringify(detail.threadRef)!==JSON.stringify(state.detail.threadRef) ||
          JSON.stringify(detail.streaming) !== JSON.stringify(state.detail.streaming) ||
          JSON.stringify(detail.progress) !== JSON.stringify(state.detail.progress) ||
          JSON.stringify(detail.messages) !== JSON.stringify(state.detail.messages)) {
        paintMessages(detail);
      }
      state.detail = detail;
      paintTasks();
      if (detail.familyChanged) refresh(true);
    } catch (error) {
      if (version === state.detailVersion) state.detailError = userError(error, "대화 내용을 조회하지 못했습니다.");
    } finally {
      if (state.pendingDetails.get(id) === request) state.pendingDetails.delete(id);
      if (version === state.detailVersion) {
        paintDetailNotice();
        const latest = current();
        if (latest && !state.detailError && (source.updatedAt !== latest.updatedAt ||
            source.itemCount !== latest.itemCount || source.status !== latest.status)) readDetail();
      }
    }
  }

  function draftKey(mode, projectId, threadId) {
    return JSON.stringify([mode, projectId, threadId || ""]);
  }

  function eligibleProjects(mode) {
    return [...state.projects.values()].filter(project => {
      if (state.scope && project.id !== state.scope) return false;
      return mode === "manager" ? selectedModel(state.data.managerModelId, project.id) :
        availableModels(project.id).length;
    });
  }

  function initialProject(mode) {
    const choices = eligibleProjects(mode);
    if (choices.length === 1 && (state.scope || state.projects.size === 1)) return choices[0].id;
    return "";
  }

  function saved(mode, projectId, threadId) {
    const draft = state.drafts.get(draftKey(mode, projectId, threadId));
    return Boolean(draft && (draft.message.trim() || draft.title.trim()));
  }

  function syncActions() {
    const thread = current();
    const blocked = !state.data || Boolean(state.snapshotError) || !hasBridge();
    byId("close").disabled = !hasBridge() || state.closing || Boolean(state.dispatch);
    byId("open").disabled = !thread?.link || state.opening || Boolean(state.dispatch) || !hasBridge();
    byId("reply").disabled = Boolean(replyProblem(thread)) || blocked;
    const reasonToRead=replyProblem(thread);
    show(byId("reply-hint"),reasonToRead);
    byId("reply").hidden=!!reasonToRead;
    const decision=thread && phase(thread)[0]==="decision";
    byId("open-label").textContent=decision ? "확인하기" : "원본 열기";
    byId("open").setAttribute("aria-label",decision ? "원본 대화 열기 · 결정 대기 확인" : "원본 대화 열기");
    byId("reply-label").textContent = thread && saved("reply", thread.projectId, thread.threadId)
      ? "이어서 작성" : "후속 지시 작성";
    const manager = eligibleProjects("manager");
    const direct = eligibleProjects("new");
    byId("manager").disabled = blocked || !manager.length;
    byId("new").disabled = blocked || !direct.length;
    for (const mode of ["manager", "new"]) {
      const hasDraft = (mode === "manager" ? manager : direct).some(project => saved(mode, project.id));
      byId(mode + "-label").textContent = modes[mode] + (hasDraft ? " · 초안" : "");
    }
    const reason = blocked ? "연결 후 새 작업을 시작할 수 있습니다." :
      !state.projects.size ? "연결된 프로젝트가 없습니다." :
      !direct.length ? "프로젝트에서 사용할 수 있는 모델이 없습니다." :
      !manager.length ? "GPT-6.3 Astra Persistent를 사용할 수 없어 총괄 실행이 제한됩니다. 개별 실행을 선택하세요." : "";
    show(byId("launch-hint"), reason);
    for (const editor of state.editors.values()) syncEditor(editor);
  }

  function closeEditor(slot, restoreFocus = true) {
    const editor = state.editors.get(slot);
    if (!editor) return;
    state.editors.delete(slot);
    if (window.t3Desk?.composer) {
      window.t3Desk.composer(null);
      state.expanded = false;
      byId("detail").removeAttribute("data-writing");
      if (editor.reopenTasks && editor.reopenTasks===current()?.threadId) byId("tasks").open=true;
      document.documentElement.removeAttribute("data-compose-expanded");
    }
    editor.mount.hidden = true;
    editor.mount.replaceChildren();
    editor.launch.hidden = false;
    for (const id of ["manager","new"]) byId(id).setAttribute("aria-pressed","false");
    paintQuotas();
    if (!current() && !state.editors.size) usePane("list");
    if (restoreFocus) {
      syncActions();
      const trigger = byId(editor.mode);
      (trigger.disabled ? byId("refresh") : trigger).focus({ preventScroll: true });
    }
  }

  function field(editor, label, type, name) {
    const wrap = element("label");
    const caption = element("span", "", label);
    const control = element(type);
    control.name = name;
    control.autocomplete = "off";
    wrap.append(caption, control);
    editor.form.append(wrap);
    return control;
  }

  function bindDraft(editor, projectId) {
    editor.projectId = projectId;
    editor.key = draftKey(editor.mode, projectId, editor.threadId);
    editor.draft = state.drafts.get(editor.key) || {
      modelId: "", workerLimit: "2", title: "", message: "", revision: 0
    };
    const draft = editor.draft;
    if (editor.title) editor.title.value = draft.title;
    if (editor.limit) editor.limit.value = draft.workerLimit;
    editor.message.value = draft.message;
    syncEditor(editor);
    paintQuotas();
  }

  function recordDraft(editor) {
    const draft = editor.draft;
    draft.message = editor.message.value;
    if (editor.title) draft.title = editor.title.value;
    if (editor.model) draft.modelId = editor.model.value;
    if (editor.limit) draft.workerLimit = editor.limit.value;
    draft.revision++;
    state.drafts.set(editor.key, draft);
    updateSend(editor);
  }

  function editorProblem(editor) {
    if (state.holds.has(editor.key)) return "이전 요청의 전송 결과를 먼저 확인하세요.";
    if (!hasBridge() || state.snapshotError) return "새로고침 후 연결을 확인하세요.";
    const { mode, projectId, draft } = editor;
    if (!projectId) return "대상 프로젝트를 선택하세요.";
    if (!state.projects.has(projectId)) return "대상 프로젝트가 변경되었습니다. 다시 선택하세요.";
    if (mode === "reply") {
      const thread = current();
      if (thread?.threadId !== editor.threadId || projectId !== thread.projectId) return "원래 대화를 다시 선택하세요.";
      const problem = replyProblem(thread);
      if (problem) return problem;
    } else if (mode === "manager") {
      if (!selectedModel(state.data.managerModelId, projectId)) return "총괄 모델을 사용할 수 없습니다. 개별 실행을 선택하세요.";
      if (!["1", "2", "3"].includes(draft.workerLimit)) return "동시 작업 수를 선택하세요.";
    } else if (!selectedModel(draft.modelId, projectId)) {
      return draft.modelId ? "선택한 모델을 사용할 수 없습니다. 모델을 다시 선택하세요." : "실행할 모델을 선택하세요.";
    }
    if (!draft.message.trim()) return "지시 내용을 입력하세요.";
    if (draft.message.trim().length > 32000) return "지시를 32,000자 이내로 줄여 주세요.";
    return "";
  }

  // The form remains the single owner of target, scope and draft. Only the
  // native editing surface is projected into its named slot.
  function projectComposer(editor) {
    if (!window.t3Desk?.composer || state.editors.get(editor.slot) !== editor) return;
    const {key, slot, mode} = editor;
    const active = () => !state.closing && state.editors.get(slot) === editor && editor.key === key;
    const modelLabel = mode === "reply" ? state.selected?.model :
      mode === "manager" ? editor.manager.textContent : selectedModel(editor.draft.modelId, editor.projectId)?.label;
    window.t3Desk.composer({
      draftKey:key, mode, value:editor.draft.message, disabled:editor.message.disabled,
      busy:Boolean(state.dispatch), canSend:!editor.send.disabled, placeholder:editor.message.placeholder,
      hint:editor.hint.textContent, error:editor.hint.dataset.error==="true", hold:!editor.reconcile.hidden,
      expanded:state.expanded, modelLabel:modelLabel || "", focusTicket:editor.focusTicket || 0,
      onChange:value=>{
        if (!active() || typeof value!=="string" || value===editor.message.value || editor.message.disabled) return;
        editor.message.value=value;recordDraft(editor);
      },
      onSend:()=>{if (active() && !editor.send.disabled) return dispatch(editor);},
      onDismiss:()=>{if (active() && !state.dispatch) closeEditor(slot);},
      onReconcile:()=>{if (active() && !editor.reconcile.disabled) return reconcile(editor);},
      onExpandedChange:next=>{
        if (!active()) return;
        state.expanded=Boolean(next);
        document.documentElement.toggleAttribute("data-compose-expanded",state.expanded);
        focusInput(editor);
      }
    });
  }

  function focusInput(editor) {
    if (!window.t3Desk?.composer) return editor.message.focus();
    editor.focusTicket=++state.focusTicket;
    projectComposer(editor);
  }

  function updateSend(editor) {
    const problem = editorProblem(editor);
    const busy = Boolean(state.dispatch);
    const mine = state.dispatch?.key === editor.key;
    const hold = state.holds.get(editor.key);
    editor.reconcile.hidden = !hold;
    editor.reconcile.disabled = !hold || busy || !hasBridge();
    editor.reconcile.title = hold ? "대화를 확인한 뒤 재전송 보류를 해제합니다. 요청 " + hold.requestId : "";
    editor.send.disabled = busy || !!problem;
    editor.hint.textContent = mine ? "T3에서 요청을 확인하고 있습니다." :
      busy ? "다른 요청을 확인하고 있습니다." : problem || "T3에서 확인 후 전송합니다.";
    editor.hint.dataset.error = String(!busy && !!problem && !!editor.draft.message.trim());
    editor.form.setAttribute("aria-busy", String(mine));
    editor.send.title = problem || "T3에서 확인 후 전송 (⌘Enter)";
    projectComposer(editor);
  }

  function syncEditor(editor) {
    const { mode, projectId, draft } = editor;
    if (mode === "reply") {
      const thread = state.selected;
      const name = [state.duplicateTitles.has(fold(titleOf(thread))) && threadIdentity(thread),
        projectName(projectId), titleOf(thread)]
        .filter(Boolean).join(" · ");
      editor.target.textContent = name;
      editor.target.title = threadIdentity(thread, true) + "\n" + titleOf(thread);
    } else {
      const projects = eligibleProjects(mode).map(project => [project.id, projectLabel(project)]);
      if (!projects.some(([id]) => id === projectId) && projectId) {
        projects.unshift([projectId, projectName(projectId) + " (사용 불가)"]);
      }
      if (!projectId) projects.unshift(["", "프로젝트 선택"]);
      setOptions(editor.project, projects, projectId);
      editor.project.disabled = projects.length === 1 && !!projectId;
      const project = state.projects.get(projectId);
      show(editor.destination, project ? environmentName(project, true) : "");
      editor.title.disabled = !projectId;
      editor.message.disabled = !projectId;
      if (editor.manager) {
        editor.manager.textContent = selectedModel(state.data.managerModelId, projectId)?.label ||
          (projectId ? "총괄 모델 사용 불가" : "프로젝트 선택 후 확인");
      }
      if (editor.model) {
        const models = projectId ? availableModels(projectId) : [];
        const labels = new Set();
        const duplicates = new Set();
        for (const model of models) {
          const label = model.label || model.model;
          if (labels.has(label)) duplicates.add(label);
          labels.add(label);
        }
        const choices = models.map(model => {
          const label = model.label || model.model;
          if (!duplicates.has(label)) return [model.id, label];
          const qualifiers = [model.provider, label !== model.model && model.model].filter(Boolean);
          return [model.id, [label, ...qualifiers].join(" · ")];
        });
        setOptions(editor.model, [["", "모델 선택"], ...choices],
          models.some(model => model.id === draft.modelId) ? draft.modelId : "");
        editor.model.disabled = !models.length;
      }
    }
    paintModelQuota(editor);
    updateSend(editor);
  }

  function startEditor(mode) {
    if (byId(mode).disabled) return;
    closePanel();
    const reply = mode === "reply";
    const slot = reply ? "reply" : "new";
    closeEditor(reply ? "new" : "reply", false);
    const previous = state.editors.get(slot);
    if (previous?.mode === mode) {
      usePane("reading");
      if (previous.message.disabled) previous.project?.focus(); else focusInput(previous);
      return;
    }
    closeEditor(slot, false);
    usePane("reading");
    const form = element("form", "editor");
    form.setAttribute("aria-label", modes[mode] + " 작성");
    form.noValidate = true;
    // Pressing Enter while composing Korean or editing the title is never a send.
    form.addEventListener("submit", event => event.preventDefault());
    const editor = {
      mode, slot, form, threadId: reply ? current().threadId : null,
      mount: byId(slot + "-editor"), launch: byId(reply ? "reply-launch" : "launchers")
    };
    const heading = element("div", "editor-heading");
    const name = element("strong");
    name.append(icon(mode), modes[mode]);
    const dismiss = button("", "icon-button", () => closeEditor(slot), "close");
    dismiss.title = "초안을 유지하고 접기 (Esc)";
    dismiss.setAttribute("aria-label", "초안을 유지하고 " + modes[mode] + " 접기");
    heading.append(name, dismiss);
    form.append(heading);

    if (reply) {
      editor.target = element("div", "reply-target");
      form.append(editor.target);
    } else {
      editor.project = field(editor, "대상 프로젝트", "select", "projectId");
      editor.project.addEventListener("change", () => {
        bindDraft(editor, editor.project.value);
        if (editor.projectId && mode === "manager") focusInput(editor);
      });
      editor.destination = element("p", "editor-destination meta");
      form.append(editor.destination);
      if (mode === "manager") {
        const model = element("div", "fixed-model", "총괄 모델");
        editor.manager = element("span");
        model.append(editor.manager);
        form.append(model);
        editor.limit = field(editor, "동시 하위 작업 수", "select", "workerLimit");
        setOptions(editor.limit, ["1", "2", "3"].map(n => [n, "동시 작업 " + n + "개"]), "2");
      } else {
        editor.model = field(editor, "실행 모델", "select", "modelId");
      }
      editor.title = field(editor, "작업 제목 (선택)", "input", "title");
      editor.title.placeholder = "제목 (선택) · 비워 두면 첫 줄을 사용합니다";
      editor.title.maxLength = 92;
      editor.title.parentElement.className = "optional-title";
    }
    editor.message = field(editor, reply ? "후속 지시 내용" : "지시 내용", "textarea", "message");
    if (reply) editor.message.previousElementSibling.className = "sr-only";
    editor.message.rows = reply ? 3 : 4;
    editor.message.placeholder = reply ? "답변, 수정 요청 또는 승인 범위를 적어 주세요." :
      mode === "manager" ? "맡길 업무와 원하는 결과를 적어 주세요." : "선택한 모델에 전달할 지시를 적어 주세요.";
    editor.quota = element("p", "model-quota");
    editor.quota.id = slot + "-model-quota";
    editor.quota.setAttribute("role", "status");
    form.append(editor.quota);
    const actions = element("div", "form-actions");
    editor.hint = element("span", "form-hint");
    editor.hint.id = slot + "-hint";
    if (reply) editor.hint.id = "reply-form-hint";
    editor.message.setAttribute("aria-describedby", editor.hint.id);
    editor.send = button(reply ? "보내기" : modes[mode], "primary", () => dispatch(editor), "send");
    editor.send.setAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
    editor.send.setAttribute("aria-describedby", editor.hint.id + " " + editor.quota.id);
    const shortcut = element("kbd", "", "⌘↵");
    shortcut.setAttribute("aria-hidden", "true");
    editor.send.append(shortcut);
    editor.reconcile = button("결과 확인 완료 · 보류 해제", "quiet reconcile", () => reconcile(editor));
    editor.reconcile.hidden = true;
    actions.append(editor.hint, editor.reconcile, editor.send);
    form.append(actions);
    if (window.t3Desk?.composer) {
      // The unassigned slot retains a plain text fallback during initial load.
      const content = element("slot");
      content.name = "composer";
      content.append(editor.message.parentElement, actions);
      form.append(content);
      form.dataset.native = mode;
      byId("detail").dataset.writing = mode;
      const tasks=byId("tasks");
      if (tasks.open && !tasks.hidden) {
        editor.reopenTasks=current()?.threadId;
        tasks.open=false;
      }
    }
    for (const control of [editor.message, editor.title, editor.model, editor.limit].filter(Boolean)) {
      control.addEventListener(control.tagName === "SELECT" ? "change" : "input", () => {
        if (control.tagName === "SELECT") control.title = control.selectedOptions[0]?.textContent || "";
        recordDraft(editor);
        if (control === editor.model) paintModelQuota(editor);
      });
    }
    editor.launch.hidden = reply || !window.t3Desk?.composer;
    if (window.t3Desk?.composer) {
      for (const id of ["manager","new"]) byId(id).setAttribute("aria-pressed", String(mode === id));
    }
    editor.mount.hidden = false;
    editor.mount.replaceChildren(form);
    state.editors.set(slot, editor);
    bindDraft(editor, reply ? current().projectId : initialProject(mode));
    const first = !editor.projectId ? editor.project : editor.model && !editor.model.value ? editor.model : editor.message;
    if (first === editor.message) focusInput(editor); else first.focus();
    if (window.t3Desk?.composer) editor.mount.scrollIntoView({block:"nearest"});
  }

  function requestId() {
    if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0"));
    return [0, 4, 6, 8, 10].map((start, i) => hex.slice(start, [4, 6, 8, 10, 16][i]).join("")).join("-");
  }

  function commandFor(editor) {
    const { mode, projectId, threadId, draft } = editor;
    const order = { requestId: requestId(), mode, projectId, message: draft.message.trim() };
    if (mode === "reply") order.threadId = threadId;
    else {
      if (draft.title.trim()) order.title = draft.title.trim();
      if (mode === "new") order.modelId = draft.modelId;
      if (mode === "manager") order.workerLimit = Number(draft.workerLimit);
    }
    return order;
  }

  async function reconcile(editor) {
    const { key, slot } = editor;
    const hold = state.holds.get(key);
    if (!hold || state.dispatch || state.composing || state.editors.get(slot) !== editor) return;
    state.dispatch = { key, requestId: hold.requestId };
    syncActions();
    try {
      const result = await window.t3Desk.call("reconcile", { threadId: hold.threadId, requestId: hold.requestId });
      if (result?.cleared !== true || state.holds.get(key) !== hold) {
        outcome("전송 보류를 유지했습니다. 원본 대화에서 결과를 확인하세요.", "warning", hold.threadId);
        return;
      }
      state.holds.delete(key);
      outcome("전송 보류를 해제했습니다. 필요하면 초안을 확인한 뒤 직접 보내세요.", "success", hold.threadId);
      if (state.editors.get(slot) === editor && editor.key === key) focusInput(editor);
    } catch (error) {
      outcome(userError(error, "전송 보류를 해제하지 못했습니다."), "error", hold.threadId);
    } finally {
      state.dispatch = null;
      syncActions();
    }
  }

  async function dispatch(editor) {
    if (state.dispatch || state.composing || state.editors.get(editor.slot) !== editor) return;
    updateSend(editor);
    if (editor.send.disabled) return;
    const { key, draft } = editor;
    const revision = draft.revision;
    let order;
    try {
      order = commandFor(editor);
    } catch {
      outcome("요청 번호를 만들 수 없어 전송을 중단했습니다.", "error");
      return;
    }
    state.dispatch = { key, requestId: order.requestId };
    syncActions();
    outcome(modes[editor.mode] + " 요청을 T3에서 확인하고 있습니다.");
    try {
      // The host checks the live project, provider and model before and after its dialog.
      const result = await window.t3Desk.call("dispatch", order);
      if (result?.state==="cancelled") {
        outcome("");
        return;
      }
      const labels = { started: "작업 시작", sent: "전송됨", queued: "실행 대기열에 추가됨",
        recorded: "접수됨 · 실행 정보 확인 중" };
      const accepted = result && Object.hasOwn(labels, result.state) && text(result.threadId);
      const detail = text(result?.message).trim();
      if (!accepted) {
        // A host-level deduplication can return a previous request after this frame reopened.
        const hold = { threadId: text(result?.threadId) || order.threadId || "",
          requestId: text(result?.requestId) || order.requestId };
        state.holds.set(key, hold);
        outcome("전송 결과 미확인 · " + (detail || "다시 보내기 전에 원본 대화를 확인하세요."), "warning", hold.threadId);
      } else {
        const unchanged = state.drafts.get(key) === draft && draft.revision === revision;
        if (unchanged) {
          state.drafts.delete(key);
          const open = state.editors.get(editor.slot);
          if (open?.key === key) closeEditor(editor.slot, open.form.contains(document.activeElement));
        }
        outcome([labels[result.state], detail, !unchanged && "수정 중인 초안은 유지했습니다."].filter(Boolean).join(" · "),
          "success", result.threadId);
      }
    } catch (error) {
      outcome(userError(error, "전송 결과를 확인하지 못했습니다. 원본 대화를 확인하세요."), "error");
    } finally {
      state.dispatch = null;
      syncActions();
      // Read back only. A cancelled, delayed or ambiguous write is never retried.
      refresh(true);
    }
  }

  function validateSnapshot(data) {
    const keys = ["projects", "models", "threads", "quotas", "warnings"];
    const validId = value => typeof value === "string" && value.length > 0;
    if (!data || !keys.every(key => Array.isArray(data[key])) ||
        !data.projects.every(project => validId(project?.id)) ||
        !data.threads.every(thread => validId(thread?.threadId) && validId(thread?.projectId) &&
          array(thread.pendingTasks).every(task => task && typeof task === "object")) ||
        !data.models.every(model => validId(model?.id) && (text(model.label) || text(model.model))) ||
        !data.quotas.every(source => source && Array.isArray(source.windows) &&
          source.windows.every(item => item && typeof item === "object"))) {
      throw Error("목록 데이터를 확인할 수 없습니다. 다시 조회해 주세요.");
    }
    return data;
  }

  const listFields=["threadId","environmentId","localId","projectId","title","status","model","providerInstanceId",
    "updatedAt","createdAt","settledAt","historyResult","pinned","snoozed","waitingForInput","parentThreadId","childKind","readOnly","groupName"];
  function sameList(data) {
    const old=state.data;
    if (!old || data.threads.length!==old.threads.length || state.renderDay!==new Date().toDateString() ||
        JSON.stringify(old.projects)!==JSON.stringify(data.projects)) return false;
    for(let i=0;i<data.threads.length;i++) {
      const a=data.threads[i],b=old.threads[i];
      for(const field of listFields) if(a[field]!==b[field]) return false;
      if ((a.pendingTasks?.length || b.pendingTasks?.length) &&
          JSON.stringify(a.pendingTasks)!==JSON.stringify(b.pendingTasks)) return false;
    }
    return true;
  }

  function acceptSnapshot(data, manual) {
    const prior = current();
    const unchanged=sameList(data);
    const previousProject = state.projects.get(state.scope);
    if (!state.data && data.projects.length === 1) state.scope = data.projects[0].id;
    state.data = data;
    state.snapshotError = "";
    state.projects = new Map(data.projects.map(project => [project.id, project]));
    state.threads = new Map(data.threads.map(thread => [thread.threadId, thread]));
    for (const id of state.folded) if (!state.threads.has(id)) state.folded.delete(id);
    if (!unchanged) indexIdentities(data);
    const choices = [...state.projects].map(([id, project]) => [id, projectLabel(project)]);
    if (state.scope && !state.projects.has(state.scope)) {
      choices.unshift([state.scope, (previousProject ? projectLabel(previousProject) : "이전 프로젝트") + " (연결 끊김)"]);
    }
    choices.unshift(["", choices.length ? "전체 프로젝트" : "연결된 프로젝트 없음"]);
    setOptions(byId("project"), choices, state.scope);
    byId("project").disabled = !state.projects.size;
    if (!unchanged) applyFilters(true);
    else {
      // Models, warnings and detail may have changed without changing any row.
      state.selected=current() || state.selected;
      paintLoaders();
      paintCountsHint();
      paintDetailHeader();
    }
    paintHealth();
    paintQuotas();
    const next = current();
    const context=data.selectedContext;
    if (next && prior?.threadId===next.threadId && state.detail &&
        (next.projectId!==prior.projectId || (context?.key===next.threadId &&
        (context.projectId!==state.detail.projectId || context.cwd!==state.detail.cwd)))) {
      // Do not leave active file links bound to a former project while reloading.
      state.detail=null;
      state.detailVersion++;
      state.pendingDetails.delete(next.threadId);
      window.t3Desk?.history?.(null);
      byId("messages").replaceChildren();
    }
    if (next && !state.pendingDetails.has(next.threadId) &&
        (manual || state.detailError || !state.detail || next.status === "running" || next.updatedAt !== prior?.updatedAt ||
         next.itemCount !== prior?.itemCount || next.status !== prior?.status ||
         JSON.stringify(next.pendingTasks) !== JSON.stringify(prior?.pendingTasks))) {
      readDetail();
    }
  }

  function schedule() {
    clearTimeout(state.timer);
    if (!document.hidden && !state.closing) {
      const readingLive = current() && phase(current())[0] === "running";
      state.timer = setTimeout(() => refresh(), readingLive ? 5_000 : 25_000);
    }
  }

  function refresh(manual = false) {
    if (document.hidden || state.closing) return;
    if (state.reading) {
      if (manual) state.refreshQueued = true;
      return state.reading;
    }
    clearTimeout(state.timer);
    byId("refresh").setAttribute("aria-busy", "true");
    state.reading = Promise.resolve().then(async () => {
      if (!hasBridge()) throw Error("T3 Code 대시보드 연결을 찾지 못했습니다.");
      const result = validateSnapshot(await window.t3Desk.call("snapshot", {projectId:state.scope,threadId:current()?.threadId}));
      if (!state.closing) acceptSnapshot(result, manual);
    }).catch(error => {
      state.snapshotError = userError(error, "대시보드를 새로고침하지 못했습니다.");
      paintHealth();
      if (state.data) paintQuotas();
    }).finally(() => {
      state.reading = null;
      byId("refresh").setAttribute("aria-busy", "false");
      if (state.refreshQueued) {
        state.refreshQueued = false;
        refresh(true);
      } else schedule();
    });
    return state.reading;
  }

  function selectProject(id) {
    if (id && !state.projects.has(id)) return;
    usePane("list");
    if (state.scope !== id) {
      closeEditor("new",false);
      state.familyResult=null;
      state.folded.clear();
      state.trail=[];
    }
    state.scope = id;
    byId("project").value = id;
    byId("project").title = id ? projectLabel(state.projects.get(id)) : "전체 프로젝트";
    applyFilters();
    syncActions();
    paintQuotas();
    if (state.view!=="chats" && state.familyScope!==id) loadFamilies();
    else if (state.data?.olderCount) refresh();
  }

  function requestLeave(openThread = false) {
    const dialog = byId("leave-dialog");
    if (state.dispatch || state.opening || state.closing || !hasBridge() || dialog.open) return;
    const id = openThread ? current()?.threadId : null;
    if (openThread && !id) return;
    const drafts = [...state.drafts.values()].filter(draft => draft.message.trim() || draft.title.trim());
    if (!drafts.length) {
      if (id) openOriginal(id);
      else closeDashboard();
      return;
    }
    state.leaving = { id, previous: document.activeElement };
    byId("leave-copy").textContent = (id ? "원본 대화를 열면" : "대시보드를 닫으면") +
      " 이곳에 작성한 초안 " + count(drafts.length) + "개가 사라집니다. 돌아가면 계속 작성할 수 있습니다.";
    byId("leave-confirm").textContent = id ? "초안 버리고 원본 열기" : "초안 버리고 닫기";
    dialog.showModal();
    byId("leave-back").focus();
  }

  function decideLeave(discard) {
    const pending = state.leaving;
    if (!pending) return;
    state.leaving = null;
    byId("leave-dialog").close();
    if (!discard) {
      if (pending.previous?.isConnected) pending.previous.focus({ preventScroll: true });
      return;
    }
    // Keep drafts in memory until the host actually leaves this frame.
    if (pending.id) openOriginal(pending.id);
    else closeDashboard();
  }

  async function openOriginal(id) {
    const thread = state.threads.get(id);
    if (!thread || current()?.threadId !== id) {
      outcome("선택한 대화가 변경되었습니다. 목록에서 다시 선택하세요.", "warning");
      return;
    }
    if (!thread?.link || state.opening || state.dispatch || !hasBridge()) return;
    state.opening = true;
    syncActions();
    try {
      const result = await window.t3Desk.call("open", { threadId: thread.threadId });
      if (!result?.opened) throw Error("원본 대화를 열 수 없습니다. 목록을 다시 조회하세요.");
    } catch (error) {
      outcome(userError(error, "원본 대화를 열지 못했습니다."), "error");
    } finally {
      state.opening = false;
      syncActions();
    }
  }

  async function closeDashboard() {
    if (state.closing || state.dispatch || !hasBridge()) return;
    state.closing = true;
    clearTimeout(state.timer);
    syncActions();
    try {
      await window.t3Desk.call("close", {});
    } catch (error) {
      state.closing = false;
      syncActions();
      schedule();
      outcome(userError(error, "대시보드를 닫지 못했습니다."), "error");
    }
  }

  function setRowTabStop(entry,active) {
    const tab=active ? 0 : -1;
    for (const control of entry.children) {
      if (control.tabIndex!==tab) control.tabIndex=tab;
    }
  }

  function moveRow(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode===229 || state.composing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from=event.target.closest(".thread-entry");
    if (!from) return;
    const list=byId("threads");
    const id=from.dataset.key;
    let next;
    if (event.key==="ArrowLeft" || event.key==="ArrowRight") {
      const left=event.key==="ArrowLeft";
      if (state.branches.has(id) && left!==state.folded.has(id)) {
        event.preventDefault();
        if (!event.repeat) toggleBranch(id);
        return;
      }
      if (left && state.depths.get(id)) {
        const parent=state.parents.get(id);
        next=[...list.children].find(entry=>entry.dataset.key===parent?.threadId);
      } else if (!left && state.branches.has(id)) {
        if (!from.nextElementSibling) growRows();
        next=from.nextElementSibling;
      }
    } else if (["ArrowUp","ArrowDown","Home","End"].includes(event.key)) {
      if (event.key==="End") growRows(state.visible.length);
      else if (event.key==="ArrowDown" && !from.nextElementSibling) growRows();
      next={ArrowUp:from.previousElementSibling,ArrowDown:from.nextElementSibling,
        Home:list.firstElementChild,End:list.lastElementChild}[event.key];
    } else return;
    event.preventDefault();
    if (!next) return;
    setRowTabStop(from,false);
    setRowTabStop(next,true);
    next.firstElementChild.focus({preventScroll:true});
    next.scrollIntoView({block:"nearest"});
  }

  function keydown(event) {
    if (event.defaultPrevented || event.isComposing || state.composing || event.keyCode === 229) return;
    if (byId("leave-dialog").open) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        decideLeave(false);
      }
      return;
    }
    if (event.key==="Escape" && state.panel) {
      event.preventDefault();
      event.stopPropagation();
      closePanel(true);
      return;
    }
    const modifier = event.metaKey || event.ctrlKey;
    const target = event.target;
    const editor = [...state.editors.values()].find(item => item.form.contains(target));
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (state.dispatch || event.repeat) return;
      if (target === byId("search")) {
        if (target.value) {
          target.value = "";
          applyFilters();
        } else target.blur();
      } else if (editor) closeEditor(editor.slot);
      else if (state.editors.size) closeEditor([...state.editors.keys()].pop());
      else if (byId("search").value) {
        byId("search").value = "";
        applyFilters();
        byId("search").focus();
      } else if (byId("warnings").open) byId("warnings").open = false;
      else if (byId("tasks").open) byId("tasks").open = false;
      else requestLeave();
      return;
    }
    if (event.altKey && !modifier && !event.shiftKey && event.key==="ArrowLeft" &&
        !editor && !state.panel && !state.dispatch && !state.editors.size && !event.repeat &&
        !target.closest("input,textarea,select,[contenteditable]") && lastLocation()) {
      event.preventDefault();
      event.stopPropagation();
      returnToLocation();
      return;
    }
    if (event.altKey || !modifier || state.dispatch || event.repeat) return;
    if (event.key === "Enter" && editor) {
      event.preventDefault();
      editor.send.click();
    } else if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      closePanel();
      usePane("list");
      byId("search").focus();
      byId("search").select();
    } else if (event.key.toLowerCase() === "n") {
      event.preventDefault();
      startEditor(event.shiftKey ? "new" : "manager");
    }
  }

  function init() {
    if (!document.documentElement.dataset.t3Theme) {
      document.documentElement.dataset.t3Theme = window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    usePane("list");
    setupDivider();
    for(const key of ["identity","quota"]) {
      byId(key+"-toggle").addEventListener("click",()=>togglePanel(key));
      byId(key+"-close").addEventListener("click",()=>closePanel(true));
    }
    const outside=event=>{
      const key=state.panel;
      if (!key || byId(key+"-panel").contains(event.target) || byId(key+"-toggle").contains(event.target)) return;
      closePanel();
    };
    document.addEventListener("pointerdown",outside);
    document.addEventListener("focusin",outside);
    byId("list-back").addEventListener("click",()=>usePane("list",true));
    byId("refresh").addEventListener("click", () => refresh(true));
    byId("close").addEventListener("click", () => requestLeave());
    byId("open").addEventListener("click", () => requestLeave(true));
    byId("leave-confirm").addEventListener("click", () => decideLeave(true));
    byId("leave-back").addEventListener("click", () => decideLeave(false));
    byId("leave-dialog").addEventListener("cancel", event => {
      event.preventDefault();
      decideLeave(false);
    });
    window.addEventListener("t3desk-request-close", () => requestLeave());
    window.addEventListener("t3desk-refresh", () => refresh(true));
    byId("project").addEventListener("change", event => selectProject(event.target.value));
    for (const view of Object.keys(viewLabels)) {
      byId("view-"+view).addEventListener("click",()=>chooseView(view));
    }
    byId("load-older").addEventListener("click",loadOlder);
    byId("load-families").addEventListener("click",loadFamilies);
    byId("fold-children").addEventListener("click",()=>{
      state.folded=state.obscured ? new Set() : new Set(state.branches);
      applyFilters(false,null,true);
      byId("threads").querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"});
    });
    byId("detail-project").addEventListener("click", () => {
      if (current()) selectProject(current().projectId);
    });
    byId("return-location").addEventListener("click",returnToLocation);
    byId("parent-thread").addEventListener("click", () => {
      const thread = current();
      const parent = state.parents.get(thread?.threadId) || state.threads.get(thread?.parentThreadId);
      if (thread && (relatedThread(thread, parent) || (!state.scope && linkedWorker(parent, thread)))) {
        revealThread(parent.threadId);
      }
    });
    byId("threads").addEventListener("keydown", moveRow);
    byId("load-rows").addEventListener("click",()=>{
      const at=state.rowLimit;
      growRows();
      const first=byId("threads").children[at]?.firstElementChild;
      first?.focus({preventScroll:true});
      first?.scrollIntoView({block:"nearest"});
    });
    byId("threads").addEventListener("scroll",event=>{
      const list=event.currentTarget;
      if (list.scrollTop>0 && list.scrollHeight-list.clientHeight-list.scrollTop<120) growRows();
    },{passive:true});
    byId("stats").addEventListener("click", event => {
      const trigger = event.target.closest("button[data-filter]");
      if (!trigger || trigger.disabled) return;
      state.trail=[];
      state.filter = state.filter===trigger.dataset.filter ? "all" : trigger.dataset.filter;
      usePane("list");
      applyFilters();
    });
    byId("search").addEventListener("input", event => {
      if (!event.isComposing && !state.composing) {state.trail=[];applyFilters();}
    });
    byId("search").addEventListener("keydown", event => {
      if (event.isComposing || state.composing || event.keyCode === 229) return;
      if (event.key === "ArrowDown" || event.key === "Enter") {
        event.preventDefault();
        byId("threads").querySelector('[tabindex="0"]')?.focus();
      }
    });
    byId("reset-filter").addEventListener("click", () => {
      state.trail=[];
      state.filter = "all";
      byId("search").value = "";
      applyFilters();
      byId("search").focus();
    });
    byId("latest").addEventListener("click", () => {
      if (state.detail && window.t3Desk?.history) {
        state.jump++;
        showHistory(state.detail);
        return;
      }
      goToMessage(byId("messages").querySelector('[data-latest="true"]'));
      byId("messages").focus({ preventScroll: true });
      byId("latest-label").textContent = "최근 답변";
    });
    byId("retry-detail").addEventListener("click", readDetail);
    byId("outcome-dismiss").addEventListener("click", () => outcome(""));
    byId("outcome-view").addEventListener("click", () => {
      const thread = state.threads.get(state.resultId);
      if (!thread) return;
      if (state.scope && state.scope !== thread.projectId) selectProject(thread.projectId);
      revealThread(thread.threadId);
    });
    for (const mode of Object.keys(modes)) {
      byId(mode).addEventListener("click", () => startEditor(mode));
    }
    document.addEventListener("compositionstart", () => { state.composing = true; });
    document.addEventListener("compositionend", event => {
      state.composing = false;
      if (event.target === byId("search")) {state.trail=[];applyFilters();}
    });
    document.addEventListener("keydown", keydown);
    document.addEventListener("visibilitychange", () => {
      clearTimeout(state.timer);
      if (!document.hidden) refresh(true);
    });
    window.addEventListener("pagehide", () => {
      state.closing = true;
      clearTimeout(state.timer);
    }, { once: true });
    refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
}
