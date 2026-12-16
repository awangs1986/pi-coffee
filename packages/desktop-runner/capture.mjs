/** The native driver alone owns coordinate validation and dispatch. An additional
 * image reader may supply evidence or OCR but cannot mint a native click frame. */
export class WindowCapture {
  #reader;
  constructor(driver,identity){this.driver=driver;this.identity=identity;}
  use(reader){
    if(reader!==null&&(reader?.version!==1||typeof reader.capture!=='function'||
      typeof reader.source!=='string'||!/^[a-z0-9_-]{1,32}$/i.test(reader.source)||
      ['readText','reset','close'].some(name=>reader[name]!==undefined&&typeof reader[name]!=='function')))throw Error('Unsupported capture adapter');
    if(reader===this.#reader)return;
    const old=this.#reader;
    this.#reader=reader;
    try{old?.close?.();}catch{/* The previous adapter is already detached. */}
  }
  reset(){
    try{this.#reader?.reset?.();}catch{this.use(null);}
  }
  get ocr(){return typeof (this.#reader??this.driver).readText==='function';}
  async read(signal,text=false){
    const reader=this.#reader??this.driver;
    const data=await (text?reader.readText?.(signal):reader.capture(signal));
    signal.throwIfAborted();
    if(!this.#reader)return data;
    const check=await this.driver.scan(signal);
    signal.throwIfAborted();
    if(check.identity!==this.identity||check.blocked||data?.identity!==this.identity)throw Error('Window changed');
    if(text)return {identity:this.identity,text:data.text};
    return {...data,source:reader.source,clickable:false};
  }
}

// Keep only the factory between grants. A helper has no reason to run for a
// controls-only task and must never keep state across two different grants.
export function externalReader(start,identity){
  let sidecar;
  const reset=()=>{const active=sidecar;sidecar=undefined;active?.close();};
  const read=async(signal,kind)=>{
    signal.throwIfAborted();
    const current=sidecar??=start();
    try{return {...await current.read(signal,kind),identity};}
    catch(error){if(sidecar===current)reset();throw error;}
  };
  return {version:1,source:'v4',capture:signal=>read(signal,'image'),
    readText:signal=>read(signal,'ocr'),reset,close:reset};
}
