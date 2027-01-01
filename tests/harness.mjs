// Synthetic DOM, not an engine for CSS, paint, native IME, accessibility or hit testing.
import {webcrypto} from "node:crypto";

export const DIGEST="a".repeat(64);
export const ORIGIN="http://127.0.0.1:3773";
export const microtasks=async (count=16)=>{for(let i=0;i<count;i++) await Promise.resolve();};
export async function settled() {
  await microtasks();await new Promise(resolve=>setImmediate(resolve));await microtasks();
}
export class Clock {
  now=0; next=1; tasks=new Map();
  performance={now:()=>this.now};
  setTimeout=(fn,ms)=>{const id=this.next++;this.tasks.set(id,{fn,at:this.now+ms,frame:false});return id;};
  clearTimeout=id=>{this.tasks.delete(id);};
  requestAnimationFrame=fn=>{const id=this.setTimeout(()=>fn(this.now),16);this.tasks.get(id).frame=true;return id;};
  cancelAnimationFrame=this.clearTimeout;
  async tick(ms) {
    const end=this.now+ms;
    let count=0;
    await microtasks();
    while (true) {
      const next=[...this.tasks.entries()].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at || a[0]-b[0])[0];
      if (!next) break;
      if (++count>5000) throw new Error("timer loop");
      const [id,task]=next;
      this.tasks.delete(id);this.now=task.at;task.fn();await microtasks(24);
    }
    this.now=end;await microtasks();
  }
}

class Events {
  listeners=new Map();
  addEventListener(type,fn,capture=false) {
    const list=this.listeners.get(type)??[];
    const cap=typeof capture==="boolean"?capture:!!capture?.capture;
    if (!list.some(o=>o.fn===fn && cap===o.cap)) list.push({fn,cap});
    this.listeners.set(type,list);
  }
  removeEventListener(type,fn,capture=false) {
    const cap=typeof capture==="boolean"?capture:!!capture?.capture;
    this.listeners.set(type,(this.listeners.get(type)??[]).filter(o=>o.fn!==fn || o.cap!==cap));
  }
  get listenerCount() {return [...this.listeners.values()].reduce((n,a)=>n+a.length,0);}
  emit(type,init={}) {
    const path=[];
    for (let p=this;p;p=p.parentNode ?? p.host ?? p.defaultView) path.push(p);
    const e={type,detail:1,key:"",target:this,defaultPrevented:false,stopped:false,relatedTarget:null,
      preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},
      composedPath(){return path;},...init};
    const phase=(n,capture)=>{
      e.currentTarget=n;
      for(const l of [...(n.listeners?.get(type)??[])]) if (l.cap===capture) l.fn.call(n,e);
    };
    for (const n of [...path].reverse()) {phase(n,true);if(e.stopped)return e;}
    for (const n of path) {
      phase(n,false);
      if (e.stopped || init.bubbles===false || ["blur","focus","pointerenter","pointerleave"].includes(type)) break;
    }
    return e;
  }
}

const selectorCache=new Map();
function simple(expr) {
  const not=[...expr.matchAll(/:not\(([^()]+)\)/g)].map(m=>simple(m[1]));
  expr=expr.replace(/:not\([^()]+\)/g,"");
  const attrs=[...expr.matchAll(/\[([-\w]+)(?:="([^"]*)")?\]/g)].map(m=>[m[1],m[2]]);
  const rest=expr.replace(/\[[^\]]+\]/g,"");
  const tag=/^[a-z][\w-]*/i.exec(rest)?.[0].toUpperCase();
  const id=/#([\w-]+)/.exec(rest)?.[1];
  const classes=[...rest.matchAll(/\.([\w-]+)/g)].map(m=>m[1]);
  return el=>el.nodeType===1 && (!tag || el.tagName===tag) && (!id || el.id===id) &&
    attrs.every(([k,v])=>v===undefined ? el.hasAttribute(k):el.getAttribute(k)===v) &&
    classes.every(c=>el.classList.contains(c)) && not.every(test=>!test(el));
}
function compileSelector(selector) {
  if (selectorCache.has(selector)) return selectorCache.get(selector);
  const tests=selector.split(",").map(v=>{
    const parts=v.trim().split(/\s+(?![^\[]*\])/).map(simple);
    return node=>{
      let i=parts.length-1;
      if (!parts[i](node)) return false;
      for (i--;i>=0;i--) {
        node=node.parentElement;
        while(node && !parts[i](node)) node=node.parentElement;
        if (!node) return false;
      }
      return true;
    };
  });
  const test=n=>tests.some(t=>t(n));
  selectorCache.set(selector,test);
  return test;
}

class Tree extends Events {
  constructor(doc,type,tag="") {
    super();this.ownerDocument=doc;this.nodeType=type;this.tagName=tag.toUpperCase();
    this.parentNode=null;this.childNodes=[];this._text="";this._attrs=new Map();
    this.style={setProperty:(k,v)=>{this.style[k]=v;}};
    this.classList={contains:v=>this.className.split(/\s+/).includes(v),
      add:v=>{if (!this.classList.contains(v)) this.className=(this.className+" "+v).trim();},
      remove:v=>{this.className=this.className.split(/\s+/).filter(c=>c!==v).join(" ");}};
    this.value="";this.tabIndex=0;this.scrollTop=0;this.disabled=false;
  }
  get id(){return this.getAttribute("id")??"";} set id(v){this.setAttribute("id",v);}
  get className(){return this.getAttribute("class")??"";} set className(v){this.setAttribute("class",v);}
  get hidden(){return this.hasAttribute("hidden");} set hidden(v){if(v)this.setAttribute("hidden","");else this.removeAttribute("hidden");}
  get href(){return this.getAttribute("href");} set href(v){this.setAttribute("href",v);}
  get parentElement(){return this.parentNode?.nodeType===1?this.parentNode:null;}
  get isConnected(){return this.nodeType===9 || !!(this.parentNode??this.host)?.isConnected;}
  get children(){return this.childNodes.filter(n=>n.nodeType===1);}
  get firstElementChild(){return this.children[0]??null;}
  get textContent(){return this._text+this.childNodes.map(n=>n.textContent).join("");}
  set textContent(v){
    const gone=this.childNodes;
    for (const n of gone) n.parentNode=null;
    this.childNodes=[];this._text=String(v??"");
    this.change({type:this.nodeType===3?"characterData":"childList",removedNodes:gone,addedNodes:[]});
  }
  change(record) {
    const doc=this.ownerDocument;
    if (!doc || !this.isConnected) return;
    if (doc.track && doc.nativeRoot?.contains(this)) doc.sourceWrites++;
    if (doc.track && this.getRootNode().host) doc.hostWrites++;
    for (const o of doc.observers) o.receive({...record,target:this});
  }
  getRootNode(){let node=this;while (node.parentNode) node=node.parentNode;return node;}
  getAttribute(name){return this._attrs.get(name)??null;}
  hasAttribute(name){return this._attrs.has(name);}
  setAttribute(name,value){this._attrs.set(name,String(value));this.change({type:"attributes",attributeName:name});}
  removeAttribute(name){if(this._attrs.delete(name)) this.change({type:"attributes",attributeName:name});}
  contains(node){for(let p=node;p;p=p.parentNode) if (p===this)return true;return false;}
  append(...nodes) {
    for(let n of nodes) {
      if (typeof n==="string") n=this.ownerDocument.createTextNode(n);
      if (n.nodeType===11 && !n.host) {
        const children=n.childNodes;n.childNodes=[];
        for(const child of children) {child.parentNode=this;this.childNodes.push(child);}
        this.change({type:"childList",addedNodes:children,removedNodes:[]});
      } else {
        if (n.parentNode) n.remove();
        this.childNodes.push(n);n.parentNode=this;this.change({type:"childList",addedNodes:[n],removedNodes:[]});
      }
    }
  }
  replaceChildren(...nodes) {
    const old=this.childNodes;
    for (const child of old) child.parentNode=null;
    this.childNodes=[];this._text="";
    this.change({type:"childList",addedNodes:[],removedNodes:old});
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode)return;
    const p=this.parentNode;p.childNodes.splice(p.childNodes.indexOf(this),1);this.parentNode=null;
    p.change({type:"childList",addedNodes:[],removedNodes:[this]});
    if(this.ownerDocument.activeElement===this) this.ownerDocument.activeElement=this.ownerDocument.body;
  }
  attachShadow(){this.shadowRoot=new Tree(this.ownerDocument,11);this.shadowRoot.host=this;this.shadowRoot.activeElement=null;return this.shadowRoot;}
  matches(selector){return compileSelector(selector)(this);}
  closest(selector){const match=compileSelector(selector);for(let node=this;node;node=node.parentElement) if(match(node))return node;return null;}
  querySelectorAll(selector){
    const test=compileSelector(selector),out=[];
    function visit(n) {for(const child of n.childNodes){if(test(child))out.push(child);visit(child);}}
    visit(this);return out;
  }
  querySelector(selector){return this.querySelectorAll(selector)[0]??null;}
  getClientRects(){return this.closest("[hidden]")?[]:[this.getBoundingClientRect()];}
  getBoundingClientRect(){
    if (this.rect) return this.rect;
    let top=0,left=0,width=this.ownerDocument?.sidebarWidth??280,height=32;
    if (this.classList.contains("scroll")) {top=164;height=350;}
    if (this.classList.contains("notices")) height=this.children.filter(e=>!e.hidden).length*54;
    if (this.classList.contains("row")) top=164+this.parentNode.childNodes.indexOf(this)*33-this.parentNode.scrollTop;
    return {width,height,top,left,right:left+width,bottom:top+height};
  }
  focus() {
    if (!this.isConnected || this.disabled)return;
    const doc=this.ownerDocument,root=this.getRootNode();
    const prev=doc.activeElement?.shadowRoot?.activeElement ?? doc.activeElement;
    if (prev===this)return;
    const oldRoot=prev?.getRootNode();
    if (oldRoot?.host) oldRoot.activeElement=null;
    doc.activeElement=root.host??this;
    if (root.host) root.activeElement=this;
    prev?.emit("blur",{relatedTarget:this});prev?.emit("focusout",{relatedTarget:this});
    this.emit("focus",{relatedTarget:prev});this.emit("focusin",{relatedTarget:prev});
  }
  click(init={}) {
    if (this.disabled) return;
    this.focus();
    const e=this.emit("click",init);
    if (this.tagName==="A" && !e.defaultPrevented) this.ownerDocument.defaultView.location.assign(this.href);
    return e;
  }
  key(key,init={}) {
    const e=this.emit("keydown",{key,...init});
    if (!e.defaultPrevented && !init.isComposing && (this.tagName==="BUTTON" || this.tagName==="A") && ["Enter"," "].includes(key)) this.click({detail:0});
    return e;
  }
  input(value) {this.value=value;this.emit("input");}
  setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b;}
  select(){this.setSelectionRange(0,this.value.length);}
}

class Document extends Tree {
  constructor(width) {
    super(null,9);this.ownerDocument=this;this.sidebarWidth=width;this.observers=new Set();
    this.documentElement=this.createElement("html");this.body=this.createElement("body");
    this.append(this.documentElement);this.documentElement.append(this.body);
    this.activeElement=this.body;this.sourceWrites=0;this.hostWrites=0;this.track=true;
  }
  createElement(tag){return new Tree(this,1,tag);}
  createTextNode(text){const t=new Tree(this,3);t.textContent=text;return t;}
  createDocumentFragment(){return new Tree(this,11);}
  getElementById(id){return this.querySelector("#"+id);}
}
export function makeDOM({width=280,origin=ORIGIN,path="/e/t0"}={}) {
  const doc=new Document(width),clock=new Clock(),win=new Events();
  const area=new Map();
  const location={origin,href:origin+path,assign(href){this.href=href;}};
  const resize=new Set();
  Object.assign(win,{top:win,document:doc,location,innerWidth:1280,innerHeight:740,crypto:webcrypto,
    setTimeout:clock.setTimeout,clearTimeout:clock.clearTimeout,performance:clock.performance,
    requestAnimationFrame:clock.requestAnimationFrame,cancelAnimationFrame:clock.cancelAnimationFrame,
    getComputedStyle:el=>({display:el.hidden?"none":"block",visibility:"visible"}),
    localStorage:{getItem:k=>area.get(k)??null,setItem:(k,v)=>area.set(k,v),removeItem:k=>area.delete(k)},
    navigator:{locks:{request:async(_key,_options,fn)=>fn()}},
    ResizeObserver:class{observe(){resize.add(this);}disconnect(){resize.delete(this);}},
    MutationObserver:class{
      records=[];scheduled=false;
      constructor(fn){this.fn=fn;}
      observe(target,options){this.target=target;this.options=options;doc.observers.add(this);}
      receive(r){
        const o=this.options;
        if (!(r.target===this.target || (o.subtree && this.target.contains(r.target))) || !o[r.type])return;
        if(r.type==="attributes" && o.attributeFilter && !o.attributeFilter.includes(r.attributeName))return;
        this.records.push(r);
        if(!this.scheduled) {
          this.scheduled=true;
          queueMicrotask(()=>{this.scheduled=false;const records=this.takeRecords();if(records.length && doc.observers.has(this))this.fn(records,this);});
        }
      }
      takeRecords(){return this.records.splice(0);}
      disconnect(){doc.observers.delete(this);this.records.length=0;}
    }});
  doc.defaultView=win;
  const native=fn=>{doc.track=false;try{return fn();}finally{doc.track=true;}};
  const node=(tag,attrs={},text)=>{
    const n=doc.createElement(tag);
    for (const [key,value] of Object.entries(attrs)) if (value!==undefined && value!==null)n.setAttribute(key,value);
    if (text!==undefined)n.textContent=text;
    return n;
  };
  const resources=()=>({hosts:doc.querySelectorAll("[data-t3cp-root]").length,
    styles:doc.querySelectorAll("[data-t3cp-root]").reduce((n,h)=>n+(h.shadowRoot?.querySelectorAll("style").length??0),0),
    listeners:doc.listenerCount+win.listenerCount,observers:doc.observers.size+resize.size,
    timers:[...clock.tasks.values()].filter(t=>!t.frame).length,raf:[...clock.tasks.values()].filter(t=>t.frame).length});
  return {doc,win,clock,area,native,node,resources};
}
