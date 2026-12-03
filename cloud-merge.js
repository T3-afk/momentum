/* Momentum cloud merge (27.4)
   Each device keeps a copy of the cloud save it last synced with (the "base", in IndexedDB).
   When this device and another one both changed the save since then, the three copies are
   merged instead of the newest one overwriting the other:
   - lists of items with an id (tasks, Requests, Palaces, notes...) merge item by item;
     an item deleted on one device stays deleted unless the other device edited it;
   - other lists merge as sets; Social Stat points add up both devices' gains;
   - a single value changed on both devices keeps this device's value.
   It never touches the local save itself: index.html decides what to store and upload. */
(function(){
  "use strict";
  const isObj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const stable=v=>JSON.stringify(v,(k,x)=>isObj(x)?Object.keys(x).sort().reduce((o,key)=>(o[key]=x[key],o),{}):x);
  const same=(a,b)=>a===b||stable(a)===stable(b);
  const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
  const idOf=x=>isObj(x)&&(typeof x.id==="string"||typeof x.id==="number")&&x.id!==""?String(x.id):null;
  const idList=a=>Array.isArray(a)&&a.every(x=>idOf(x)!==null)&&new Set(a.map(idOf)).size===a.length;
  const ADDITIVE=/^socialStats\.[^.]+$/;

  function merge(b,l,r,path){
    if(same(l,r))return clone(l);
    if(b!==undefined&&same(b,l))return clone(r);
    if(b!==undefined&&same(b,r))return clone(l);
    if(isObj(l)&&isObj(r)){
      const bo=isObj(b)?b:{},out={};
      for(const k of new Set([...Object.keys(r),...Object.keys(l)])){
        const inL=k in l,inR=k in r,inB=k in bo;
        if(!inL){if(!(inB&&same(bo[k],r[k])))out[k]=clone(r[k]);continue}
        if(!inR){if(!(inB&&same(bo[k],l[k])))out[k]=clone(l[k]);continue}
        const v=merge(inB?bo[k]:undefined,l[k],r[k],path?`${path}.${k}`:k);
        if(v!==undefined)out[k]=v
      }
      return out
    }
    if(idList(l)&&idList(r)){
      const bm=new Map((idList(b)?b:[]).map(x=>[idOf(x),x])),lm=new Map(l.map(x=>[idOf(x),x])),rm=new Map(r.map(x=>[idOf(x),x])),out=[];
      for(const x of r){
        const id=idOf(x);
        if(lm.has(id))out.push(merge(bm.get(id),lm.get(id),x,`${path}[]`));
        else if(!(bm.has(id)&&same(bm.get(id),x)))out.push(clone(x))
      }
      for(const x of l){
        const id=idOf(x);
        if(!rm.has(id)&&!(bm.has(id)&&same(bm.get(id),x)))out.push(clone(x))
      }
      return out
    }
    if(Array.isArray(l)&&Array.isArray(r)){
      const bs=new Set((Array.isArray(b)?b:[]).map(stable)),ls=new Set(l.map(stable)),rs=new Set(r.map(stable)),seen=new Set(),out=[];
      const add=x=>{const s=stable(x);if(!seen.has(s)){seen.add(s);out.push(clone(x))}};
      r.forEach(x=>{const s=stable(x);if(ls.has(s)||!bs.has(s))add(x)});
      l.forEach(x=>{const s=stable(x);if(!rs.has(s)&&!bs.has(s))add(x)});
      return out
    }
    if(typeof l==="number"&&typeof r==="number"&&typeof b==="number"&&ADDITIVE.test(path))return Math.max(0,l+r-b);
    if(b===undefined){
      /* No common copy to compare with (first sync): progress only moves forward. */
      if(/\.done$/.test(path)&&typeof l==="boolean"&&typeof r==="boolean")return l||r;
      if(/\.current$/.test(path)&&typeof l==="number"&&typeof r==="number")return Math.max(l,r);
      if(/\.status$/.test(path)&&/^(completed|failed)/.test(String(r))&&String(l)==="active")return r
    }
    return clone(l)
  }

  /* Both devices create today's routine tasks on their own, with different ids: keep one per routine. */
  function dedupeRoutines(d){
    for(const day of Object.values(d?.days||{})){
      if(!Array.isArray(day?.tasks))continue;
      const keep=new Map(),out=[];
      for(const t of day.tasks){
        const rid=t&&t.recurringId;
        if(!rid){out.push(t);continue}
        const k=keep.get(rid);
        if(!k){keep.set(rid,t);out.push(t);continue}
        if(t.done)k.done=true;
        if(typeof t.current==="number")k.current=Math.max(Number(k.current)||0,t.current)
      }
      day.tasks=out
    }
    return d
  }

  function merge3(base,local,remote){return dedupeRoutines(merge(base,local,remote,""))}

  /* The base lives in IndexedDB so it never competes with the main save for localStorage space. */
  let dbp=null;
  function db(){
    if(!dbp)dbp=new Promise((res,rej)=>{
      const q=indexedDB.open("momentum-cloud-db",1);
      q.onupgradeneeded=()=>q.result.createObjectStore("kv");
      q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)
    }).catch(err=>{dbp=null;throw err});
    return dbp
  }
  async function getBase(uid){
    try{const d=await db();return await new Promise(res=>{const q=d.transaction("kv").objectStore("kv").get(`base:${uid}`);q.onsuccess=()=>res(q.result||null);q.onerror=()=>res(null)})}
    catch{return null}
  }
  async function setBase(uid,value){
    try{const d=await db();await new Promise(res=>{const t=d.transaction("kv","readwrite");t.objectStore("kv").put(value,`base:${uid}`);t.oncomplete=t.onerror=t.onabort=()=>res()})}
    catch{}
  }

  window.MomentumCloudMerge={merge3,getBase,setBase,same};
})();
