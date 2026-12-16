#!/usr/bin/env node
import {createInterface} from 'node:readline/promises';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {homedir,tmpdir,hostname} from 'node:os';
import {join} from 'node:path';
import {pair,serve} from './connection.mjs';
import {Desktop} from './desktop.mjs';
import {powershell,windowsDriver} from './windows.mjs';

const root=join(process.env.LOCALAPPDATA||homedir(),'.coffee-desktop');
const configFile=join(root,'device.json');

async function enroll(){
  const cli=createInterface({input:process.stdin,output:process.stdout});
  try{
    const url=(await cli.question('PI Coffee desktop server (wss://host:port): ')).trim();
    const fingerprint=(await cli.question('SHA-256 fingerprint from PI Coffee: ')).trim().toUpperCase();
    const code=(await cli.question('Single-use pairing code: ')).trim();
    const name=(await cli.question('Name for this computer ['+hostname()+']: ')).trim()||hostname();
    if(name.length>64||!code)throw Error('Invalid pairing details');
    const config=await pair({url,name,fingerprint},code);
    await writeFile(configFile,JSON.stringify(config),{mode:0o600,flag:'wx'});
    console.log('Paired. Run coffee-desktop to share a window.');
  }finally{cli.close();}
}

async function launch(){
  if(process.platform!=='win32')throw Error('The interactive window picker requires Windows.');
  const config=JSON.parse(await readFile(configFile,'utf8'));
  const dir=await mkdtemp(join(tmpdir(),'coffee-display-'));
  const state=join(dir,'status');
  await writeFile(state,'Starting');
  const picker=powershell('picker.ps1',['-StatePath',state]);
  let connection,driver,sidecar,closed=false;
  let writing=Promise.resolve();
  const close=()=>{
    if(closed)return;
    closed=true;connection?.close();driver?.close();sidecar?.close();picker.kill();
  };
  process.once('SIGINT',close);
  process.once('SIGTERM',close);
  picker.once('exit',close);
  picker.once('error',close);
  try{
    const lines=createInterface({input:picker.stdout});
    for await(const line of lines){
      const choice=JSON.parse(line);
      if(driver)throw Error('Duplicate window selection');
      driver=windowsDriver(choice.handle,close,{capture:choice.capture,game:choice.game});
      const current=await driver.scan();
      if(current.identity!==choice.identity)throw Error('The selected window has changed');
      if(process.env.COFFEE_DESKTOP_V4&&choice.capture==='auto'){
        const {v4Capture}=await import('./v4.mjs');
        sidecar=v4Capture(process.env.COFFEE_DESKTOP_V4,choice.handle);
        const read=async(signal,view)=>{
          const before=await driver.scan(signal);
          if(before.identity!==choice.identity)throw Error('Window changed');
          const image=await sidecar.read(signal,view);
          const after=await driver.scan(signal);
          if(after.identity!==choice.identity)throw Error('Window changed');
          return {...image,identity:after.identity,clickable:false};
        };
        driver.capture=signal=>read(signal,'image');
        driver.readText=signal=>read(signal,'ocr');
      }
      const desktop=new Desktop({driver,dir:root,identity:current.identity,maxAccess:choice.access});
      if(closed||picker.exitCode!==null)break;
      connection=serve(config,desktop,choice.title.replace(/[\x00-\x1f]/g,' ').slice(0,160),status=>{
        if(!closed)writing=writing.then(()=>writeFile(state,status)).catch(close);
      });
    }
  }finally{
    close();
    await writing;
    await rm(dir,{recursive:true,force:true});
  }
}

async function main(){
  const op=process.argv[2]||'start';
  if(op==='--help'||op==='-h'){
    console.log('coffee-desktop pair | start | forget\nPair once, select one window locally, stop with Ctrl+Alt+F9.');
    return;
  }
  await mkdir(root,{mode:0o700,recursive:true});
  if(op==='forget'){await rm(configFile,{force:true});console.log('Local pairing removed. Also forget this device in PI Coffee.');return;}
  if(op==='pair'){
    if(await readFile(configFile,'utf8').then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))throw Error('Already paired; use forget first.');
    await enroll();return;
  }
  if(op!=='start')throw Error('Use coffee-desktop --help');
  await launch();
}
main().catch(error=>{
  console.error(error.code==='ENOENT'?'Desktop files not found. Run coffee-desktop pair first.':error.message);
  process.exitCode=1;
});
