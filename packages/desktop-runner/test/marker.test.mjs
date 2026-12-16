import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {shareMarker} from '../marker.mjs';
test('new marker per socket, empty and cleaned independently',async()=>{
 const root=await mkdtemp(join(tmpdir(),'coffee-route-'));
 try {
  const a=shareMarker(root),b=shareMarker(root);
  assert.notEqual(a.id,b.id);
  const path=join(root,'.coffee-desktop',a.id);
  assert.equal((await readFile(path)).length,0);
  a.close();a.close();
  await assert.rejects(readFile(path));
  assert.equal((await readFile(join(root,'.coffee-desktop',b.id))).length,0);
  b.close();
 }finally{await rm(root,{recursive:true,force:true});}
});
