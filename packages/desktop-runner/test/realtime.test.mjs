import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Desktop} from '../desktop.mjs';

async function rig(t) {
  let seq=0;
  const driver={identity:'test',hits:0,visible:true,changed:false,
    async scan(){return {identity:'test',controls:[
      {role:'button',id:'go',name:'Go',actions:['invoke']},
      {role:'text',id:'out',name:'Result',value:this.hits?'Done':'Ready',actions:[]}]};},
    async act(){this.hits++;},
    async capture(){return {identity:'test',data:Buffer.from('image'),width:400,height:220,clickable:true,source:'window',seq:++seq,ageMs:2,changed:this.changed?[40,10,2,2]:[]};},
    async click(){this.hits++;}
  };
  const dir=await mkdtemp(join(tmpdir(),'coffee-rt-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const desktop=new Desktop({identity:'test',driver,maxAccess:'control',dir});
  desktop.grant('one','control');
  let n=0;
  const call=(op,args)=>desktop.call('one','id'+ ++n,op,args);
  return {desktop,driver,see:(args={})=>call('inspect',args),run:(view,steps,extra={})=>call('run',{base:view,steps,...extra})};
}
test('frame evidence is bounded and stale refusal before dispatch is not an unknown write',async t=>{
 const {driver,see,run}=await rig(t);
 const a=await see({image:true});
 assert.equal(a.visual.source,'window');
 driver.click=async()=>{throw Object.assign(Error('stale_target'),{notSent:true});};
 const r=await run(a.view,[{op:'click',x:200,y:110,frame:a.frame}]);
 assert.equal(r.status,'refused');assert.equal(r.reason,'stale_target');assert.equal(r.sentThrough,0);
 driver.click=async()=>{throw Error('timeout');};
 const b=await see({image:true});
 assert.equal((await run(b.view,[{op:'click',x:200,y:110,frame:b.frame}])).status,'effect_unknown');
});
test('only stable complete observations produce incremental reads, never across grants',async t=>{
 const {desktop,driver,see}=await rig(t);const a=await see();
 driver.hits++;
 const b=await see({since:a.view});assert.equal(b.delta,true);assert.deepEqual(b.controls.map(c=>c.id),['out']);
 assert.equal((await see({since:b.view,query:'Result'})).delta,false);
 desktop.stop();desktop.grant('one','control');
 assert.equal((await see({since:b.view})).delta,false);
});
test('one batch, local conditional, receipt timing and same-grant semantic routine',async t=>{
 const {driver,see,run}=await rig(t);
 const {view}=await see();
 const step={op:'invoke',find:{role:'button',name:'Go'},when:{role:'text',name:'Result',value:'Ready'}};
 const check={op:'wait',find:{role:'text',name:'Result'},value:'Done'};
 const done=await run(view,[step,check],{remember:'start'});
 assert.equal(done.status,'verified');assert.ok(done.timing.deviceMs>=0);
 assert.equal(driver.hits,1);
 const fresh=await see();assert.deepEqual(fresh.routines,['start']);
 const again=await run(fresh.view,undefined,{routine:'start'});
 assert.equal(again.status,'verified');assert.equal(driver.hits,1);
 assert.deepEqual(again.skipped,[1]);
 assert.equal((await run(again.nextView,[{op:'invoke',ref:'go'}],{remember:'unsafe'})).status,'refused');
});
test('game pulses require local approval, verify observable movement and stop on no effect',async t=>{
 const {driver,see,run}=await rig(t);
 const pulse={op:'pulse',key:'D',durationMs:100,metric:'x',direction:1};
 assert.equal((await run((await see()).view,[pulse])).status,'refused');
 let x=2;driver.game=true;driver.gameState=async()=>({epoch:1,seq:driver.hits,released:driver.hits,x,y:0,yaw:0,scene:2});driver.pulse=async()=>{driver.hits++;x++};
 const a=await see();assert.equal(a.game.x,2);
 const r=await run(a.view,[pulse]);assert.equal(r.status,'verified');assert.equal(r.game.x,3);
 driver.pulse=async()=>{driver.hits++;};
 const b=await run(r.nextView,[pulse,pulse]);assert.equal(b.status,'effect_unknown');assert.equal(driver.hits,2);
});

test('unchanged image deltas do not resend the image or lend a stale frame to an action',async t=>{
 const {see,driver}=await rig(t);
 const a=await see({image:true});
 const b=await see({image:true,since:a.view});
 assert.equal(b.visual.unchanged,true);assert.ok(!b.image&&!b.frame);
 assert.ok((await see({image:true})).frame);
 const cap=driver.capture.bind(driver);
 driver.capture=async()=>({...await cap(),ageMs:16000});
 const expired=await see({image:true});
 assert.equal(expired.capture,'unavailable');assert.ok(!expired.frame);
});
test('stop and a new grant invalidate routines, duplicate selectors never trigger an else',async t=>{
 const {desktop,driver,run,see}=await rig(t);
 const find={name:'Go',role:'button'};
 const steps=[{op:'invoke',find},{op:'check',find:{name:'Result',role:'text'},value:'Done'}];
 assert.equal((await run((await see()).view,steps,{remember:'saved'})).remembered,'saved');
 desktop.stop();desktop.grant('one','control');
 const a=await see();assert.deepEqual(a.routines,[]);
 assert.equal((await run(a.view,undefined,{routine:'saved'})).reason,'routine_missing');
 const scan=driver.scan.bind(driver);
 driver.scan=async()=>{const row=await scan();row.controls.push({...row.controls[1],id:'other'});return row;};
 const b=await run(a.view,[{op:'invoke',find,when:{role:'text',name:'Result',value:'Done'}}]);
 assert.equal(b.reason,'ambiguous');assert.equal(driver.hits,1);
});
test('a mixed plan with no live game state cannot send the first action',async t=>{
 const {driver,see,run}=await rig(t);
 driver.game=true;driver.gameState=async()=>null;driver.pulse=async()=>assert.fail();
 const r=await run((await see()).view,[{op:'invoke',ref:'go'},{op:'pulse',key:'D',durationMs:100,metric:'x',direction:1}]);
 assert.equal(r.status,'refused');assert.equal(driver.hits,0);
});

test('movement without an acknowledged neutral tick blocks the next pulse',async t=>{
 const {driver,see,run}=await rig(t);
 driver.game=true;
 driver.gameState=async()=>({epoch:3,seq:driver.hits,released:0,x:driver.hits,y:0,yaw:0,scene:1});
 driver.pulse=async()=>{driver.hits++;};
 const move={op:'pulse',key:'D',durationMs:90,metric:'x',direction:1};
 const r=await run((await see()).view,[move,move]);
 assert.equal(r.status,'effect_unknown');
 assert.equal(r.verifiedThrough,0);
 assert.equal(driver.hits,1);
});
test('switching a capture adapter invalidates old coordinates and restores native capture without a new agent',async t=>{
 const {desktop,driver,see,run}=await rig(t);
 const first=await see({image:true});
 let closed=0;
 const other={version:1,source:'reader',async capture(){
   return {identity:'test',data:Buffer.from('second'),width:160,height:90,clickable:true};
 },async readText(){return {identity:'test',text:'Text only'};},close(){closed++;}};
 desktop.useCapture(other);
 const wrong=await run(first.view,[{op:'click',x:1,y:1,frame:first.frame}]);
 assert.equal(wrong.status,'refused');
 const read=await see({image:true});
 assert.equal(read.visual.source,'reader');
 assert.equal(read.frame,undefined,'a read-only adapter never grants click access');
 assert.equal((await see({ocr:true})).ocr,'Text only');
 assert.throws(()=>desktop.useCapture({...other,version:99}));
 desktop.useCapture(null);
 assert.equal(closed,1);
 const last=await see({image:true});
 assert.equal(last.visual.source,'window');assert.ok(last.frame);
 assert.equal(driver.hits,0);
 desktop.stop();
 assert.equal((await see()).status,'refused');
});

test('external readers open on demand, close on revocation and start fresh on the next share',async t=>{
 const {desktop,see}=await rig(t);
 const {externalReader}=await import('../capture.mjs');
 let starts=0,closed=0;
 desktop.useCapture(externalReader(()=>{
  starts++;
  return {async read(){return {data:Buffer.from('second'),width:160,height:90};},close(){closed++;}};
 },'test'));
 await see();
 assert.equal(starts,0);
 assert.equal((await see({image:true})).visual?.source,'v4');
 assert.equal(starts,1);
 desktop.stop();
 assert.equal(closed,1);
 assert.equal((await see()).status,'refused');
 desktop.grant('one','view');
 assert.equal((await see({image:true})).visual?.source,'v4');
 assert.equal(starts,2);
 desktop.useCapture(null);
 assert.equal(closed,2);
});
