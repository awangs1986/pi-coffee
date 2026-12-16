import {shareMarker} from './marker.mjs';
import {generateKeyPairSync} from 'node:crypto';
import WebSocket from 'ws';
import {request} from 'node:https';

function connect(config,path) {
  const url=new URL(config.url);
  if(url.protocol!=='wss:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Use wss://host:port');
  if(!/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(config.fingerprint))throw Error('Check the server fingerprint');
  url.pathname=path;
  // Pin the complete leaf certificate before sending the one-time code or sharing any data.
  const ws=new WebSocket(url,{handshakeTimeout:8000,followRedirects:false,maxPayload:65536,
    minVersion:'TLSv1.3',cert:config.cert,key:config.key,rejectUnauthorized:false,perMessageDeflate:false});
  let pinned=false;
  ws.on('upgrade',res=>{pinned=res.socket.getPeerCertificate().fingerprint256===config.fingerprint;});
  ws.on('error',()=>ws.terminate());
  ws.on('open',()=>{if(!pinned)ws.terminate();});
  return ws;
}
export async function pair(options,code) {
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1',
    privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const ws=connect(options,'/pair');
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>ws.terminate(),12000);
    ws.once('open',()=>{
      if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({v:2,code,name:options.name,publicKey}));
    });
    ws.once('message',data=>{
      try{
        const m=JSON.parse(data);
        if(m.type!=='paired'||!m.certificate)throw Error();
        resolve({url:options.url,name:options.name,fingerprint:options.fingerprint,id:m.id,cert:m.certificate,key:privateKey});
      }catch{reject(Error('Invalid response'));}
      ws.close();
    });
    ws.once('close',()=>{clearTimeout(timer);reject(Error('Pairing failed. Check code and server fingerprint.'));});
  });
}

async function upload(config,id,image,signal){
  return new Promise((resolve,reject)=>{
    const url=new URL('/evidence/'+id,config.url);
    url.protocol='https:';
    const req=request(url,{method:'POST',signal,key:config.key,cert:config.cert,minVersion:'TLSv1.3',
      agent:false,rejectUnauthorized:false,headers:{'content-type':image.mimeType,'content-length':image.data.length}},response=>{
      response.resume();
      if(response.statusCode===204)resolve();else reject(Error('Image refused'));
    });
    req.once('error',reject);
    req.setTimeout(5000,()=>req.destroy(Error('Timeout')));
    req.once('socket',socket=>socket.once('secureConnect',()=>{
      if(socket.getPeerCertificate().fingerprint256!==config.fingerprint){req.destroy(Error('Wrong server'));return;}
      req.end(image.data);
    }));
  });
}
function pack(result){
  const {image,...body}=result;
  for(const field of ['controls','changes']){
    const rows=body[field];
    if(!Array.isArray(rows))continue;
    const header={...body};
    delete header[field];
    let remaining=7900-Buffer.byteLength(JSON.stringify(header));
    for(let i=0;i<rows.length;i++){
      remaining-=Buffer.byteLength(JSON.stringify(rows[i]))+1;
      if(remaining>=0)continue;
      body[field]=rows.slice(0,i);body.truncated=true;
      if(field==='controls'&&i>0)body.nextOffset=body.offset+i;
      break;
    }
  }
  if(image)body.size={width:image.width,height:image.height};
  return body;
}

// One assistant instance, one selected window and one grant at a time.
// Reconnecting never resumes control. Old operations cannot send to the new socket.
export function serve(config,desktop,window,report=()=>{},profile=process.platform==='win32'?process.env.LOCALAPPDATA:undefined){
  let closed=false,ws,epoch,lease,retry,timer,silence,running,transfer,backoff=500;
  const send=message=>{
    if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({...message,epoch}));
  };
  function stop(){
    clearTimeout(timer);
    const grant=lease,issued=epoch;
    lease=undefined;
    desktop.stop();
    transfer?.abort();
    if(!grant)return;
    const confirm=()=>{
      if(issued!==epoch||closed)return;
      send({type:'stopped',grant});
      report('idle');
    };
    // A stop receipt means a new grant can actually be accepted. Pending
    // writes, uploads and local waits must have unwound before we send it.
    if(running){if(!closed)report('stopping');void running.then(confirm,confirm);}
    else confirm();
  }
  function renew(){clearTimeout(timer);timer=setTimeout(stop,15000);}
  function open(){
    if(closed)return;
    ws=connect(config,'/device');
    const alive=()=>{clearTimeout(silence);silence=setTimeout(()=>ws.terminate(),20000);};
    let marker;
    ws.once('open',()=>{
      alive();
      if(profile){
        try{marker=shareMarker(profile);}catch{report('standalone only');}
      }
      send({v:2,window,maxAccess:desktop.maxAccess,marker:marker?.id,receiptLookup:typeof desktop.receipt==='function'});
    });
    ws.on('ping',alive);
    ws.once('close',()=>{
      marker?.close();
      clearTimeout(silence);
      stop();epoch=undefined;
      if(!closed){
        report('disconnected');
        retry=setTimeout(open,backoff+Math.random()*250);
        backoff=Math.min(30000,backoff*2);
      }
    });
    ws.on('message',data=>{
      try{
        const m=JSON.parse(data);
        if(m.type==='ready'&&!epoch&&typeof m.epoch==='string'){
          epoch=m.epoch;backoff=500;report('ready');return;
        }
        if(!epoch||m.epoch!==epoch)return;
        if(m.type==='receipt'&&typeof desktop.receipt==='function'){
          // The old operation can be queried after reconnect. It never becomes an active grant.
          const issued=epoch;
          void desktop.receipt(m.previousGrant,m.id,m.digest).then(result=>{
            if(!closed&&issued===epoch)send({type:'receipt',query:m.query,id:m.id,result});
          }).catch(()=>{});
          return;
        }
        if(m.type==='grant'){
          if(lease||running||!desktop.grant(m.grant,m.access)){send({type:'stopped',grant:m.grant});return;}
          lease=m.grant;
          transfer=new AbortController();
          renew();send({type:'granted',grant:lease});report(m.access);
          return;
        }
        if(!lease||lease!==m.grant)return;
        if(m.type==='renew')renew();
        else if(m.type==='stop')stop();
        else if(m.type==='call'){
          if(running){stop();return;}
          const issued=epoch;
          running=desktop.call(m.grant,m.id,m.tool,m.args).then(async result=>{
            if(issued!==epoch||lease!==m.grant)return;
            if(result.image){
              try{await upload(config,m.id,result.image,transfer.signal);}
              catch{result.capture='unavailable';delete result.image;delete result.frame;}
            }
            if(issued===epoch&&lease===m.grant)send({type:'result',id:m.id,grant:m.grant,result:pack(result)});
          }).catch(()=>{if(issued===epoch&&lease===m.grant)stop();})
            .finally(()=>{running=undefined;});
        }
      }catch{ws.terminate();}
    });
  }
  open();
  return {stop,close(){if(closed)return;closed=true;clearTimeout(retry);clearTimeout(silence);stop();ws?.terminate();}};
}
