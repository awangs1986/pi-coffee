import assert from 'node:assert/strict';
import {Desktop} from '../desktop.mjs';
import {windowsDriver} from '../windows.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {spawn,execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
const output='fixture-'+randomUUID(),root=join(process.cwd(),output);
await mkdir(root);
const mode=process.argv[3]||'dx11-flip:normal,dx11-flip:bare,dx12:normal,dx12:bare';
let failed=false;
for(const spec of mode.split(',')){
 const [api,border]=spec.split(':');
 const name=api+'-'+border;
 const dir=join(root,name);
 await mkdir(dir);
 const child=spawn(join(process.cwd(),'DxHarness.exe'),[dir,api,border],{stdio:'ignore'});
 const text=name=>readFile(join(dir,name),'utf8').catch(()=>'');
 let driver;
 const row={name,api,border};
 const get=async()=>{
   for(let i=0;i<16;i++){
     const vals=(await text('status')).split(',');
     if(vals.length===9){
      const [n,down,up,rawDown,rawUp,prints,registered,fg]=vals.slice(1).map(Number);
      return {state:vals[0],n,down,up,rawDown,rawUp,prints,registered,fg};
     }
     await wait(30);
   }
   throw Error('No fixture status');
 };
 try{
   let handle='';
   for(let i=0;i<250&&!handle&&child.exitCode===null;i++){await wait(100);handle=await text('hwnd');}
   if(!handle)throw Error((await text('error'))||('No window '+child.exitCode));
   driver=windowsDriver(handle,undefined,{capture:process.argv[4]||'auto',game:true});
   const scan=await driver.scan();
   if(!scan.identity.startsWith(handle+'/'+child.pid+'/'))throw Error('window mismatch');
   const ui=new Desktop({driver,dir,identity:scan.identity,maxAccess:'control'});
   if(!ui.grant('local','control'))throw Error('grant failed');
   const inspect=async tag=>{
     const t=performance.now();
     const a=await ui.call('local',randomUUID(),'inspect',{image:true});
     row[tag]={v:a.visual,status:a.status,capture:a.capture,frame:!!a.frame,ms:Math.round(performance.now()-t),bytes:a.image?.data.length||0};
     if(a.image&&a.visual?.source!=='dxgi'&&process.env.COFFEE_TEST_SAVE_IMAGES==='1')await writeFile(join(dir,tag+'.jpg'),a.image.data);
     return a;
   };
   const press=async (a,tag)=>{
     const before=await get();
     const t=performance.now();
     const r=a.frame?await ui.call('local',randomUUID(),'run',{base:a.view,steps:[{op:'click',frame:a.frame,x:Math.floor(a.image.width/2),y:Math.floor(a.image.height/2)}]}):{status:'no_frame'};
     const ms=Math.round(performance.now()-t);
     await wait(225);
     const after=await get();
     row[tag]={status:r.status,reason:r.reason,sent:r.sentThrough,verified:r.verifiedThrough,ms,down:after.down-before.down,up:after.up-before.up,rawDown:after.rawDown-before.rawDown,rawUp:after.rawUp-before.rawUp,fg:before.fg};
   };
   row.background=await get();
   await writeFile(join(dir,'focus'),'1');await wait(400);
   if(!(await get()).fg){
    const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    row.activated=execFileSync(exe,['-NoProfile','-NonInteractive','-Command','(New-Object -ComObject WScript.Shell).AppActivate([int]'+child.pid+')'],{windowsHide:true,encoding:'utf8'}).trim();
    await wait(400);
   }
   row.first=await get();
   let a=await inspect('red');
   // Newly activated fullscreen windows may still be underneath the taskbar.
   // Wait for a valid observation only. Never retry input.
   for(let i=0;border==='full'&&!a.image&&i<4;i++){
     await wait(400);a=await inspect('red');
   }
   row.roles=a.controls?.map(c=>c.role);
   if(process.argv[4]==='dxgi'){
      if(border!=='full'){
        assert.equal(a.capture,'unavailable');
        assert.ok(!a.image&&!a.frame);
      }else{
        assert.ok(a.visual?.source==='dxgi'||(a.visual?.source==='wgc'&&a.visual.fallback==='display_timeout'),'no authorized capture');
        await writeFile(join(dir,'motion'),'1');await wait(400);
        const second=await inspect('motion');
        assert.ok(second.visual?.source==='dxgi'||(second.visual?.source==='wgc'&&['display_timeout','display_cooldown'].includes(second.visual.fallback)),'no second frame');
        assert.ok(second.visual.changed[2]>400&&!a.image.data.equals(second.image.data));
      }
      ui.stop();continue;
   }
   await press(a,'staticClick');
   await writeFile(join(dir,'blue'),'1');await wait(310);
   await inspect('blue');
   await writeFile(join(dir,'motion'),'1');await wait(240);
   const b=await inspect('motion');
   await wait(160);
   await press(b,'motionClick');
   await inspect('next');
   await writeFile(join(dir,'pause'),'1');await wait(300);
   const c=await inspect('paused');
   await press(c,'pausedClick');
   const last=await inspect('final');
   await writeFile(join(dir,'replace'),'1');await wait(280);
   await press(last,'replaced');
   assert.equal(row.replaced.status,'refused');
   assert.equal(row.replaced.down,0);
   const start=await ui.call('local',randomUUID(),'inspect',{});
   assert.ok(start.game,'no test game state');
   const move={op:'pulse',key:'D',durationMs:240,metric:'x',direction:1};
   const turn={...move,key:'Right',metric:'yaw'};
   const op=randomUUID(),args={base:start.view,steps:[move,turn]};
   const status=await ui.call('local',op,'run',args);
   row.game=status.game;row.initial=start.game;row.outcome=status.status;
   assert.equal(status.status,'verified',JSON.stringify(status));
   assert.ok(status.game.x>start.game.x&&status.game.yaw>start.game.yaw);
   assert.ok((await ui.call('local',op,'run',args)).replay);
   await writeFile(join(dir,'blank'),'1');await wait(250);
   const blank=await inspect('blank');
   assert.ok(!blank.frame&&!blank.image,'blank client was admitted '+JSON.stringify(row.blank));
   const work=ui.call('local',randomUUID(),'run',{base:blank.view,steps:[{...move,durationMs:750},turn]});
   // Wait for independent evidence of a held action before requesting cancellation.
   let started=false;
   for(let i=0;i<100;i++){
     if((await text('moves')).trim().split('\n').length>=5){started=true;break;}
     await wait(10);
   }
   ui.stop();
   const interrupted=await work;
   assert.ok(started,'pulse missing '+JSON.stringify({game:blank.game,interrupted}));
   assert.notEqual(interrupted.status,'verified');
   await wait(230);
   row.moves=(await text('moves')).trim().split('\n');
   assert.deepEqual(row.moves,['D','release','Right','release','D','release']);
   for(const code of ['staticClick','motionClick','pausedClick']){
     assert.equal(row[code].down,1);
     assert.equal(row[code].up,1);
   }
   row.end=await get();row.hits=(await text('hits')).trim().split('\n');
   ui.stop();
 }catch(e){row.error=e.message;failed=true;}
 finally{
   driver?.close();await writeFile(join(dir,'stop'),'1');
   for(let i=0;i<25&&child.exitCode===null;i++)await wait(60);
   if(child.exitCode===null)child.kill();
   row.exit=child.exitCode;
   if(await text('error'))row.appError=await text('error');
   console.log(JSON.stringify({name,error:row.error,read:row.red,animated:row.motion?.v,hits:row.hits,game:row.game,outcome:row.outcome,moves:row.moves,reject:row.replaced?.status,blank:row.blank?.capture}));await writeFile(join(dir,'result.json'),JSON.stringify(row));
 }
}
if(failed)process.exitCode=1;
