// Per-grant, bounded memory. Never persist UI text or input in the journal.
export const label=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(s);
export const pulseValid=s=>['W','A','S','D','Left','Right'].includes(s.key)
  &&Number.isInteger(s.durationMs)&&s.durationMs>=30&&s.durationMs<=750
  &&['x','y','yaw'].includes(s.metric)&&[1,-1].includes(s.direction);
export const safeRoutine=steps=>steps.every(s=>s.find&&
  ['set','invoke','select','expand','wait','check'].includes(s.op)&&
  !(s.op==='set'&&typeof s.value==='string'));
export const validState=g=>g&&['epoch','seq','scene','x','y','yaw','released'].every(k=>Number.isSafeInteger(g[k]))
  &&g.epoch>0&&g.seq>=0;
export function when(state,cond) {
  const found=state.controls.filter(c=>c.role===cond.role&&c.name===cond.name);
  if(state.truncated||found.length!==1||found[0].valueTruncated||typeof found[0].value!==typeof cond.value)throw Error('ambiguous');
  return found[0].value===cond.value;
}
export function difference(before,after) {
  const old=new Map(before.map(c=>[c.id,c]));
  const changes=[];
  for(const c of after){
    if(JSON.stringify(old.get(c.id))!==JSON.stringify(c))changes.push(c);
    old.delete(c.id);
  }
  for(const id of old.keys())changes.push({id,removed:true});
  return changes;
}
export class Memory {
  #views=new Map();#plans=new Map();#timer;
  clear(){
    clearTimeout(this.#timer);
    this.#views.clear();this.#plans.clear();
  }
  #expire(){
    clearTimeout(this.#timer);
    const now=performance.now();
    let next=Infinity;
    for(const items of [this.#views,this.#plans])for(const [id,row] of items){
      if(row.until<=now)items.delete(id);
      else next=Math.min(next,row.until);
    }
    if(next<Infinity)this.#timer=setTimeout(()=>this.#expire(),Math.ceil(next-now)).unref();
  }
  names(){this.#expire();return [...this.#plans.keys()];}
  plan(name){this.#expire();return this.#plans.get(name)?.steps;}
  save(name,steps){
    this.#plans.set(name,{steps:structuredClone(steps),until:performance.now()+10*60_000});
    this.#expire();
  }
  report(args,id,page,truncated){
    this.#expire();
    const scope=JSON.stringify([args.query??'',args.offset??0]);
    const prior=this.#views.get(args.since);
    const size=Buffer.byteLength(JSON.stringify(page));
    const complete=!truncated&&!args.offset&&size<=5600&&new Set(page.map(c=>c.id)).size===page.length;
    if(complete){
      if(this.#views.size>=4)this.#views.delete(this.#views.keys().next().value);
      this.#views.set(id,{page:structuredClone(page),scope,until:performance.now()+60000});
      this.#expire();
    }
    if(!args.since)return {controls:page};
    let reason=!complete?'partial':!prior?'expired':prior.scope!==scope?'scope':undefined;
    if(!reason){
      const changes=difference(prior.page,page);
      if(Buffer.byteLength(JSON.stringify(changes))<=5600)return {controls:changes,delta:true};
      reason='oversize';
    }
    return {controls:page,delta:false,reset:reason};
  }
}
