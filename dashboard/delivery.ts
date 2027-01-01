// A new request ID is not proof that an unanswered send failed. Keep a
// fingerprint and the two opaque receipt IDs for this window, never the text.
import type { Order } from "./command";

const bucket="t3code:desk:unresolved:v1";
type Receipt={requestId:string;threadId:string};
type Store=Pick<Storage,"getItem"|"setItem"|"removeItem">;

export async function deliveryKey(order: Order) {
  const target=[order.project.environmentId,order.project.id,order.thread?.id??null,
    order.mode,order.message.trim().normalize("NFC")];
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(target)));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}

export function deliveryGuard(open:()=>Store) {
  const unresolved=new Map<string,Receipt>();
  try {
    const data:unknown=JSON.parse(open().getItem(bucket)??"[]");
    if(Array.isArray(data)) for(const entry of data) {
      if(!Array.isArray(entry)) continue;
      const [key,r]=entry;
      if(typeof key==="string" && /^[a-f0-9]{64}$/.test(key) && r &&
          typeof r.requestId==="string" && typeof r.threadId==="string")
        unresolved.set(key,{requestId:r.requestId,threadId:r.threadId});
    }
  } catch { /* Session storage can be disabled. The in-memory guard remains. */ }
  function save() {
    try {
      if(unresolved.size) open().setItem(bucket,JSON.stringify([...unresolved]));
      else open().removeItem(bucket);
    } catch { /* Keep the in-memory records until the window reloads. */ }
  }
  return {
    pending(key:string) {
      const found=unresolved.get(key);
      if(!found) return null;
      return {...found,link:null,state:"unknown" as const,
        message:"같은 지시의 전송 결과가 불분명합니다. 먼저 원본 대화와 대기열을 확인해 주세요."};
    },
    record(key:string,requestId:string,threadId:string) {
      const prior=unresolved.get(key);
      if(prior && prior.requestId!==requestId) throw Error("이전 전송 결과를 확인하세요.");
      unresolved.set(key,{requestId,threadId});
      save();
    },
    forget(key:string,requestId:string) {
      if(unresolved.get(key)?.requestId!==requestId) return;
      unresolved.delete(key);
      save();
    },
    reconcile(requestId:unknown,threadId:unknown) {
      for(const [key,r] of unresolved) {
        if(r.requestId!==requestId || r.threadId!==threadId) continue;
        unresolved.delete(key);
        save();
        return {cleared:true};
      }
      throw Error("해당 전송 내역이 바뀌었습니다. 새로고침 후 다시 확인하세요.");
    }
  };
}
