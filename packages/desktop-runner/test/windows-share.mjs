// Test-only Windows process. The picker is replaced by the handle created by this fixture.
import {createInterface} from 'node:readline';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {Desktop} from '../desktop.mjs';
import {pair,serve} from '../connection.mjs';
import {powershell,windowsDriver} from '../windows.mjs';

const temp=await mkdtemp(join(tmpdir(),'coffee-test-window-'));
const file=join(temp,'window');
const input=createInterface({input:process.stdin});
// Explicit synthetic mode for non-interactive SSH. Never switch on failure.
const synthetic=process.argv[2]==='--synthetic';
function memoryForm(){
 let title='Before',sync=false,applied=false;
 return {
  async scan(){return {identity:'memory',controls:[
   {id:'title',role:'edit',name:'Title',value:title,actions:['set']},
   {id:'sync',role:'check',name:'Sync',value:sync,actions:['set']},
   {id:'apply',role:'button',name:'Apply',actions:['invoke']},
   {id:'result',role:'text',name:applied?'Applied':'Ready',actions:[]}
  ]};},
  async act(step,control){
   if(control.id==='title')title=step.value;
   if(control.id==='sync')sync=step.value;
   if(control.id==='apply')applied=title==='Edited'&&sync===true;
  },
  close(){}
 };
}
const fixture=synthetic?null:powershell('test/windows-fixture.ps1',['-OutputPath',file],{windowsHide:false});
let driver,connection;
const timer=setTimeout(()=>input.close(),90000);
try{
 for await(const line of input){
  if(line==='close')break;
  if(driver)throw Error('Already shared');
  const {url,code,fingerprint}=JSON.parse(line);
  const config=await pair({url,fingerprint,name:'WinForms fixture'},code);
  if(synthetic)driver=memoryForm();
  else{
   let handle;
   for(let i=0;i<80&&!handle;i++){await delay(100);handle=await readFile(file,'utf8').catch(()=>null);}
   if(!handle)throw Error('Fixture window unavailable');
   driver=windowsDriver(handle,()=>input.close());
  }
  const {identity}=await driver.scan();
  const desktop=new Desktop({driver,dir:temp,identity,maxAccess:'control'});
  connection=serve(config,desktop,'WinForms fixture',state=>console.log(state));
 }
}finally{
 clearTimeout(timer);
 input.close();connection?.close();driver?.close();fixture?.kill();
 await rm(temp,{recursive:true,force:true});
}
