import test from 'node:test';
import assert from 'node:assert/strict';
import {OnDemand} from '../on-demand.mjs';

function setup(){
 const windows=['One','Two'].map((title,i)=>({identity:'identity-'+i,title,app:'Editor',handle:String(i+1)}));
 let actions=0;
 const desktop=new OnDemand({dir:'.',list:async()=>windows,open:row=>({
  async scan(){return {identity:row.identity,controls:[]};},async act(){actions++;},close(){}
 }),report:()=>{}});
 desktop.grant('test','control');
 return {desktop,windows,count:()=>actions};
}
test('ambiguous apps return choices, explicit switching retires the old view',async()=>{
 const {desktop,count}=setup();
 const choices=await desktop.call('test','a','inspect',{window:'Editor'});
 assert.equal(choices.windows.length,2);
 const first=await desktop.call('test','b','inspect',{window:choices.windows[0].id});
 assert.equal(first.status,'observed');
 const second=await desktop.call('test','c','inspect',{window:'Two'});
 assert.equal(second.status,'observed');
 assert.notEqual(first.view,second.view);
 assert.notEqual((await desktop.call('test','d','run',{base:first.view,steps:[{op:'invoke',ref:'x'}]})).status,'verified');
 assert.equal(count(),0);
 desktop.stop();
 assert.equal((await desktop.call('test','e','inspect',{})).status,'refused');
});
test('missing target never falls back to the only visible window',async()=>{
 const {desktop,windows}=setup();windows.pop();
 assert.equal((await desktop.call('test','a','inspect',{window:'wrong'})).reason,'window_not_found');
 assert.equal((await desktop.call('test','b','inspect',{})).status,'observed');
});
