import {writeFileSync} from 'node:fs';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {createInterface} from 'node:readline';
import {powershell,windowsDriver} from './windows.mjs';
import {OnDemand} from './on-demand.mjs';
import {serve} from './connection.mjs';

function windows(panel){
  return new Promise((resolve,reject)=>{
    const proc=powershell('windows-list.ps1',['-Panel',String(panel)]);
    const timer=setTimeout(()=>proc.kill(),6000);
    const chunks=[];
    proc.stdout.on('data',data=>chunks.push(data));
    proc.on('error',reject);
    proc.on('close',code=>{
      clearTimeout(timer);
      try{if(code!==0)throw Error();resolve(JSON.parse(Buffer.concat(chunks).toString()));}
      catch{reject(Error('Desktop unavailable'));}
    });
  });
}

export async function automatic(root,id){
  const stage=value=>{try{writeFileSync(join(root,'launch-status'),value);}catch{/* status is advisory */}};
  stage('loading');
  const config=JSON.parse(await readFile(join(root,'device.json'),'utf8'));
  if(process.platform!=='win32'||!id||config.id!==id)throw Error('Unexpected device');
  const dir=await mkdtemp(join(tmpdir(),'coffee-display-'));
  const state=join(dir,'status');
  await writeFile(state,'Waiting for a task');
  const panel=powershell('picker.ps1',['-StatePath',state,'-Automatic'],{stdio:['pipe','pipe','pipe']});
  stage('waiting_for_panel');
  let connection,closed=false;
  panel.stderr.on('data',()=>{if(!connection)stage('panel_error');});
  const close=()=>{if(!closed){closed=true;connection?.close();panel.kill();}};
  let timer=setTimeout(close,60000);
  const report=value=>{
    if(closed)return;
    stage(value==='disconnected'?'disconnected':'connected');
    if(value==='disconnected'){close();return;}
    if(value==="idle"||value==="ready"){clearTimeout(timer);timer=setTimeout(close,60000);}
    else if(value==='control'||value==='view')clearTimeout(timer);
    void writeFile(state,value).catch(close);
  };
  panel.once('error',close);
  panel.once('exit',close);
  try{
    for await(const line of createInterface({input:panel.stdout})){
      if(line.trim()==='hotkey_unavailable'){stage('hotkey_unavailable');break;}
      if(line.trim()!=='ready'){stage('unexpected_panel_output');continue;}
      if(connection||closed)break;
      stage('connecting');
      const desktop=new OnDemand({dir:root,list:()=>windows(panel.pid),open:row=>windowsDriver(row.handle),report});
      connection=serve(config,desktop,'PI Coffee · automatic',report,dirname(root));
    }
    if(!connection&&panel.exitCode!==null)stage('panel_exit_'+panel.exitCode);
  }finally{clearTimeout(timer);close();await rm(dir,{recursive:true,force:true});}
}
