// Browser-only cryptography. Compatible with v1, v2 and v3 stored ciphertext.
function buf2b64url(buf){
  let bin='';const bytes=new Uint8Array(buf);
  for(let i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function b64url2buf(s){
  const pad=(4-s.length%4)%4;
  const b64=s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat(pad);
  const bin=atob(b64);const bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return bytes.buffer;
}
function buf2b64(buf){
  let bin='';const bytes=new Uint8Array(buf);
  for(let i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);
  return btoa(bin);
}
function b642buf(s){
  const bin=atob(s);const bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return bytes.buffer;
}
async function genAesKey(){
  return crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt','decrypt']);
}
async function exportKeyB64url(key){
  return buf2b64url(await crypto.subtle.exportKey('raw',key));
}
async function importKeyB64url(str){
  return crypto.subtle.importKey('raw',b64url2buf(str),{name:'AES-GCM'},true,['encrypt','decrypt']);
}
// Every call generates its OWN fresh random IV — required for GCM safety.
// Reusing an IV under the same key across two different plaintexts (e.g.
// content + filename) breaks GCM's authentication guarantee entirely, so
// content/name/mimetype each get an independent IV, never shared.
async function encryptBuffer(key,arrayBuffer,aad){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,...(aad?{additionalData:aad}:{})},key,arrayBuffer);
  return{ciphertext,ivB64:buf2b64(iv)};
}
async function decryptBuffer(key,ciphertextBuf,ivB64,aad){
  const iv=new Uint8Array(b642buf(ivB64));
  return crypto.subtle.decrypt({name:'AES-GCM',iv,...(aad?{additionalData:aad}:{})},key,ciphertextBuf);
}
// ── Chunked encryption (format v2) ───────────────────────────────────────────
// A single AES-GCM call needs the WHOLE file as one buffer — so encrypting or
// decrypting a 50 MB file held the plaintext, the ciphertext and a Blob copy in
// memory at once (~150 MB), which crashes tabs on phones. Files over 1 MiB are now
// encrypted in 1 MiB records:   record = IV(12) | AES-GCM(chunk)  .
//  • every record has its own fresh random IV (the same rule as everything else here);
//  • the record's authenticated data binds its INDEX and a LAST-RECORD flag, so a
//    server (or anyone on the path) can't reorder, duplicate, drop or append records
//    without the tag check failing — truncating at a record boundary changes which
//    record is "last", so that fails too;
//  • memory stays at ~one chunk plus the output, and the browser can keep the Blob
//    parts off the JS heap.
// Small files (≤ 1 MiB) keep the original single-blob format (v1) — and every file
// already stored in v1 still decrypts, via decryptFileResponse() below.
const ENC_CHUNK_BYTES=1048576,ENC_RECORD_OVERHEAD=28; // 12-byte IV + 16-byte tag
const ENC_RECORD_BYTES=ENC_CHUNK_BYTES+ENC_RECORD_OVERHEAD;
function chunkAad(index,isLast,binding){
  const a=new Uint8Array(binding?40:8);a[0]=0x43;a[1]=0x58;a[2]=binding?0x33:0x32; // "CX2"
  a[3]=isLast?1:0;new DataView(a.buffer).setUint32(4,index);if(binding)a.set(binding,8);return a;
}
function encryptedSizeOf(plainBytes){ // what the server will receive for a plaintext of this size
  return plainBytes<=ENC_CHUNK_BYTES?plainBytes+16:plainBytes+ENC_RECORD_OVERHEAD*Math.ceil(plainBytes/ENC_CHUNK_BYTES);
}
async function encryptFileChunked(key,file,binding){
  const total=Math.max(1,Math.ceil(file.size/ENC_CHUNK_BYTES)),parts=[];
  for(let i=0;i<total;i++){
    const plain=await file.slice(i*ENC_CHUNK_BYTES,Math.min(file.size,(i+1)*ENC_CHUNK_BYTES)).arrayBuffer();
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:chunkAad(i,i===total-1,binding)},key,plain);
    parts.push(iv,ct);
  }
  return new Blob(parts,{type:'application/octet-stream'});
}
async function decryptChunkedBlob(key,blob,type,binding){
  const size=blob.size;
  if(size<ENC_RECORD_OVERHEAD||(size%ENC_RECORD_BYTES!==0&&size%ENC_RECORD_BYTES<ENC_RECORD_OVERHEAD))throw new Error('Malformed encrypted file');
  const total=Math.ceil(size/ENC_RECORD_BYTES),out=[];
  for(let i=0;i<total;i++){
    const rec=new Uint8Array(await blob.slice(i*ENC_RECORD_BYTES,Math.min(size,(i+1)*ENC_RECORD_BYTES)).arrayBuffer());
    out.push(await crypto.subtle.decrypt({name:'AES-GCM',iv:rec.subarray(0,12),additionalData:chunkAad(i,i===total-1,binding)},key,rec.subarray(12)));
  }
  return new Blob(out,{type:type||'application/octet-stream'});
}
// Consume ciphertext directly from the network. Hold a single record until
// the next byte (or EOF) tells us whether it is final. Never expose plaintext
// until every record, including the authenticated final flag, has verified.
async function decryptChunkedStream(key,body,type,binding){
  const reader=body.getReader(),record=new Uint8Array(ENC_RECORD_BYTES),out=[];
  let used=0,index=0,complete=false;
  const open=async(last)=>{
    if(used<ENC_RECORD_OVERHEAD)throw new Error('Malformed encrypted file');
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.subarray(0,12),additionalData:chunkAad(index,last,binding)},key,record.subarray(12,used));
    out.push(new Blob([plain]));index++;used=0;
  };
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      let offset=0;
      while(offset<value.byteLength){
        if(used===ENC_RECORD_BYTES)await open(false);
        const count=Math.min(ENC_RECORD_BYTES-used,value.byteLength-offset);
        record.set(value.subarray(offset,offset+count),used);used+=count;offset+=count;
      }
    }
    await open(true);
    complete=true;
    return new Blob(out,{type:type||'application/octet-stream'});
  }finally{
    if(!complete)try{await reader.cancel();}catch{/* preserve authentication error */}
    reader.releaseLock();
  }
}
// Decrypts a fetched ciphertext response into a plaintext Blob, whichever format
// the file was stored in (f.encVersion is 2 for chunked files, absent/1 for the rest).
async function decryptFileResponse(key,res,f,type){
  if(f.encVersion===2||f.encVersion===3){
    const binding=f.encVersion===3?await metadataBinding(f):undefined;
    if(res.body&&typeof res.body.getReader==='function')return decryptChunkedStream(key,res.body,type,binding);
    const cipher=res.blob?await res.blob():new Blob([await res.arrayBuffer()]);
    return decryptChunkedBlob(key,cipher,type,binding);
  }
  const plain=await decryptBuffer(key,await res.arrayBuffer(),f.encryptionIV);
  return new Blob([plain],{type:type||'application/octet-stream'});
}
async function encryptString(key,str,aad){
  const{ciphertext,ivB64}=await encryptBuffer(key,new TextEncoder().encode(str),aad);
  return{cipherB64:buf2b64(ciphertext),ivB64};
}
async function decryptString(key,cipherB64,ivB64,aad){
  const plain=await decryptBuffer(key,b642buf(cipherB64),ivB64,aad);
  return new TextDecoder().decode(plain);
}


// V3 binds each record to the exact encrypted metadata pair, and labels each
// metadata role with distinct authenticated data. Legacy v1/v2 remain readable.
function metadataRole(role){return new TextEncoder().encode('Cryptex v3 '+role);}
async function metadataBinding(f){
  const encoded=new TextEncoder().encode(JSON.stringify([f.encryptedName,f.encryptedNameIV,f.encryptedMimeType,f.encryptedMimeTypeIV]));
  return new Uint8Array(await crypto.subtle.digest('SHA-256',encoded));
}
async function decryptFileMetadata(key,f,role){
  return role==='name'
    ? decryptString(key,f.encryptedName,f.encryptedNameIV,f.encVersion===3?metadataRole('name'):undefined)
    : decryptString(key,f.encryptedMimeType,f.encryptedMimeTypeIV,f.encVersion===3?metadataRole('mime'):undefined);
}
function encryptedSizeV3(n){return n+ENC_RECORD_OVERHEAD*Math.max(1,Math.ceil(n/ENC_CHUNK_BYTES));}
