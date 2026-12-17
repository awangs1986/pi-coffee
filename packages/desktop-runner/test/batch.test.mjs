import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Desktop} from '../desktop.mjs';

const plan = {base:'',steps:[
  {op:'set',ref:'sync',value:true},
  {op:'wait',ref:'sync',value:true,timeoutMs:500},
  {op:'invoke',ref:'apply'},
  {op:'check',ref:'result',value:'Applied'}
]};
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'coffee-actions-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const ui={checked:false,done:false,images:0,clicks:0,identity:'one',async scan(){
    return {identity:this.identity,controls:[
      {id:'sync',role:'check',name:'Vertical sync',value:this.checked,actions:['set']},
      {id:'apply',role:'button',name:'Apply',actions:['invoke']},
      {id:'result',role:'text',name:'Status',value:this.done?'Applied':'Ready',actions:[]}]};
    }, async act(step){if(step.op==='set')this.checked=step.value;else{this.clicks++;this.done=true;}},
    async capture(){this.images++;throw Error('unexpected image');}};
  const make=()=>new Desktop({driver:ui,dir,identity:'one',maxAccess:'control'});
  const client=make();client.grant('lease1','control');
  const inspect=await client.call('lease1','op-1','inspect',{});
  return {client,ui,make,body:{...plan,base:inspect.view}};
}
test('inspect and run use one verified batch, no screenshots; repeated delivery has one effect',async t=>{
 const {client,ui,body,make}=await fixture(t);
 const result=await client.call('lease1','op-2','run',body);
 assert.equal(result.status,'verified');
 assert.equal(result.verifiedThrough,4);
 assert.deepEqual(result.changes.map(c=>c.id).sort(),['result','sync']);
 assert.equal((await client.call('lease1','op-2','run',body)).status,'verified');
 const restarted=make();restarted.grant('lease1','control');
 assert.equal((await restarted.call('lease1','op-2','run',body)).status,'verified');
 assert.equal(ui.clicks,1);
 assert.equal(ui.images,0);
});
test('access and whole-plan validation precede input; stale views never click',async t=>{
 const {client,ui,body}=await fixture(t);
 const invalid={...body,steps:[...body.steps,{op:'eval',script:'anything'}]};
 assert.equal((await client.call('lease1','bad','run',invalid)).status,'refused');
 assert.equal(ui.checked,false);
 client.stop();client.grant('view','view');
 assert.equal((await client.call('view','viewop','run',body)).status,'refused');
 client.stop();client.grant('lease2','control');
 assert.equal((await client.call('lease2','stale','run',body)).status,'refused');
 ui.identity='another';
 assert.equal((await client.call('lease2','wrong','inspect',{})).status,'refused');
 assert.equal(ui.clicks,0);
});
test('an input with uncertain result cannot be retried, even with a fresh id',async t=>{
 const {client,ui,body}=await fixture(t);
 ui.act=async()=>{ui.clicks++;throw Error('broken pipe')};
 for (const id of ['a','a','b']) assert.equal((await client.call('lease1',id,'run',body)).status,'effect_unknown');
 assert.equal(ui.clicks,1);
});
test('stop cancels local waits without executing subsequent steps',async t=>{
 const {client,ui,body}=await fixture(t);
 const waiting=client.call('lease1','wait','run',{...body,steps:body.steps.slice(1)});
 setTimeout(()=>client.stop(),25);
 const result=await waiting;
 assert.equal(result.status,'stopped');
 assert.equal(ui.clicks,0);
});
test('a changed dialog does not silently accept inputs aimed at the old window',async t=>{
 const {client,ui,body}=await fixture(t);
 ui.identity='two';
 assert.equal((await client.call('lease1','dialog','run',body)).status,'refused');
 assert.equal(ui.checked,false);
});
test('a previously enabled option is never toggled off',async t=>{
 const {client,ui,body}=await fixture(t);ui.checked=true;
 ui.act=async step=>{assert.equal(step.op,'invoke');ui.done=true;};
 assert.equal((await client.call('lease1','noop','run',body)).status,'verified');
});
test('an unchanged condition cannot verify an invocation, or authorize another write',async t=>{
 const {client,ui,body}=await fixture(t);
 const result=await client.call('lease1','no-effect','run',{...body,steps:[
   {op:'invoke',ref:'apply'},{op:'check',ref:'sync',value:false},{op:'set',ref:'sync',value:true}
 ]});
 assert.equal(result.status,'effect_unknown');
 assert.equal(result.verifiedThrough,0);
 assert.equal(ui.checked,false);
});
test('readback must match the same unique control, not its replacement',async t=>{
 const {client,ui,body}=await fixture(t);
 const scan=ui.scan.bind(ui);
 ui.scan=async()=>{const state=await scan();if(ui.checked)state.controls[0].id='replaced';return state;};
 const result=await client.call('lease1','changed-id','run',{...body,steps:[
   {op:'set',find:{role:'check',name:'Vertical sync'},value:true}
 ]});
 assert.equal(result.status,'effect_unknown');
 assert.equal(result.verifiedThrough,0);
});
test('a screenshot failure still returns controls, and long lists can be read in pages',async t=>{
 const {client,ui}=await fixture(t);
 ui.scan=async()=>({identity:'one',controls:Array.from({length:82},(_,i)=>({id:String(i),role:'text',name:'Item '+i,value:i,actions:[]}))});
 const first=await client.call('lease1','long1','inspect',{image:true});
 assert.equal(first.status,'observed');
 assert.equal(first.capture,'unavailable');
 assert.equal(first.controls.length,60);
 assert.equal(first.nextOffset,60);
 const rest=await client.call('lease1','long2','inspect',{offset:first.nextOffset});
 assert.equal(rest.controls[0].id,'60');assert.equal(rest.controls.length,22);
 assert.equal(rest.nextOffset,undefined);
});
test('a fresh frame permits only the first click and is never reused',async t=>{
 const {client,ui}=await fixture(t);
 ui.capture=async()=>({identity:'one',data:Buffer.alloc(80),clickable:true,width:10,height:10});
 ui.click=async()=>{ui.clicks++;ui.done=true;};
 const {view,frame}=await client.call('lease1','capture','inspect',{image:true});
 const click={op:'click',frame,x:5,y:8};
 const result=await client.call('lease1','point','run',{base:view,steps:[click,{op:'check',ref:'result',value:'Applied'}]});
 assert.equal(result.status,'verified');
 assert.equal((await client.call('lease1','old','run',{base:result.nextView,steps:[click]})).status,'refused');
 assert.equal(ui.clicks,1);
});
test('OCR is explicit, bounded, text-only and cannot produce a mouse frame',async t=>{
 const {client,ui}=await fixture(t);
 let calls=0;
 ui.readText=async()=>{calls++;return {identity:'one',text:'测试窗口'.repeat(3000)};};
 const read=await client.call('lease1','read','inspect',{});
 assert.equal(read.ocrAvailable,true);assert.equal(calls,0);
 const text=await client.call('lease1','ocr','inspect',{ocr:true});
 assert.equal(text.status,'observed');assert.equal(calls,1);
 assert.ok(text.ocr.startsWith('测试窗口'));
 assert.ok(Buffer.byteLength(text.ocr)<=3072);
 assert.equal(text.ocrTruncated,true);
 assert.equal(text.frame,undefined);
 assert.equal(text.image,undefined);assert.equal(ui.images,0);
 ui.readText=async()=>({identity:'another',text:'wrong window'});
 const changed=await client.call('lease1','wrong-ocr','inspect',{ocr:true});
 assert.equal(changed.ocr,undefined);
 assert.equal(changed.status,'refused');
});
test('a newer view is required after an unverified write and a second write is never implicit',async t=>{
 const {client,ui,body}=await fixture(t);
 const result=await client.call('lease1','two-writes','run',{...body,steps:[
  {op:'invoke',ref:'apply'},{op:'set',ref:'sync',value:true}
 ]});
 assert.equal(ui.checked,false);
 assert.equal(result.status,'effect_unknown');assert.equal(result.reason,'verify_before_next_input');
 assert.equal(ui.clicks,1);
});
test('select, expand and scroll each require the selected control to confirm its state',async t=>{
 const {client,ui}=await fixture(t);
 let selected=false,expanded=false,vertical=0;
 ui.scan=async()=>({identity:'one',controls:[
   {id:'a',role:'item',name:'A',actions:['select'],selected},
   {id:'tree',role:'treeitem',name:'Options',actions:['expand'],expanded},
   {id:'list',role:'list',name:'Logs',actions:['scroll'],vertical}
 ]});
 ui.act=async step=>{
   if(step.op==='select')selected=true;
   if(step.op==='expand')expanded=step.value;
   if(step.op==='scroll'&&step.value==='down')vertical=15;
 };
 const {view}=await client.call('lease1','inspect2','inspect',{});
 const result=await client.call('lease1','ops','run',{base:view,steps:[
  {op:'select',ref:'a'},{op:'expand',ref:'tree',value:true},{op:'scroll',ref:'list',value:'down'}
 ]});
 assert.equal(result.status,'verified');assert.equal(result.verifiedThrough,3);
 const unchanged=await client.call('lease1','no-scroll','run',{base:result.nextView,steps:[{op:'scroll',ref:'list',value:'down'}]});
 assert.equal(unchanged.status,'effect_unknown');
});
test('a stop during receipt reservation prevents the input and never reuses the old view',async t=>{
 const {client,ui,body}=await fixture(t);
 const pending=client.call('lease1','reservation','run',body);
 client.stop();
 const result=await pending;
 assert.equal(ui.checked,false);
 assert.equal(ui.clicks,0);
 assert.equal(result.status,'stopped');
 assert.equal(client.grant('new','control'),true);
 assert.equal((await client.call('new','old','run',body)).status,'refused');
});
test('truncated control trees do not imply selector uniqueness',async t=>{
 const {client,ui,body}=await fixture(t);
 const scan=ui.scan.bind(ui);
 ui.scan=async()=>({...await scan(),truncated:true});
 const result=await client.call('lease1','partial','run',{...body,steps:[{op:'invoke',find:{role:'button',name:'Apply'}}]});
 assert.equal(result.status,'refused');assert.equal(result.reason,'ambiguous');
 assert.equal(ui.clicks,0);
});
test('a fresh assistant can confirm a lost receipt without a grant or another input',async t=>{
 const {client,ui,body,make}=await fixture(t);
 await client.call('lease1','op-2','run',body);
 client.stop();
 const restarted=make();
 const {createHash}=await import('node:crypto');
 const digest=createHash('sha256').update(JSON.stringify(body)).digest('hex');
 assert.deepEqual(await restarted.receipt('lease1','op-2',digest),{status:'verified',verifiedThrough:4});
 assert.deepEqual(await restarted.receipt('lease1','op-2','0'.repeat(64)),{status:'effect_unknown'});
 assert.deepEqual(await restarted.receipt('other','op-2',digest),{status:'effect_unknown'});
 assert.equal((await restarted.call('lease1','op-2','run',body)).status,'refused');
 assert.equal(ui.clicks,1);
});
test('expired outcomes become unknown without a new write',async t=>{
 const {client,ui,body}=await fixture(t);
 const {createHash}=await import('node:crypto');
 const digest=createHash('sha256').update(JSON.stringify(body)).digest('hex');
 await client.call('lease1','past','run',body);
 client.stop();
 t.mock.timers.enable({apis:['Date'],now:Date.now()+86401000});
 assert.deepEqual(await client.receipt('lease1','past',digest),{status:'effect_unknown'});
 assert.equal(ui.clicks,1);
});

test('the companion CLI describes inline confirmation for Codex and Pi without a special chat command',async()=>{
 const {execFileSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const help=execFileSync(process.execPath,[fileURLToPath(new URL('../device.mjs',import.meta.url)),'--help'],{encoding:'utf8'});
 assert.match(help,/Codex and Pi/);
 assert.match(help,/confirm.*conversation/i);
 assert.doesNotMatch(help,/\/desktop\b/);
});
