import {test} from "node:test";
import {strict as assert} from "node:assert";
import {deliveryGuard,deliveryKey} from "../dashboard/delivery.ts";

const base={project:{id:"a",environmentId:"east"},mode:"reply",thread:{id:"id:p1"},message:"내부 전달문 - private"};
function memory() {
  const state=new Map();
  return {open:()=>({getItem:k=>state.get(k),setItem:(k,v)=>state.set(k,v),removeItem:k=>state.delete(k)}),state};
}
test("delivery fingerprints do not depend on the transport request ID",async()=>{
  const key=await deliveryKey(base);
  assert.equal(key,await deliveryKey({...base,requestId:"another",message:"  "+base.message+" "}));
  assert.equal(key,await deliveryKey({...base,message:base.message.normalize("NFD")}));
  for(const change of [{message:"다른 지시"},{project:{id:"b",environmentId:"east"}},{project:{id:"a",environmentId:"west"}},{thread:{id:"p1"}},{mode:"new"}])
    assert.notEqual(key,await deliveryKey({...base,...change}));
});
test("ambiguous delivery survives remounts until explicitly reconciled with both IDs",async()=>{
  const {state,open}=memory();
  const key=await deliveryKey(base),guard=deliveryGuard(open);
  assert.equal(guard.pending(key),null);
  guard.record(key,"req1","east:id:p1");
  assert.ok(!JSON.stringify([...state]).includes("private"));
  const next=deliveryGuard(open);
  assert.equal(next.pending(key).state,"unknown");
  assert.throws(()=>next.record(key,"req2","east:id:p1"));
  assert.throws(()=>next.reconcile("req1","west:id:p1"));
  assert.throws(()=>next.reconcile("req3","east:id:p1"));
  assert.equal(next.pending(key).requestId,"req1");
  assert.deepEqual(next.reconcile("req1","east:id:p1"),{cleared:true});
  assert.equal(next.pending(key),null);
  assert.equal(state.size,0);
  assert.throws(()=>next.reconcile("req1","east:id:p1"));
});
test("denied storage leaves a working in-memory interlock and success clears only its own request",async()=>{
  const guard=deliveryGuard(()=>{throw Error("denied")});
  const key=await deliveryKey(base);
  guard.record(key,"id",""); guard.record(key,"id","east:created");
  guard.forget(key,"other");
  assert.equal(guard.pending(key).threadId,"east:created");
  guard.forget(key,"id");
  assert.equal(guard.pending(key),null);
});
