import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {join} from 'node:path';

export function powershell(script,args,options={}) {
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return spawn(exe,['-NoProfile','-NonInteractive',script==='windows.ps1'?'-MTA':'-STA','-ExecutionPolicy','RemoteSigned','-File',fileURLToPath(new URL(script,import.meta.url)),...args],
    {windowsHide:true,stdio:['pipe','pipe','inherit'],...options});
}

export function windowsDriver(handle,onExit,{capture="auto",game=false}={}){
  if(!/^[1-9][0-9]{0,15}$/.test(handle))throw Error('Select a window');
  const child=powershell('windows.ps1',['-Window',handle,'-CaptureMode',capture,...(game?['-Game']:[])]);
  if(onExit)child.once('close',onExit);
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  child.stdin.on('error',()=>child.kill());
  child.on('error',()=>child.kill());
  const close=()=>{child.stdin.end();child.kill();};
  let tail=Promise.resolve();
  function issue(command,signal){
    const next=tail.then(()=>exchange(command,signal));
    tail=next.catch(()=>{});
    return next;
  }
  async function exchange(command,signal){
    signal?.throwIfAborted();
    if(child.killed||child.exitCode!==null)throw Error('Window worker stopped');
    signal?.addEventListener('abort',close,{once:true});
    const timer=setTimeout(close,7000);
    try{
      child.stdin.write(JSON.stringify(command)+'\n');
      const {value}=await lines.next();
      if(!value)throw Error('Window worker disconnected');
      const data=JSON.parse(value);
      if(data.error)throw Object.assign(Error(data.error),{notSent:data.notSent===true});
      return data;
    }finally{
      signal?.removeEventListener('abort',close);
      clearTimeout(timer);
    }
  }
  return {
    reset(){if(!child.killed)void issue({method:'reset'}).catch(close);},
    game,
    async gameState(signal){return (await issue({method:'gameState'},signal)).game;},
    async pulse({key,durationMs},{epoch,seq,scene},signal,dispatched){
      // The application's own timer expires even if our process dies mid-request.
      signal.throwIfAborted();
      try{
        await issue({method:'pulse',epoch,seq,scene,key,durationMs},signal);
        dispatched?.();
        await wait(durationMs,undefined,{signal});
      }finally{
        await issue({method:'pulse',epoch,seq:seq+1,scene,key:'',durationMs:0});
      }
    },
    scan:signal=>issue({method:'scan'},signal),
    act:(step,control,signal)=>issue({method:'act',op:step.op,ref:control.id,name:control.name,value:step.value},signal),
    async capture(signal){
      const {image,...meta}=await issue({method:'capture'},signal);
      return {...meta,data:Buffer.from(image,'base64'),mimeType:'image/jpeg'};
    },
    click:({x,y},{seq},signal)=>issue({method:'click',x,y,seq},signal),
    close
  };
}
