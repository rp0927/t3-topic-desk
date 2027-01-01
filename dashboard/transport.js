import { startDashboard } from "./dashboard.js";

// Only build-time, validated markup reaches the parser. Runtime values enter via
// text nodes or the native React children. No global bridge is installed.
export function mountSurface(host, template, styles, hooks) {
  const owner = host.ownerDocument;
  const root = host.shadowRoot || host.attachShadow({mode:"open"});
  const templateDocument = new DOMParser().parseFromString(template,"text/html");
  if (templateDocument.querySelector("script,iframe,object,embed,link,base,meta"))
    throw Error("대시보드에 지원하지 않는 구성이 있습니다.");
  const sheet = owner.createElement("style");
  sheet.textContent = styles;
  const body = owner.createElement("div");
  body.className = "desk-shell-body";
  body.append(...Array.from(templateDocument.body.children, node=>owner.importNode(node,true)));
  root.replaceChildren(sheet,body);
  const lifecycle = new EventTarget();
  const hub = new AbortController();
  const {signal} = hub;
  const showTheme = () => {
    host.dataset.t3Theme = owner.documentElement.classList.contains("dark") ? "dark" : "light";
  };
  showTheme();
  const observer = new MutationObserver(showTheme);
  observer.observe(owner.documentElement,{attributes:true,attributeFilter:["class"]});
  const surface = {
    documentElement:host,
    get hidden(){return owner.hidden;},
    get activeElement(){return root.activeElement || owner.activeElement;},
    getElementById:id=>root.getElementById(id),
    createElement:tag=>owner.createElement(tag),
    createElementNS:(ns,tag)=>owner.createElementNS(ns,tag),
    addEventListener(type,fn) {
      (type==="visibilitychange"?owner:root).addEventListener(type,fn,{signal});
    }
  };
  const local = {
    matchMedia:query=>owner.defaultView.matchMedia(query),
    observeSize(node,notify) {
      const resize=new owner.defaultView.ResizeObserver(notify);
      resize.observe(node);
      signal.addEventListener("abort",()=>resize.disconnect(),{once:true});
    },
    t3Desk: Object.freeze({
      call(method,params={}) {
        if(signal.aborted || !["snapshot","detail","open","dispatch","close","reconcile","families","older"].includes(method))
          return Promise.reject(new Error("대시보드에서 처리할 수 없는 요청입니다."));
        return hooks.call(method,params);
      },
      history(value) { if(!signal.aborted) hooks.history(value); },
      composer(value) { if(!signal.aborted) hooks.composer(value); }
    }),
    addEventListener:(type,fn,options)=>lifecycle.addEventListener(type,fn,{...options,signal})
  };
  function dispose() {
    if(signal.aborted) return;
    lifecycle.dispatchEvent(new Event("pagehide"));
    observer.disconnect();
    hub.abort();
    root.replaceChildren();
  }
  try {
    startDashboard(surface,local);
  } catch(error) { dispose(); throw error; }
  return {
    dispose,
    close:()=>lifecycle.dispatchEvent(new Event("t3desk-request-close")),
    refresh:()=>lifecycle.dispatchEvent(new Event("t3desk-refresh")),
    focus:()=>root.getElementById("search")?.focus({preventScroll:true})
  };
}
