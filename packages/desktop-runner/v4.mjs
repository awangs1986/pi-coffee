import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {isAbsolute} from 'node:path';

// Optional target-local bridge. This intentionally exposes only one named
// window capture from v4; its frame is never used as an input coordinate.
export function v4Capture(path,handle){
  if(!isAbsolute(path))throw Error('COFFEE_DESKTOP_V4 must be an absolute path to server.ts');
  const worker=spawn('bun',['run',path],{windowsHide:true,stdio:['pipe','pipe','inherit'],
    env:{...process.env,COMPUTER_USE_PRO_TAKEOVER:'refuse',COMPUTER_USE_PRO_ENABLE_SCRIPTS:'0'}});
  const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();
  const close=()=>worker.kill();
  worker.on('error',close);worker.stdin.on('error',close);
  let initialized=false,sequence=1;
  async function send(method,params,id){
    worker.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    if(!id)return;
    for(;;){
      const line=await lines.next();
      if(line.done)throw Error('Capture helper exited');
      const m=JSON.parse(line.value);
      if(m.id!==id)continue;
      if(m.error||m.result?.isError)throw Error('Capture unavailable');
      return m.result;
    }
  }
  return {close,async read(signal,view='image'){
    signal.throwIfAborted();
    const timeout=setTimeout(close,8000);
    signal.addEventListener('abort',close,{once:true});
    try{
      if(!initialized){
        await send('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'coffee-desktop',version:'0.1.1'}},1);
        await send('notifications/initialized',{});
        initialized=true;
      }
      const output=await send('tools/call',{name:'capture_window_wgc',arguments:{window:handle,view,overlay:'none'}},++sequence);
      if(view==='ocr'){
        const text=output.content.filter(c=>c.type==='text'&&typeof c.text==='string').map(c=>c.text).join('\n');
        if(!text.trim())throw Error('OCR unavailable');
        return {text};
      }
      const image=output.content.find(c=>c.type==='image');
      if(!['image/jpeg','image/png'].includes(image?.mimeType))throw Error('Invalid window image');
      return {mimeType:image.mimeType,data:Buffer.from(image.data,'base64')};
    }finally{
      clearTimeout(timeout);signal.removeEventListener('abort',close);
    }
  }};
}
