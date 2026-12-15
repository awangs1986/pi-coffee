import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Journal} from './receipts.mjs';

const string=(v,n=128)=>typeof v==='string'&&v.length>0&&v.length<=n&&!v.includes('\0');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const duration=(v,max)=>Number.isInteger(v)&&v>0&&v<=max;
const refuse=reason=>({status:'refused',reason});
function valid(step) {
  if(!exact(step,['op','ref','find','value','timeoutMs','frame','x','y']))return false;
  if(step.op==='click')return exact(step,['op','frame','x','y'])&&string(step.frame)&&[step.x,step.y].every(n=>Number.isInteger(n)&&n>=0&&n<8192);
  if(!['invoke','select','set','expand','scroll','wait','check'].includes(step.op))return false;
  const selector=step.find;
  if((step.ref!==undefined)===(selector!==undefined))return false;
  if(selector!==undefined?!(exact(selector,['role','name'])&&string(selector.name)&&string(selector.role,40)):!string(step.ref))return false;
  if(step.timeoutMs!==undefined&&(step.op!=='wait'||!duration(step.timeoutMs,5000)))return false;
  if(step.frame!==undefined||step.x!==undefined||step.y!==undefined)return false;
  if(['invoke','select'].includes(step.op))return step.value===undefined;
  if(step.op==='expand')return typeof step.value==='boolean';
  if(step.op==='scroll')return ['up','down','left','right'].includes(step.value);
  if(step.op==='wait'&&step.value===undefined)return true;
  return typeof step.value==='boolean'||(typeof step.value==='string'&&step.value.length<=512&&!step.value.includes('\0'));
}
function diff(before,after) {
  const old=new Map(before.map(c=>[c.id,c]));
  const changes=[];
  for(const c of after){
    if(JSON.stringify(old.get(c.id))!==JSON.stringify(c))changes.push(c);
    old.delete(c.id);
  }
  for(const id of old.keys())changes.push({id,removed:true});
  return changes;
}
const locate=(state,step)=>state.controls.filter(c=>step.ref?c.id===step.ref:c.role===step.find.role&&c.name===step.find.name);
function matches(step,control,previous){
  switch(step.op){
    case 'set':return control.value===step.value&&!control.valueTruncated;
    case 'select':return control.selected===true;
    case 'expand':return control.expanded===step.value;
    case 'scroll':{
      if(!previous)return false;
      const axis=['up','down'].includes(step.value)?'vertical':'horizontal';
      const direction=['up','left'].includes(step.value)?-1:1;
      return control[axis]>=0&&previous[axis]>=0&&(control[axis]-previous[axis])*direction>0;
    }
    default:return false;
  }
}

export class Desktop {
  #journal; #lease; #busy=false; #view; #uncertain=false; #frame;
  constructor({driver,dir,identity,maxAccess}) {
    this.driver=driver;this.identity=identity;this.maxAccess=maxAccess;
    this.#journal=new Journal(dir);
  }
  grant(id,access) {
    if(this.#busy||!string(id)||!['view','control'].includes(access)||access==='control'&&this.maxAccess!=='control')return false;
    this.stop();
    this.#lease={id,access,controller:new AbortController()};
    return true;
  }
  stop(){
    this.#lease?.controller.abort();this.#lease=undefined;
    this.#view=undefined;this.#frame=undefined;
  }
  async call(grant,id,tool,args){
    const lease=this.#lease;
    if(!lease||lease.id!==grant||!string(id))return refuse('grant');
    if(this.#busy)return refuse('busy');
    this.#busy=true;
    const {signal}=lease.controller;
    try{
      if(tool==='inspect')return await this.#inspect(args,signal);
      if(tool!=='run'||lease.access!=='control')return refuse('view_only');
      if(this.#uncertain)return {status:'effect_unknown',reason:'inspect_before_replanning'};
      if(!exact(args,['base','steps','deadlineMs','evidence'])||!string(args.base)||!Array.isArray(args.steps)||!args.steps.length||args.steps.length>12||
        !args.steps.every(valid)||!duration(args.deadlineMs??8000,15000)||!['none','on_exception','final'].includes(args.evidence??'none'))return refuse('bad_plan');
      const end=performance.now()+(args.deadlineMs??8000);
      const record=await this.#journal.lookup(grant,id,args);
      if(record.result)return record.result;
      const result=signal.aborted?{status:'stopped'}:performance.now()>=end?refuse('deadline'):await this.#run(args,signal,record.save,end);
      if(result.status==='effect_unknown')this.#uncertain=true;
      await record.save(result.status,result.verifiedThrough??0);
      return result;
    }catch{
      if(tool==='run'){this.#uncertain=true;return {status:'effect_unknown',reason:'receipt_unavailable'};}
      return refuse('target_unavailable');
    }finally{this.#busy=false;}
  }
  async #scan(signal) {
    signal.throwIfAborted();
    const state=await this.driver.scan(signal);
    signal.throwIfAborted();
    if(state.identity!==this.identity||state.blocked||!Array.isArray(state.controls))throw Error('target_changed');
    return state;
  }
  async #capture(signal) {
    this.#frame=undefined;
    const image=await this.driver.capture(signal);
    signal.throwIfAborted();
    if(!image||image.identity!==this.identity||!Buffer.isBuffer(image.data)||image.data.length>262144)throw Error('capture_unavailable');
    if(image.clickable)this.#frame={id:randomUUID(),stamp:Date.now(),image};
    return {image,frame:this.#frame?.id};
  }
  async #inspect(args,signal) {
    const offset=args?.offset??0;
    if(!exact(args,['query','image','ocr','offset'])||args.query!==undefined&&!string(args.query)||args.image!==undefined&&typeof args.image!=='boolean'||
      args.ocr!==undefined&&typeof args.ocr!=='boolean'||args.ocr&&args.image||
      !Number.isInteger(offset)||offset<0||offset>255)return refuse('bad_query');
    this.#view=undefined;this.#frame=undefined;
    let state=await this.#scan(signal);
    let extra={};
    if(args.ocr){
      const read=await this.driver.readText?.(signal).catch(()=>undefined);
      signal.throwIfAborted();
      if(read&&read.identity!==this.identity)return refuse('target_changed');
      if(typeof read?.text==='string'){
        const bytes=Buffer.from(read.text);
        extra={ocr:new TextDecoder().decode(bytes.subarray(0,3072),{stream:true}),ocrTruncated:bytes.length>3072};
      }else{
        state=await this.#scan(signal);
        extra={capture:'ocr_unavailable'};
      }
    }
    if(args.image){
      try{extra=await this.#capture(signal);}
      catch{
        // Preserve semantic access on an unsupported canvas, but never return
        // the previous window's controls after the target changed or was locked.
        state=await this.#scan(signal);
        extra={capture:'unavailable'};
      }
    }
    const query=args.query?.toLowerCase();
    const controls=state.controls.filter(c=>!query||[c.name,c.role,c.id].some(v=>v?.toLowerCase().includes(query)));
    const page=controls.slice(offset,offset+60);
    const more=offset+page.length<controls.length;
    this.#view={id:randomUUID(),state,issued:Date.now()};
    this.#uncertain=false;
    return {status:'observed',view:this.#view.id,controls:page,offset,ocrAvailable:!!this.driver.readText,
      ...(more?{nextOffset:offset+page.length}:{}),truncated:more||!!state.truncated,...extra};
  }
  async #run(args,signal,save,end){
    if(this.#view?.id!==args.base||Date.now()-this.#view.issued>60_000)return refuse('stale_view');
    const previous=this.#view.state;
    const frame=this.#frame;
    this.#frame=undefined;
    this.#view=undefined;
    const abort=AbortSignal.any([signal,AbortSignal.timeout(Math.max(0,Math.ceil(end-performance.now())))]);
    let state=previous,verifiedThrough=0,sentThrough=0,pending;
    const guard=()=>{abort.throwIfAborted();if(performance.now()>=end)throw Error('deadline');};
    let status='verified',reason;
    try{
      state=await this.#scan(abort);
      for(const [index,step] of args.steps.entries()){
        guard();
        if(step.find&&state.truncated)throw Error('ambiguous');
        if(pending&&!['wait','check'].includes(step.op))throw Error('verify_before_next_input');
        let subject;
        if(step.op==='click'){
          const f=frame;
          if(!f||step.frame!==f.id||Date.now()-f.stamp>15000||index!==0||step.x>=f.image.width||step.y>=f.image.height)throw Error('stale_frame');
          await save('effect_unknown',verifiedThrough);
          guard();
          pending=state;
          await this.driver.click(step,f.image,abort);
        }else if(['wait','check'].includes(step.op)){
          const until=Math.min(end,performance.now()+(step.timeoutMs??2000));
          // A condition that already held is not evidence of a preceding input.
          if(pending&&locate(pending,step).some(c=>step.value===undefined||c.value===step.value))throw Error('unchanged_condition');
          let pause=50;
          for(;;){
            guard();
            if(step.find&&state.truncated)throw Error('ambiguous');
            const found=locate(state,step);
            if(found.length>1)throw Error('ambiguous');
            if(found.length===1&&(step.value===undefined||!found[0].valueTruncated&&found[0].value===step.value))break;
            if(step.op==='check'||performance.now()>=until)throw Error('condition_not_met');
            await delay(Math.min(pause,until-performance.now()),null,{signal:abort});
            pause=Math.min(400,pause*2);
            state=await this.#scan(abort);
          }
          pending=undefined;verifiedThrough=index+1;
          continue;
        }else{
          const found=locate(state,step);
          if(found.length!==1)throw Error(found.length?'ambiguous':'missing');
          const control=subject=found[0];
          if(step.ref){
            const prev=previous.controls.find(c=>c.id===control.id);
            if(!prev||prev.name!==control.name||prev.role!==control.role)throw Error('stale_ref');
          }
          if(!control.actions.includes(step.op)||control.enabled===false)throw Error('not_actionable');
          if(step.op==='set'&&typeof control.value!==typeof step.value)throw Error('value_type');
          if(step.op==='scroll'&&!(control[['up','down'].includes(step.value)?'vertical':'horizontal']>=0))throw Error('not_actionable');
          if(matches(step,control)){verifiedThrough=index+1;continue;}
          await save('effect_unknown',verifiedThrough);
          guard();
          pending=state;
          await this.driver.act({...step,ref:control.id},control,abort);
        }
        sentThrough=index+1;
        this.#frame=undefined;
        state=await this.#scan(abort);
        guard();
        if(['set','select','expand','scroll'].includes(step.op)){
          const read=locate(state,step);
          if(read.length!==1||read[0].id!==subject.id||read[0].role!==subject.role||
            !matches(step,read[0],subject))throw Error('no_readback');
          pending=undefined;verifiedThrough=index+1;
        }
      }
      if(pending)status='delivered';
    }catch(error){
      status=pending?'effect_unknown':signal.aborted?'stopped':verifiedThrough?'needs_decision':'refused';
      reason=abort.aborted?'stopped_or_timed_out':/^(missing|ambiguous|not_actionable|no_readback|condition_not_met|unchanged_condition|verify_before_next_input|stale_ref|stale_frame|value_type|deadline|target_changed)$/.test(error.message)?error.message:'driver_error';
    }
    const result={status,reason,sentThrough,verifiedThrough,changes:diff(previous.controls,state.controls)};
    if(!abort.aborted&&['verified','delivered'].includes(status)){
      this.#view={state,id:randomUUID(),issued:Date.now()};
      result.nextView=this.#view.id;
    }
    if(!abort.aborted&&(args.evidence==='final'||args.evidence==='on_exception'&&status!=='verified')){
      try{Object.assign(result,await this.#capture(abort));}
      catch{result.capture='unavailable';}
    }
    return result;
  }
}
