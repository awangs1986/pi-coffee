import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

// A connection-scoped presence check, never a credential or a reusable device ID.
export function shareMarker(local) {
  const dir=join(local,'.coffee-desktop'),id=randomUUID(),path=join(dir,id);
  mkdirSync(dir,{recursive:true,mode:0o700});
  writeFileSync(path,'',{flag:'wx',mode:0o600});
  let open=true;
  return {id,close(){
    if(!open)return;
    open=false;
    try{unlinkSync(path);}catch{/* A stale name cannot match another socket. */}
  }};
}
