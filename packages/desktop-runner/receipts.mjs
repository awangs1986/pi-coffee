import {createHash} from 'node:crypto';
import {mkdir,open,readFile,stat,readdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';

const ttl=24*60*60_000;
const hash=value=>createHash('sha256').update(value).digest('hex');

// Persist only digests and progress, never controls, input values or screenshots.
// Reserve an operation before its first action. A crash cannot turn into a replay.
export class Journal {
  #sweepAt=0;
  constructor(dir) {
    this.dir=join(dir,'receipts');
  }
  async lookup(grant,id,plan) {
    await mkdir(this.dir,{recursive:true,mode:0o700});
    const path=join(this.dir,hash(grant+'\0'+id));
    const digest=hash(JSON.stringify(plan));
    let row;
    try {
      row=JSON.parse(await readFile(path,'utf8'));
    } catch(e) {
      if(e.code!=='ENOENT')return {result:{status:'effect_unknown'}};
    }
    if(row)return {result:row.digest===digest?{status:row.status,verifiedThrough:row.verifiedThrough,replay:true}:{status:'refused',reason:'operation_id_conflict'}};
    const names=(await readdir(this.dir)).filter(name=>/^[0-9a-f]{64}$/.test(name));
    let count=names.length;
    const now=Date.now();
    if(now>=this.#sweepAt){
      for(const name of names){
        const file=join(this.dir,name);
        if(now-(await stat(file)).mtimeMs>ttl){await unlink(file);count--;}
      }
      this.#sweepAt=now+60000;
    }
    // Each receipt is <256 bytes; cap at 4096 filesystem blocks.
    if(count>=4096)return {result:{status:'refused',reason:'receipt_limit'}};
    let previous;
    const save=async(status,verifiedThrough)=>{
      const row=JSON.stringify({digest,status,verifiedThrough});
      if(row===previous)return;
      // The network loop must remain responsive even on slow disks. Callers
      // recheck cancellation and deadline after every durable reservation.
      const fd=await open(path,previous?'w':'wx',0o600);
      try{await fd.writeFile(row);await fd.sync();previous=row;}
      finally{await fd.close();}
    };
    // One durable reservation covers the entire validated batch. If we lose
    // power mid-plan, no prefix can be assumed safe to repeat. Only the final
    // receipt advances the durable verified count.
    await save('effect_unknown',0);
    return {save};
  }
}
