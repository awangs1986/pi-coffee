import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

export function powershell(script,args,options={}) {
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return spawn(exe,['-NoProfile','-NonInteractive',script==='windows.ps1'?'-MTA':'-STA','-ExecutionPolicy','RemoteSigned','-File',fileURLToPath(new URL(script,import.meta.url)),...args],
    {windowsHide:true,stdio:['pipe','pipe','inherit'],...options});
}

export function windowsDriver(handle,onExit){
  if(!/^[1-9][0-9]{0,15}$/.test(handle))throw Error('Select a window');
  const child=powershell('windows.ps1',['-Window',handle]);
  if(onExit)child.once('close',onExit);
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  child.stdin.on('error',()=>child.kill());
  child.on('error',()=>child.kill());
  const close=()=>{child.stdin.end();child.kill();};
  async function issue(command,signal){
    signal?.throwIfAborted();
    if(child.killed||child.exitCode!==null)throw Error('Window worker stopped');
    signal?.addEventListener('abort',close,{once:true});
    const timer=setTimeout(close,7000);
    try{
      child.stdin.write(JSON.stringify(command)+'\n');
      const {value}=await lines.next();
      if(!value)throw Error('Window worker disconnected');
      const data=JSON.parse(value);
      if(data.error)throw Error(data.error);
      return data;
    }finally{
      signal?.removeEventListener('abort',close);
      clearTimeout(timer);
    }
  }
  return {
    scan:signal=>issue({method:'scan'},signal),
    act:(step,control,signal)=>issue({method:'act',op:step.op,ref:control.id,name:control.name,value:step.value},signal),
    async capture(signal){
      const {image,...meta}=await issue({method:'capture'},signal);
      return {...meta,data:Buffer.from(image,'base64'),mimeType:'image/jpeg'};
    },
    click:({x,y},{digest,left,top,w,h},signal)=>issue({method:'click',x,y,digest,left,top,w,h},signal),
    close
  };
}
