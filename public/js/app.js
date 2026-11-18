// ═══════════════════════════════════════════════════════════════════════
// app.js — everything that makes the file/folder manager work: upload,
// search/filter/sort/view, rendering, modals, token access, toasts.
// App page only (app.html).
// ═══════════════════════════════════════════════════════════════════════
// BUG FIX 4: Use a relative URL so this works on localhost AND on Render/any deployment.
// Hardcoding http://localhost:3000 would break the moment you deploy.
const API='/api/files';
const FOLDERS_API='/api/folders';
let allFiles=[],curF='all',curS='newest',curV='grid',searchQ='';
let allFolders=[],curSection='files',curFolder=null,folderCtx=null,atfFileId=null,atfBulkIds=null,tokenModalFile=null,tokenModalFolder=null,folderSearchQ='';
let privRevealCtx={id:null,type:null}; // tracks which file/folder the privRevealModal is currently showing

// ── Icon set ─────────────────────────────────────────────────────────────
// Small inline SVGs standing in for every emoji glyph used to appear here.
// stroke="currentColor" so each one inherits the color of whatever text it
// sits in (toast, button, badge, etc) rather than needing its own styling
// at every call site. Sized via the shared .ico class in shared.css.
const ICONS={
  lock:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>',
  unlock:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>',
  key:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.8 12.2L20 3m0 0h-5m5 0v5m-8.7 3.3L15 8"/></svg>',
  link:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>',
  refresh:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0114.13-3.36L23 10M1 14l5.36 4.36A9 9 0 0020.49 15"/></svg>',
  download:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.88 18.09A5 5 0 0018 9h-1.26A8 8 0 103 16.29"/></svg>',
  extLink:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  check:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="8 12.5 10.8 15.5 16 9"/></svg>',
  arrowRight:'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
};

// ═══════════════════════════════════════════════════════════════════════
// End-to-end encryption — AES-256-GCM via the browser's native Web Crypto
// API. Every function below runs entirely client-side: a key is generated
// here, used here to encrypt, and the only place it ever travels is inside
// a URL *fragment* (#key=...) — fragments are never sent in HTTP requests
// by any browser, so this server, its logs, and Supabase never see it. That
// is the actual zero-knowledge guarantee, not just a claim: this backend is
// structurally unable to decrypt these files even if it wanted to.
//
// encKeyCache holds keys ONLY in memory for the current tab (never
// localStorage/cookies), so "Manage Sharing" can rebuild a full link after
// a token regen without re-prompting the user mid-session. It's intentionally
// gone on refresh — if the original share link is lost, the file is
// permanently unrecoverable. There is no reset path. That's the trade-off
// real zero-knowledge tools make, and we tell the user so in the UI.
// ═══════════════════════════════════════════════════════════════════════
const encKeyCache=new Map(); // fileId -> base64url AES key, this-tab-only
// The decryption key rides in the URL #fragment so it never reaches the server —
// but once the page has READ it, leaving it in the address bar parks the key in
// browser history (and in Chrome/Safari history sync), screenshots and
// "copy URL" shares. Called after the key has actually unlocked something; the
// in-memory cache keeps the item open for the rest of the session. (To pass a
// link on, use the Share panel — it rebuilds the full link, key included.)
function scrubKeyFromUrl(){
  try{if(/(^|[#&])key=/.test(window.location.hash))history.replaceState(null,'',window.location.pathname+window.location.search);}catch{}
}
let pendingDecryptKey=null;  // key parsed from location.hash on page load, if any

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
async function encryptBuffer(key,arrayBuffer){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,arrayBuffer);
  return{ciphertext,ivB64:buf2b64(iv)};
}
async function decryptBuffer(key,ciphertextBuf,ivB64){
  const iv=new Uint8Array(b642buf(ivB64));
  return crypto.subtle.decrypt({name:'AES-GCM',iv},key,ciphertextBuf);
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
function chunkAad(index,isLast){
  const a=new Uint8Array(8);a[0]=0x43;a[1]=0x58;a[2]=0x32; // "CX2"
  a[3]=isLast?1:0;new DataView(a.buffer).setUint32(4,index);return a;
}
function encryptedSizeOf(plainBytes){ // what the server will receive for a plaintext of this size
  return plainBytes<=ENC_CHUNK_BYTES?plainBytes+16:plainBytes+ENC_RECORD_OVERHEAD*Math.ceil(plainBytes/ENC_CHUNK_BYTES);
}
async function encryptFileChunked(key,file){
  const total=Math.max(1,Math.ceil(file.size/ENC_CHUNK_BYTES)),parts=[];
  for(let i=0;i<total;i++){
    const plain=await file.slice(i*ENC_CHUNK_BYTES,Math.min(file.size,(i+1)*ENC_CHUNK_BYTES)).arrayBuffer();
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:chunkAad(i,i===total-1)},key,plain);
    parts.push(iv,ct);
  }
  return new Blob(parts,{type:'application/octet-stream'});
}
async function decryptChunkedBlob(key,blob,type){
  const size=blob.size;
  if(size<ENC_RECORD_OVERHEAD||(size%ENC_RECORD_BYTES!==0&&size%ENC_RECORD_BYTES<ENC_RECORD_OVERHEAD))throw new Error('Malformed encrypted file');
  const total=Math.ceil(size/ENC_RECORD_BYTES),out=[];
  for(let i=0;i<total;i++){
    const rec=new Uint8Array(await blob.slice(i*ENC_RECORD_BYTES,Math.min(size,(i+1)*ENC_RECORD_BYTES)).arrayBuffer());
    out.push(await crypto.subtle.decrypt({name:'AES-GCM',iv:rec.subarray(0,12),additionalData:chunkAad(i,i===total-1)},key,rec.subarray(12)));
  }
  return new Blob(out,{type:type||'application/octet-stream'});
}
// Decrypts a fetched ciphertext response into a plaintext Blob, whichever format
// the file was stored in (f.encVersion is 2 for chunked files, absent/1 for the rest).
async function decryptFileResponse(key,res,f,type){
  if(f.encVersion===2){
    const cipher=res.blob?await res.blob():new Blob([await res.arrayBuffer()]);
    return decryptChunkedBlob(key,cipher,type);
  }
  const plain=await decryptBuffer(key,await res.arrayBuffer(),f.encryptionIV);
  return new Blob([plain],{type:type||'application/octet-stream'});
}
async function encryptString(key,str){
  const{ciphertext,ivB64}=await encryptBuffer(key,new TextEncoder().encode(str));
  return{cipherB64:buf2b64(ciphertext),ivB64};
}
async function decryptString(key,cipherB64,ivB64){
  const plain=await decryptBuffer(key,b642buf(cipherB64),ivB64);
  return new TextDecoder().decode(plain);
}

// ── Ownership keys ──────────────────────────────────────────────────────────
// Every item you create comes back with a random management key (the server only
// keeps its hash). It's what lets YOU — and nobody else — rename, delete or
// re-share a PUBLIC item. It lives in this browser's localStorage (like My Shares,
// it's a secret: anyone who can read it can manage those items) and is attached
// to mutating requests as an X-Manage-Key header, never in a URL.
const MANAGE_KEYS_LS='cv-manage-keys';
function loadManageKeys(){try{const o=JSON.parse(localStorage.getItem(MANAGE_KEYS_LS)||'{}');return o&&typeof o==='object'?o:{};}catch{return{};}}
function saveManageKey(id,key){
  if(!id||!key)return;
  try{
    const o=loadManageKeys();delete o[id];o[id]=key;
    const ids=Object.keys(o);while(ids.length>500)delete o[ids.shift()]; // oldest first
    localStorage.setItem(MANAGE_KEYS_LS,JSON.stringify(o));
  }catch{}
}
// One request can touch several items (a file AND the folder it's moving into or
// out of), so send the key of every item the request mentions.
function manageKeysForRequest(url,init){
  const store=loadManageKeys();
  const ids=new Set(url.split('?')[0].match(/[a-f0-9]{24}/g)||[]);
  try{const b=init&&typeof init.body==='string'?JSON.parse(init.body):null;if(b&&typeof b.fileId==='string')ids.add(b.fileId);}catch{}
  for(const id of [...ids]){const f=findKnownFile(id);if(f&&f.folderId)ids.add(String(f.folderId));}
  const keys=[];
  for(const id of ids){const k=store[id];if(k&&!keys.includes(k))keys.push(k);}
  return keys.slice(0,6);
}
// Share tokens are capabilities, and a URL is the worst place to keep one: it ends
// up in server/proxy access logs and browser history. Every fetch() the app makes
// therefore carries its token in a header (the server accepts both forms).
// What can't use a header — <a href> downloads, <img>/<video> sources, window.open —
// still has to put it in the URL, which is a limit of the browser, not of this code.
const TOKEN_PARAM_HEADERS={token:'X-Share-Token',sourceToken:'X-Source-Token',fileToken:'X-File-Token'};
function moveTokensToHeaders(url){
  const q=url.indexOf('?');if(q<0)return{url,headers:null};
  const params=new URLSearchParams(url.slice(q+1));const headers={};
  for(const[p,h]of Object.entries(TOKEN_PARAM_HEADERS)){if(params.has(p)){headers[h]=params.get(p);params.delete(p);}}
  if(!Object.keys(headers).length)return{url,headers:null};
  const rest=params.toString();
  return{url:rest?`${url.slice(0,q)}?${rest}`:url.slice(0,q),headers};
}
const _nativeFetch=window.fetch.bind(window);
window.fetch=function(input,init){
  try{
    if(typeof input==='string'&&/\/api\/(files|folders)(\/|$)/.test(input)){
      const method=String((init&&init.method)||'GET').toUpperCase();
      let extra={};
      const moved=moveTokensToHeaders(input);
      if(moved.headers){input=moved.url;extra={...moved.headers};}
      if(method!=='GET'&&method!=='HEAD'){
        const keys=manageKeysForRequest(input,init);
        if(keys.length)extra['X-Manage-Key']=keys.join(',');
      }
      if(Object.keys(extra).length)init={...(init||{}),headers:{...((init&&init.headers)||{}),...extra}};
    }
  }catch{ /* never let key/token lookup break a request */ }
  return _nativeFetch(input,init);
};

// Looks up a file object we already have somewhere in local state — the
// gallery, the folder currently open, a single-file token modal, or a
// shared folder opened via token — so download/preview calls can attach
// that file's own shareToken. Every file document includes shareToken
// regardless of visibility, so this is safe to do unconditionally: it's a
// no-op for public files and the actual access check for private ones.
function findKnownFile(id){
  return allFiles.find(f=>f._id===id)
    || (curFolder&&(curFolder.files||[]).find(f=>f._id===id))
    || (tokenModalFile&&tokenModalFile._id===id?tokenModalFile:null)
    || (tokenModalFolder&&(tokenModalFolder.files||[]).find(f=>f._id===id))
    || seenItems.get(id)
    || null;
}
// Registry of every token-bearing file/folder this tab has actually put on
// screen, kept as the LAST fallback for the finders above. Needed because
// private items live in none of the normal lists (allFiles/allFolders only
// ever hold public ones) — they exist only inside the token modal, and
// several flows (delete from the modal, delete a file inside an unlocked
// vault) close that modal BEFORE the request is sent, which used to leave
// nothing to read the token from and made those deletes 403.
const seenItems=new Map();
function rememberItem(item){if(item&&item._id&&item.shareToken)seenItems.set(item._id,item);}
function rememberItems(list){(list||[]).forEach(rememberItem);}
// Same idea as findKnownFile, but for folders: allFolders only ever holds
// PUBLIC folders (getAllFolders excludes private ones), so a private
// folder's shareToken has to come from wherever we're currently looking at
// it — the folder itself if we're inside it, or the token-access modal.
function findKnownFolder(id){
  return allFolders.find(f=>f._id===id)
    || (curFolder&&curFolder._id===id?curFolder:null)
    || (tokenModalFolder&&tokenModalFolder._id===id?tokenModalFolder:null)
    || seenItems.get(id)
    || null;
}
// When a file is moved OUT of a private folder, the server needs THAT
// folder's token too (separate from the destination's, which rides in
// ?token=) — otherwise anyone could pull a file out of a private folder just
// by knowing the file's id. No-op when the file isn't in a folder we hold a
// token for.
function withSourceToken(url,fileId){
  const f=findKnownFile(fileId);
  const src=f&&f.folderId?findKnownFolder(String(f.folderId)):null;
  return src&&src.shareToken?`${url}${url.includes('?')?'&':'?'}sourceToken=${encodeURIComponent(src.shareToken)}`:url;
}
function withFileToken(url,f){
  return f&&f.shareToken?`${url}${url.includes('?')?'&':'?'}token=${encodeURIComponent(f.shareToken)}`:url;
}
// Removing a file from a folder: ?token= belongs to the FOLDER, so a PRIVATE
// file's own token rides separately as ?fileToken= (public files need none).
function withFileTokenParam(url,fileId){
  const f=findKnownFile(fileId);
  return f&&f.visibility==='private'&&f.shareToken?`${url}${url.includes('?')?'&':'?'}fileToken=${encodeURIComponent(f.shareToken)}`:url;
}
// Which token unlocks a file's BYTES. Usually the file's own — but a public file
// inside a private folder, and any file inside a vault, are gated by the FOLDER's
// token (that's what makes revoking the folder's link actually revoke its files).
// A private, unencrypted file in a folder is still gated by its own token.
function fileReadToken(f,folderHint){
  if(!f)return null;
  if(f.folderId&&(f.encrypted||f.visibility!=='private')){
    const fo=folderHint||findKnownFolder(String(f.folderId));
    if(fo&&fo.visibility==='private'&&fo.shareToken)return fo.shareToken;
  }
  return f.shareToken||null;
}
function withReadToken(url,f,folderHint){
  const t=fileReadToken(f,folderHint);
  return t?`${url}${url.includes('?')?'&':'?'}token=${encodeURIComponent(t)}`:url;
}
// Private items no longer expose their storage URL — their bytes come through
// the token-checked /preview route instead. Public items keep the direct URL.
function mediaSrc(f){
  return f.fileUrl||f.cloudinaryUrl||withReadToken(`${API}/${f._id}/preview`,f);
}
// The private-reveal panel (privRevealCtx) always has the item's current
// token sitting right there on screen — reading it straight from the DOM is
// simpler and more reliably fresh than looking the item up in local state,
// especially right after regenerating it.
function privToken(){return document.getElementById('prm-token')?.textContent||'';}

// ── Search ─────────────────────────────────────────────────────────────────
// Debounced: without this, every single keystroke was tearing down and
// rebuilding the ENTIRE file grid from scratch (renderAll does c.innerHTML='';
// then re-creates every card, replaying its entrance animation) — the single
// biggest source of typing-lag in the app, especially on a large library or
// on mobile hardware. 180ms is short enough to still feel instant.
let searchDebounceT=null,folderSearchDebounceT=null;
document.getElementById('sInput').addEventListener('input',e=>{
  searchQ=e.target.value.trim();
  clearTimeout(searchDebounceT);
  searchDebounceT=setTimeout(renderAll,180);
});
document.getElementById('folderSearchInput').addEventListener('input',e=>{
  folderSearchQ=e.target.value.trim();
  clearTimeout(folderSearchDebounceT);
  folderSearchDebounceT=setTimeout(renderFolders,180);
});
document.getElementById('tInput').addEventListener('keydown',e=>{if(e.key==='Enter')accessByToken();});
document.getElementById('tokenModal').addEventListener('click',e=>{if(e.target===document.getElementById('tokenModal'))closeTokenModal();});
document.getElementById('privRevealModal').addEventListener('click',e=>{if(e.target===document.getElementById('privRevealModal'))document.getElementById('privRevealModal').classList.remove('open');});

// ── Filter ─────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(t=>t.addEventListener('click',()=>{
  document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));
  t.classList.add('active');curF=t.dataset.f;renderAll();
}));

// ── Sort ───────────────────────────────────────────────────────────────────
const sNames={newest:'Newest',oldest:'Oldest','name-az':'Name A→Z','name-za':'Name Z→A','size-desc':'Largest','size-asc':'Smallest'};
document.getElementById('sortBtn').addEventListener('click',e=>{e.stopPropagation();document.getElementById('sortMenu').classList.toggle('open');});
document.addEventListener('click',()=>document.getElementById('sortMenu').classList.remove('open'));
document.querySelectorAll('.sopt').forEach(o=>o.addEventListener('click',e=>{
  e.stopPropagation();
  document.querySelectorAll('.sopt').forEach(x=>x.classList.remove('active'));
  o.classList.add('active');curS=o.dataset.s;
  document.getElementById('sortLbl').textContent=sNames[curS];
  document.getElementById('sortMenu').classList.remove('open');renderAll();
}));

// ── View ───────────────────────────────────────────────────────────────────
document.querySelectorAll('.vtab').forEach(v=>v.addEventListener('click',()=>{
  document.querySelectorAll('.vtab').forEach(x=>x.classList.remove('active'));
  v.classList.add('active');curV=v.dataset.v;
  // Preserve select-mode across a grid/list switch — className= replaces
  // the whole class list, so it'd otherwise silently drop out of select
  // mode (and leave the toolbar/checkboxes out of sync) every time.
  document.getElementById('fc').className=(curV==='grid'?'grid':'list')+(selectMode?' select-mode':'');renderAll();
}));

// ── Upload ─────────────────────────────────────────────────────────────────
const fInput=document.getElementById('fInput'),uzone=document.getElementById('uzone'),pickBtn=document.getElementById('pickBtn');
const fInputDefaultAccept=fInput.getAttribute('accept');
// Encrypted mode accepts any file type (see doUpload below for why) — so the
// native picker's type filter is relaxed to match while the toggle is on,
// otherwise "Choose Files" would silently hide files drag-and-drop can
// already accept, which would be a confusing inconsistency.
document.getElementById('encToggle')?.addEventListener('change',e=>{
  if(e.target.checked)fInput.removeAttribute('accept');
  else fInput.setAttribute('accept',fInputDefaultAccept);
  refreshVaultSelect();
  document.getElementById('vaultSelectWrap').style.display=e.target.checked?'block':'none';
});
// Populated with encrypted folders we actually hold the key for this
// session (encKeyCache) — a vault we don't have the key to can't be
// uploaded into anyway, so it's never worth listing.
function refreshVaultSelect(){
  const sel=document.getElementById('vaultSelect');
  const current=sel.value;
  // Vaults are private, so the PUBLIC folder list (allFolders) reloads without them;
  // anything we hold a key for is still resolvable from the known-items registry.
  const vaults=[...encKeyCache.keys()].map(id=>findKnownFolder(id)).filter(f=>f&&f.encrypted);
  sel.innerHTML='<option value="">Standalone (its own key)</option>'+vaults.map(f=>`<option value="${f._id}">${escH(f.name)}</option>`).join('');
  if(vaults.some(f=>f._id===current))sel.value=current;
}

// ── First-time celebration ───────────────────────────────────────────────────
// A small confetti burst, reserved for the very FIRST successful upload and
// the very FIRST link added (tracked via localStorage) — not every action,
// since that would get old fast and stop feeling like anything. Lightweight,
// no canvas/library: a handful of absolutely-positioned divs animated with
// plain CSS. Respects reduced-motion by simply not firing.
function celebrate(originEl){
  if(!originEl)return;
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const rect=originEl.getBoundingClientRect();
  const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
  const colors=['#8B7DFF','#B78BFF','#4ADE80','#F0C040','#60A0F0','#F0529E'];
  for(let i=0;i<18;i++){
    const p=document.createElement('div');
    p.className='confetti-piece';
    const angle=Math.random()*Math.PI*2;
    const dist=50+Math.random()*90;
    p.style.setProperty('--tx',(Math.cos(angle)*dist)+'px');
    p.style.setProperty('--ty',(Math.sin(angle)*dist-50)+'px'); // biased upward
    p.style.setProperty('--rot',(Math.random()*360)+'deg');
    p.style.background=colors[i%colors.length];
    p.style.left=cx+'px';p.style.top=cy+'px';
    document.body.appendChild(p);
    setTimeout(()=>p.remove(),900);
  }
}
function celebrateIfFirstTime(key,originEl){
  if(localStorage.getItem(key))return;
  localStorage.setItem(key,'1');
  celebrate(originEl);
}
pickBtn.addEventListener('click',e=>{e.stopPropagation();fInput.click();});
uzone.addEventListener('click',e=>{if(!e.target.closest('#pickBtn'))fInput.click();});
fInput.addEventListener('change',()=>{[...fInput.files].forEach(doUpload);fInput.value='';});
document.addEventListener('dragover',e=>e.preventDefault());
uzone.addEventListener('dragenter',e=>{e.preventDefault();uzone.classList.add('drag-over');});
uzone.addEventListener('dragover',e=>e.preventDefault());
uzone.addEventListener('dragleave',e=>{if(!uzone.contains(e.relatedTarget))uzone.classList.remove('drag-over');});
uzone.addEventListener('drop',e=>{e.preventDefault();uzone.classList.remove('drag-over');[...e.dataTransfer.files].forEach(doUpload);});

function getLimit(m){return 50;} // flat 50MB cap for every file type
// (How much larger the ciphertext is than the plaintext: see encryptedSizeOf().)
const ALLOWED=['image/jpeg','image/png','image/gif','image/webp','video/mp4','video/webm','video/ogg','video/quicktime','video/x-msvideo','application/pdf','application/zip','application/x-zip-compressed','text/plain','text/csv','application/xml','text/xml','application/msword','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation','text/x-python','application/x-ipynb+json','text/javascript','text/jsx','text/typescript','text/tsx','application/json','text/markdown','text/x-java','text/x-c','text/x-c++','text/x-c-header','text/x-c++-header','text/css','text/html','application/sql','text/yaml','application/x-sh'];

// Most OSes have no registered MIME type for these extensions, so
// file.type is often just an empty string for them — same reason the
// backend can't trust the raw browser-reported type either (see
// CODE_EXT_TO_MIME in controllers/fileUpload.js, which this mirrors).
const CODE_EXT_TO_MIME={
  '.py':'text/x-python','.ipynb':'application/x-ipynb+json',
  '.js':'text/javascript','.jsx':'text/jsx','.ts':'text/typescript','.tsx':'text/tsx',
  '.json':'application/json','.md':'text/markdown',
  '.java':'text/x-java','.c':'text/x-c','.cpp':'text/x-c++','.h':'text/x-c-header','.hpp':'text/x-c++-header',
  '.css':'text/css','.html':'text/html','.sql':'application/sql','.yml':'text/yaml','.yaml':'text/yaml','.sh':'application/x-sh',
};
// Re-wraps a File with a corrected .type when its extension is a known code
// file — File.type is read-only, so this constructs a new File rather than
// mutating the original. No-op (returns the same file) for everything else.
function normalizeCodeFileType(file){
  const dot=file.name.lastIndexOf('.');
  const ext=dot>0?file.name.slice(dot).toLowerCase():'';
  const canonical=CODE_EXT_TO_MIME[ext];
  if(!canonical||file.type===canonical)return file;
  return new File([file],file.name,{type:canonical});
}
let queue=[],busy=false,batchTotal=0;
// Snapshotted per-file at drop/pick time, not read again later — so toggling
// the switch mid-batch never changes files already queued.
function doUpload(f){
  f=normalizeCodeFileType(f);
  const encrypt=document.getElementById('encToggle')?.checked||false;
  const vaultFolderId=encrypt?(document.getElementById('vaultSelect')?.value||null):null;
  // The MIME allowlist exists so unencrypted content can be verified against
  // its claimed type server-side (see verifyMagicBytes in the backend). An
  // encrypted upload is opaque ciphertext by definition — the server can't
  // inspect it either way — so that restriction has nothing left to protect
  // once encryption is on, and encrypted mode can accept any file type.
  if(!encrypt&&!ALLOWED.includes(f.type))return toast(`"${f.type}" not supported`,'error');
  if((encrypt?encryptedSizeOf(f.size):f.size)>getLimit(f.type)*1024*1024)return toast(`${f.name} exceeds ${getLimit(f.type)}MB`,'error');
  if(!queue.length&&!busy)batchTotal=0; // starting a fresh batch
  queue.push({file:f,encrypt,vaultFolderId});batchTotal++;proc();
}
function proc(){
  if(busy||!queue.length)return;
  busy=true;const item=queue.shift();const f=item.file;
  const pos=batchTotal-queue.length; // 1-indexed position of this file within the batch
  const pw=document.getElementById('prog'),pf=document.getElementById('pFill'),pn=document.getElementById('pName'),pp=document.getElementById('pPct'),ptr=pw.querySelector('.prog-track');
  pn.textContent=batchTotal>1?`${f.name} · ${pos} of ${batchTotal}`:f.name;
  pf.classList.remove('success');pf.style.width='0%';pp.textContent='0%';pw.classList.add('show');uzone.classList.add('busy');

  if(item.encrypt){uploadEncrypted(f,pos,{pw,pf,pn,pp,ptr},item.vaultFolderId);return;}

  const fd=new FormData();fd.append('file',f);
  const xhr=new XMLHttpRequest();
  xhr.upload.onprogress=e=>{if(e.lengthComputable){const p=Math.round(e.loaded/e.total*100);pf.style.width=p+'%';pp.textContent=p+'%';}};
  xhr.onload=()=>{
    busy=false;
    if(xhr.status===201){
      try{const d=JSON.parse(xhr.responseText);saveManageKey(d.file&&d.file._id,d.manageKey);}catch{}
      pf.style.width='100%';pp.textContent='100%';toast(`${f.name} uploaded!`,'success');
      celebrateIfFirstTime('cv-first-upload',uzone);
      const isLast=queue.length===0;
      if(isLast){pf.classList.add('success');pp.innerHTML=ICONS.check+' Done';ptr.classList.add('pop');}
      setTimeout(()=>{if(!busy){pw.classList.remove('show');uzone.classList.remove('busy');pf.classList.remove('success');ptr.classList.remove('pop');}loadFiles();proc();},isLast?1000:750); // `busy`: a file dropped during this delay already started — keep ITS progress bar
    }
    else{let m='Upload failed';try{m=JSON.parse(xhr.responseText).message||m;}catch{}toast(m,'error');pw.classList.remove('show');uzone.classList.remove('busy');proc();}
  };
  xhr.onerror=()=>{busy=false;toast('Server unreachable','error');pw.classList.remove('show');uzone.classList.remove('busy');proc();};
  xhr.open('POST',`${API}/upload`);xhr.send(fd);
}

// ── Encrypted upload ─────────────────────────────────────────────────────
// Encrypts entirely in the browser, THEN uploads the ciphertext — the server
// never sees the plaintext bytes, name, or MIME type of this file. See the
// crypto helpers above and controllers/fileUpload.js for the matching
// server-side contract (which skips content verification here on purpose,
// since it structurally cannot inspect ciphertext).
async function uploadEncrypted(f,pos,ui,vaultFolderId){
  const{pw,pf,pn,pp,ptr}=ui;
  try{
    // Uploads into a vault must present that vault's token (the server rejects
    // anything else) — look it up before spending time encrypting.
    const vaultItem=vaultFolderId?findKnownFolder(vaultFolderId):null;
    if(vaultFolderId&&!(vaultItem&&vaultItem.shareToken)){
      busy=false;toast('This vault\'s link token isn\'t available — reopen the vault from its link, then retry','error');
      pw.classList.remove('show');uzone.classList.remove('busy');proc();return;
    }
    pn.textContent=batchTotal>1?`Encrypting ${f.name} · ${pos} of ${batchTotal}…`:`Encrypting ${f.name}…`;
    pp.textContent='';
    // Into a vault: reuse that vault's ONE shared key (cached at creation
    // time) so every file inside decrypts under the same link. Standalone:
    // generate a fresh key just for this file, same as before.
    const vaultKeyStr=vaultFolderId?encKeyCache.get(vaultFolderId):null;
    const key=vaultKeyStr?await importKeyB64url(vaultKeyStr):await genAesKey();
    // Over 1 MiB → chunked (v2): the file is read and encrypted one record at a time.
    // Small files keep the single-blob (v1) format.
    let cipherBlob,ivB64=null;
    const chunked=f.size>ENC_CHUNK_BYTES;
    if(chunked)cipherBlob=await encryptFileChunked(key,f);
    else{const r=await encryptBuffer(key,await f.arrayBuffer());cipherBlob=new Blob([r.ciphertext],{type:'application/octet-stream'});ivB64=r.ivB64;}
    const{cipherB64:encryptedName,ivB64:encryptedNameIV}=await encryptString(key,f.name);
    const{cipherB64:encryptedMimeType,ivB64:encryptedMimeTypeIV}=await encryptString(key,f.type||'application/octet-stream');

    pn.textContent=batchTotal>1?`Uploading ${f.name} · ${pos} of ${batchTotal}…`:`Uploading ${f.name}…`;
    const fd=new FormData();
    // Non-file fields are appended BEFORE the file — multer parses multipart
    // fields in stream order, and the controller needs these already parsed
    // into req.body by the time it validates the file part.
    fd.append('encrypted','true');
    if(chunked)fd.append('encVersion','2');else fd.append('iv',ivB64);
    fd.append('encryptedName',encryptedName);
    fd.append('encryptedNameIV',encryptedNameIV);
    fd.append('encryptedMimeType',encryptedMimeType);
    fd.append('encryptedMimeTypeIV',encryptedMimeTypeIV);
    if(vaultFolderId)fd.append('vaultFolderId',vaultFolderId);
    fd.append('file',cipherBlob,'encrypted.bin');

    const xhr=new XMLHttpRequest();
    xhr.upload.onprogress=e=>{if(e.lengthComputable){const p=Math.round(e.loaded/e.total*100);pf.style.width=p+'%';pp.textContent=p+'%';}};
    xhr.onload=async()=>{
      busy=false;
      if(xhr.status===201){
        let data={};try{data=JSON.parse(xhr.responseText);}catch{}
        const file=data.file;
        saveManageKey(file?._id,data.manageKey);
        if(file?._id&&!vaultKeyStr)encKeyCache.set(file._id,await exportKeyB64url(key));
        pf.style.width='100%';pp.textContent='100%';
        const isLast=queue.length===0;
        if(isLast){pf.classList.add('success');pp.innerHTML=ICONS.check+' Done';ptr.classList.add('pop');}
        setTimeout(()=>{if(!busy){pw.classList.remove('show');uzone.classList.remove('busy');pf.classList.remove('success');ptr.classList.remove('pop');}loadFiles();proc();},isLast?1000:750); // `busy`: a file dropped during this delay already started — keep ITS progress bar
        celebrateIfFirstTime('cv-first-upload',uzone);
        if(vaultFolderId){
          // The vault's own link (shown once, at creation) is what matters
          // here — a fresh per-file reveal would just be noise since it'd
          // show the exact same link/key every time.
          const vault=allFolders.find(x=>x._id===vaultFolderId);
          toast(`${f.name} added to ${vault?'"'+vault.name+'"':'vault'} ${ICONS.lock}`,'success');
        }else{
          toast(`${f.name} encrypted & uploaded ${ICONS.lock}`,'success');
          if(file)openEncryptedRevealModal(file);
        }
      }else{
        let m='Upload failed';try{m=JSON.parse(xhr.responseText).message||m;}catch{}
        toast(m,'error');pw.classList.remove('show');uzone.classList.remove('busy');proc();
      }
    };
    xhr.onerror=()=>{busy=false;toast('Server unreachable','error');pw.classList.remove('show');uzone.classList.remove('busy');proc();};
    xhr.open('POST',`${API}/upload`);
    if(vaultItem&&vaultItem.shareToken)xhr.setRequestHeader('X-Share-Token',vaultItem.shareToken);
    xhr.send(fd);
  }catch(err){
    busy=false;
    toast('Encryption failed: '+(err.message||'unknown error'),'error');
    pw.classList.remove('show');uzone.classList.remove('busy');proc();
  }
}
// Shown right after an encrypted upload finishes — reuses the same
// "now private" reveal modal, but the copyable link MUST include the key
// (see copyPrivLink below), since a token alone can't decrypt anything.
function openEncryptedRevealModal(file){
  rememberItem(file);
  // Deliberately NOT the real filename and NOT the key: the name of an
  // encrypted file only exists as ciphertext on the server, and the key must
  // only ever live in the share link itself. Writing either into
  // localStorage would quietly undo the zero-knowledge design.
  saveShare({id:file._id,type:'file',name:'Encrypted file',token:file.shareToken,encrypted:true});
  privRevealCtx={id:file._id,type:'file',encrypted:true};
  document.getElementById('prm-title').innerHTML='Encrypted & Uploaded '+ICONS.lock+ICONS.key;
  document.getElementById('prm-sub').textContent="This file is end-to-end encrypted — save the link below now. If it's lost, the file can't be recovered — we have no way to reset it.";
  document.getElementById('prm-token').textContent=file.shareToken||'';
  document.getElementById('prm-expiry-status').textContent='Never';
  resetPrivRevealExtras(null,0);
  document.getElementById('privRevealModal').classList.add('open');
  copyPrivLink(); // auto-copy the full link (token + key) immediately, same convenience as the plain-private flow
}

// ── Add Link ─────────────────────────────────────────────────────────────────
// Fetching the preview (title/image) server-side takes a couple seconds, so
// this gives clear "in progress" feedback rather than leaving the button
// looking clickable while a request is in flight.
async function addLink(){
  const input=document.getElementById('linkInput'),btn=document.getElementById('linkAddBtn');
  const url=input.value.trim();
  if(!url)return;
  let parsed;
  try{parsed=new URL(url);}catch{return toast('That doesn\'t look like a valid URL','error');}
  if(!['http:','https:'].includes(parsed.protocol))return toast('Only http and https links are supported','error');

  const origLabel=btn.innerHTML;
  btn.disabled=true;input.disabled=true;
  btn.innerHTML='<svg viewBox="0 0 24 24" style="animation:spin .8s linear infinite"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>Adding…';
  try{
    const res=await fetch(`${API}/link`,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({url:parsed.toString()}),
    });
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.message||'Could not add that link');
    saveManageKey(data.file&&data.file._id,data.manageKey);
    toast('Link added!','success');
    celebrateIfFirstTime('cv-first-link',document.getElementById('linkAddBtn'));
    input.value='';
    loadFiles();
  }catch(err){
    toast(err.message||'Could not add that link','error');
  }finally{
    btn.disabled=false;input.disabled=false;btn.innerHTML=origLabel;
  }
}
document.getElementById('linkAddBtn').addEventListener('click',addLink);
document.getElementById('linkInput').addEventListener('keydown',e=>{if(e.key==='Enter')addLink();});

// ── Paste to create a file ──────────────────────────────────────────────────
// Paste plain text anywhere on the page (not focused in a text field) and it
// becomes a .txt file — handy for sharing a snippet or note without saving
// it to disk first. Pasting an actual file (e.g. a copied screenshot) works
// the same way and uploads it directly. Both route through the normal
// doUpload() queue, so validation/progress/batch-counter all apply for free.
document.addEventListener('paste',(e)=>{
  const tag=e.target.tagName;
  if(tag==='INPUT'||tag==='TEXTAREA'||e.target.isContentEditable)return;
  const cd=e.clipboardData;
  if(!cd)return;

  if(cd.files&&cd.files.length>0){
    e.preventDefault();
    [...cd.files].forEach(doUpload);
    return;
  }

  const text=cd.getData('text/plain');
  if(text&&text.trim()){
    e.preventDefault();
    const d=new Date();
    const stamp=d.toLocaleDateString('en',{month:'short',day:'numeric'})+' '+d.toLocaleTimeString('en',{hour:'numeric',minute:'2-digit'});
    doUpload(new File([text],`Pasted text — ${stamp}.txt`,{type:'text/plain'}));
  }
});

// ── Load ───────────────────────────────────────────────────────────────────
async function loadFiles(){
  const btn=document.getElementById('rfBtn');btn.classList.add('spin');
  try{
    const res=await fetch(API);if(!res.ok)throw new Error();
    const data=await res.json();allFiles=data.files||[];
    if(data.truncated)toast(`Showing the newest ${allFiles.length} files`,'info');
    renderAll();
    document.getElementById('badge').textContent=`${allFiles.length} file${allFiles.length!==1?'s':''}`;
  }catch{toast('Cannot reach server','error');}
  finally{btn.classList.remove('spin');}
}
function getDisplay(){
  // Never render private files in the gallery — they only exist in allFiles
  // temporarily for preview/download after a makeFilePublic call.
  let f=[...allFiles].filter(x=>(x.visibility||'public')!=='private');
  if(curF==='image')f=f.filter(x=>x.fileType?.startsWith('image/'));
  else if(curF==='video')f=f.filter(x=>x.fileType?.startsWith('video/'));
  else if(curF==='pdf')f=f.filter(x=>x.fileType==='application/pdf');
  else if(curF==='zip')f=f.filter(x=>x.fileType?.includes('zip'));
  else if(curF==='doc')f=f.filter(x=>isDoc(x.fileType)||isSheet(x.fileType)||isSlide(x.fileType));
  else if(curF==='code')f=f.filter(x=>isCode(x.fileType));
  else if(curF==='link')f=f.filter(x=>x.fileType==='text/x-url');
  if(searchQ){const q=searchQ.toLowerCase();f=f.filter(x=>x.originalName.toLowerCase().includes(q));}
  switch(curS){
    case 'newest':f.sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt));break;
    case 'oldest':f.sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt));break;
    case 'name-az':f.sort((a,b)=>a.originalName.localeCompare(b.originalName));break;
    case 'name-za':f.sort((a,b)=>b.originalName.localeCompare(a.originalName));break;
    case 'size-desc':f.sort((a,b)=>(b.fileSize||0)-(a.fileSize||0));break;
    case 'size-asc':f.sort((a,b)=>(a.fileSize||0)-(b.fileSize||0));break;
  }
  return f;
}
function renderAll(){
  const files=getDisplay();
  document.getElementById('reslbl').textContent=(searchQ||curF!=='all')?`${files.length} result${files.length!==1?'s':''}` :'';
  const c=document.getElementById('fc');
  if(!files.length){c.innerHTML=`<div class="empty"><div class="eico"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15v4c0 1.1.9 2 2 2h14a2 2 0 002-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div><h3>${searchQ?'No results':'Nothing here yet'}</h3><p>${searchQ?'Try a different search term':'Upload your first file above'}</p></div>`;return;}
  // Render in batches. The gallery can hold up to 1,000 items; building 1,000 cards
  // (each with an image/video element) up front is what made the page janky on a
  // phone. The full list stays in memory — search, filters and counts still see
  // everything — only the DOM is built a batch at a time.
  const sig=[searchQ,curF,curS,curV].join('|');
  if(sig!==gallerySig){gallerySig=sig;galleryLimit=GALLERY_BATCH;}
  c.innerHTML='';
  files.slice(0,galleryLimit).forEach((f,i)=>c.appendChild(curV==='grid'?mkGrid(f,i):mkList(f,i)));
  if(files.length>galleryLimit)c.appendChild(mkShowMore(files.length-galleryLimit));
}
const GALLERY_BATCH=60;let galleryLimit=GALLERY_BATCH,gallerySig='';
function mkShowMore(remaining){
  const d=document.createElement('div');d.id='showMoreWrap';d.className='show-more-wrap';
  d.innerHTML=`<button class="show-more-btn" type="button" onclick="showMoreFiles()">Show ${Math.min(remaining,GALLERY_BATCH)} more <span>(${remaining} remaining)</span></button>`;
  return d;
}
function showMoreFiles(){
  const files=getDisplay(),c=document.getElementById('fc'),from=galleryLimit;
  galleryLimit+=GALLERY_BATCH;
  document.getElementById('showMoreWrap')?.remove();
  files.slice(from,galleryLimit).forEach((f,i)=>c.appendChild(curV==='grid'?mkGrid(f,i):mkList(f,i)));
  if(files.length>galleryLimit)c.appendChild(mkShowMore(files.length-galleryLimit));
}

// ── Helpers ────────────────────────────────────────────────────────────────
const isImg=m=>m?.startsWith('image/');
const isVid=m=>m?.startsWith('video/');
const isPdf=m=>m==='application/pdf';
const isZip=m=>m?.includes('zip');
const isDoc=m=>m==='text/plain'||m==='application/xml'||m==='text/xml'||m==='application/msword'||m==='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const isSheet=m=>m==='text/csv'||m==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const isSlide=m=>m==='application/vnd.ms-powerpoint'||m==='application/vnd.openxmlformats-officedocument.presentationml.presentation';
const isCode=m=>['text/x-python','application/x-ipynb+json','text/javascript','text/jsx','text/typescript','text/tsx','application/json','text/markdown','text/x-java','text/x-c','text/x-c++','text/x-c-header','text/x-c++-header','text/css','text/html','application/sql','text/yaml','application/x-sh'].includes(m);
function tc(m){if(isImg(m))return'img';if(isVid(m))return'vid';if(isPdf(m))return'pdf';if(isZip(m))return'zip';if(isDoc(m))return'doc';if(isSheet(m))return'sheet';if(isSlide(m))return'slide';if(isCode(m))return'code';if(isLink(m))return'link';return'file';}
function tl(m){
  if(isImg(m)){const map={'image/jpeg':'JPG','image/png':'PNG','image/gif':'GIF','image/webp':'WEBP'};return map[m]||'IMG';}
  if(isVid(m)){const map={'video/mp4':'MP4','video/webm':'WEBM','video/ogg':'OGV','video/quicktime':'MOV','video/x-msvideo':'AVI'};return map[m]||'VID';}
  if(isPdf(m))return'PDF';if(isZip(m))return'ZIP';
  if(isDoc(m)){const map={'text/plain':'TXT','application/xml':'XML','text/xml':'XML','application/msword':'DOC','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'DOCX'};return map[m]||'DOC';}
  if(isSheet(m)){const map={'text/csv':'CSV','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'XLSX'};return map[m]||'SHEET';}
  if(isSlide(m)){const map={'application/vnd.ms-powerpoint':'PPT','application/vnd.openxmlformats-officedocument.presentationml.presentation':'PPTX'};return map[m]||'PPT';}
  if(isCode(m)){const map={'text/x-python':'PY','application/x-ipynb+json':'IPYNB','text/javascript':'JS','text/jsx':'JSX','text/typescript':'TS','text/tsx':'TSX','application/json':'JSON','text/markdown':'MD','text/x-java':'JAVA','text/x-c':'C','text/x-c++':'CPP','text/x-c-header':'H','text/x-c++-header':'HPP','text/css':'CSS','text/html':'HTML','application/sql':'SQL','text/yaml':'YAML','application/x-sh':'SH'};return map[m]||'CODE';}
  if(isLink(m))return'LINK';
  return'FILE';
}
function typeHuman(m){if(isImg(m))return tl(m)+' Image';if(isVid(m))return tl(m)+' Video';if(isPdf(m))return'PDF Document';if(isZip(m))return'ZIP Archive';if(isDoc(m))return tl(m)==='TXT'?'Text File':tl(m)==='XML'?'XML File':'Word Document';if(isSheet(m))return tl(m)==='CSV'?'CSV Spreadsheet':'Excel Spreadsheet';if(isSlide(m))return'PowerPoint Presentation';if(isCode(m))return tl(m)+' File';if(isLink(m))return'Link';return'File';}
function mkThumb(f){
  if(isImg(f.fileType))return`<img src="${escH(mediaSrc(f))}" alt="" loading="lazy">`;
  if(isVid(f.fileType))return`<div class="fph fph-vid"><div class="play-ring"><svg viewBox="0 0 16 16"><polygon points="4,2 14,8 4,14" fill="white"/></svg></div><span class="fph-lbl">${tl(f.fileType)}</span></div>`;
  if(isPdf(f.fileType))return`<div class="fph fph-pdf"><div class="fph-icon"><svg viewBox="0 0 56 56" fill="none"><rect x="8" y="4" width="30" height="40" rx="4" fill="white" fill-opacity=".92"/><rect x="28" y="4" width="10" height="12" rx="2" fill="#E84040" fill-opacity=".7"/><rect x="12" y="20" width="20" height="2.5" rx="1.25" fill="#E84040" fill-opacity=".5"/><rect x="12" y="26" width="16" height="2.5" rx="1.25" fill="#E84040" fill-opacity=".4"/><rect x="12" y="32" width="18" height="2.5" rx="1.25" fill="#E84040" fill-opacity=".3"/><rect x="30" y="38" width="18" height="14" rx="3" fill="#E84040"/><text x="39" y="48" font-family="Inter,Arial" font-size="7" font-weight="800" fill="white" text-anchor="middle">PDF</text></svg></div><span class="fph-lbl">PDF</span></div>`;
  if(isZip(f.fileType))return`<div class="fph fph-zip"><div class="fph-icon"><svg viewBox="0 0 56 56" fill="none"><rect x="6" y="18" width="44" height="30" rx="4" fill="white" fill-opacity=".9"/><rect x="6" y="18" width="44" height="11" rx="4" fill="#E8A020" fill-opacity=".85"/><rect x="22" y="10" width="12" height="16" rx="3" fill="#E8A020" fill-opacity=".7"/><rect x="24" y="29" width="8" height="3" rx="1.5" fill="#E8A020" fill-opacity=".55"/><rect x="24" y="34" width="8" height="3" rx="1.5" fill="#E8A020" fill-opacity=".45"/><rect x="24" y="39" width="8" height="3" rx="1.5" fill="#E8A020" fill-opacity=".35"/></svg></div><span class="fph-lbl">ZIP</span></div>`;
  if(isDoc(f.fileType))return`<div class="fph fph-doc"><div class="fph-icon"><svg viewBox="0 0 56 56" fill="none"><rect x="10" y="4" width="36" height="48" rx="4" fill="white" fill-opacity=".92"/><rect x="16" y="14" width="24" height="3" rx="1.5" fill="#0EA5D4" fill-opacity=".6"/><rect x="16" y="22" width="24" height="3" rx="1.5" fill="#0EA5D4" fill-opacity=".5"/><rect x="16" y="30" width="18" height="3" rx="1.5" fill="#0EA5D4" fill-opacity=".4"/><rect x="16" y="38" width="20" height="3" rx="1.5" fill="#0EA5D4" fill-opacity=".3"/></svg></div><span class="fph-lbl">${tl(f.fileType)}</span></div>`;
  if(isSheet(f.fileType))return`<div class="fph fph-sheet"><div class="fph-icon"><svg viewBox="0 0 56 56" fill="none"><rect x="8" y="8" width="40" height="40" rx="4" fill="white" fill-opacity=".92"/><rect x="8" y="8" width="40" height="10" rx="4" fill="#0D9488" fill-opacity=".8"/><line x1="21" y1="18" x2="21" y2="48" stroke="#0D9488" stroke-opacity=".35" stroke-width="2"/><line x1="35" y1="18" x2="35" y2="48" stroke="#0D9488" stroke-opacity=".35" stroke-width="2"/><line x1="8" y1="28" x2="48" y2="28" stroke="#0D9488" stroke-opacity=".35" stroke-width="2"/><line x1="8" y1="38" x2="48" y2="38" stroke="#0D9488" stroke-opacity=".35" stroke-width="2"/></svg></div><span class="fph-lbl">${tl(f.fileType)}</span></div>`;
  if(isSlide(f.fileType))return`<div class="fph fph-slide"><div class="fph-icon"><svg viewBox="0 0 56 56" fill="none"><rect x="4" y="12" width="48" height="32" rx="4" fill="white" fill-opacity=".92"/><rect x="10" y="30" width="6" height="8" rx="1.5" fill="#E8642D" fill-opacity=".6"/><rect x="19" y="24" width="6" height="14" rx="1.5" fill="#E8642D" fill-opacity=".75"/><rect x="28" y="18" width="6" height="20" rx="1.5" fill="#E8642D" fill-opacity=".9"/><circle cx="42" cy="22" r="5" fill="#E8642D" fill-opacity=".4"/></svg></div><span class="fph-lbl">PPTX</span></div>`;
  if(isCode(f.fileType))return`<div class="fph fph-code"><div class="fph-icon"><svg viewBox="0 0 56 56" fill="none"><rect x="6" y="8" width="44" height="40" rx="6" fill="white" fill-opacity=".92"/><path d="M20 22l-6 6 6 6" stroke="#65A30D" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M36 22l6 6-6 6" stroke="#65A30D" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><line x1="31" y1="18" x2="25" y2="38" stroke="#65A30D" stroke-opacity=".55" stroke-width="2.5" stroke-linecap="round"/></svg></div><span class="fph-lbl">${tl(f.fileType)}</span></div>`;
  return`<div class="fph fph-file"><div class="fph-icon"><svg viewBox="0 0 48 48" fill="none"><path d="M10 8h20l10 10v22a2 2 0 01-2 2H10a2 2 0 01-2-2V10a2 2 0 012-2z" fill="white" fill-opacity=".6"/></svg></div><span class="fph-lbl">${tl(f.fileType)}</span></div>`;
}
function mkLThumb(f){
  if(isImg(f.fileType))return`<img src="${escH(mediaSrc(f))}" alt="" loading="lazy">`;
  const col=isVid(f.fileType)?'lph-vid':isPdf(f.fileType)?'lph-pdf':isZip(f.fileType)?'lph-zip':isDoc(f.fileType)?'lph-doc':isSheet(f.fileType)?'lph-sheet':isSlide(f.fileType)?'lph-slide':isCode(f.fileType)?'lph-code':'lph-file';
  const sc=isVid(f.fileType)?'rgba(255,255,255,.7)':isPdf(f.fileType)?'var(--red)':isZip(f.fileType)?'var(--ylw)':isDoc(f.fileType)?'var(--cyn)':isSheet(f.fileType)?'var(--tel)':isSlide(f.fileType)?'var(--org)':isCode(f.fileType)?'var(--cod)':'var(--t3)';
  const icons={vid:`<polygon points="4,3 13,8 4,13" fill="${sc}"/>`,pdf:`<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" stroke="${sc}" fill="none"/><polyline points="14 2 14 8 20 8" stroke="${sc}" fill="none"/>`,zip:`<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" stroke="${sc}" fill="none"/><polyline points="7 10 12 15 17 10" stroke="${sc}" fill="none"/><line x1="12" y1="15" x2="12" y2="3" stroke="${sc}"/>`,doc:`<path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z" stroke="${sc}" fill="none"/><polyline points="13 2 13 9 20 9" stroke="${sc}" fill="none"/><line x1="8" y1="13" x2="16" y2="13" stroke="${sc}"/><line x1="8" y1="17" x2="16" y2="17" stroke="${sc}"/>`,sheet:`<rect x="3" y="4" width="18" height="16" rx="2" stroke="${sc}" fill="none"/><line x1="3" y1="10" x2="21" y2="10" stroke="${sc}"/><line x1="9" y1="10" x2="9" y2="20" stroke="${sc}"/><line x1="15" y1="10" x2="15" y2="20" stroke="${sc}"/>`,slide:`<rect x="2" y="5" width="20" height="13" rx="2" stroke="${sc}" fill="none"/><line x1="8" y1="21" x2="16" y2="21" stroke="${sc}"/><line x1="12" y1="18" x2="12" y2="21" stroke="${sc}"/>`,code:`<polyline points="9 8 5 12 9 16" stroke="${sc}" fill="none"/><polyline points="15 8 19 12 15 16" stroke="${sc}" fill="none"/>`,file:`<path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z" stroke="${sc}" fill="none"/><polyline points="13 2 13 9 20 9" stroke="${sc}" fill="none"/>`};
  const k=isVid(f.fileType)?'vid':isPdf(f.fileType)?'pdf':isZip(f.fileType)?'zip':isDoc(f.fileType)?'doc':isSheet(f.fileType)?'sheet':isSlide(f.fileType)?'slide':isCode(f.fileType)?'code':'file';
  return`<div class="lfph ${col}"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">${icons[k]}</svg></div>`;
}

const isLink=m=>m==='text/x-url';
function mkActionsGrid(f,v,primaryBtn){
  return`<div class="cact-row">
    ${primaryBtn}
    <button class="cact" title="Copy Token" onclick="copyToken('${f.shareToken||''}')"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></button>
    <button class="cact" title="Properties" onclick="showProp('${f._id}')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></button>
    <button class="cact" title="Rename" onclick="renameFilePr('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
    <div class="cact-sep"></div>
    <button class="cact cact-vis-${v==='public'?'pub':'priv'}" id="visBtn-${f._id}" title="${v==='public'?'Make private':'Click to make public'}" onclick="toggleVis('${f._id}','${v}')">${v==='public'?'<svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>'}</button>
    <button class="cact" title="${(folderCtx||f.folderId)?'Remove from folder':'Add to folder'}" onclick="${(folderCtx||f.folderId)?`removeFromFolder('${folderCtx||f.folderId}','${f._id}')`:`showAtf('${f._id}')`}"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></button>
    <button class="cact cact-del" title="Delete" onclick="delFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg></button>
  </div>`;
}
function mkActionsList(f,v,primaryBtn){
  return`<div class="lacts">
    ${primaryBtn}
    <button class="lact la-tok" title="Copy Token" onclick="copyToken('${f.shareToken||''}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></button>
    <button class="lact" title="Properties" onclick="showProp('${f._id}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></button>
    <button class="lact" title="Rename" onclick="renameFilePr('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
    <button class="lact la-vis-${v==='public'?'pub':'priv'}" id="visBtn-${f._id}" title="${v==='public'?'Public — click to make private':'Private — click to make public'}" onclick="toggleVis('${f._id}','${v}')">${v==='public'?'<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>'}</button>
    <button class="lact ${(folderCtx||f.folderId)?'la-rmfolder':'la-folder'}" title="${(folderCtx||f.folderId)?'Remove from folder':'Add to folder'}" onclick="${(folderCtx||f.folderId)?`removeFromFolder('${folderCtx||f.folderId}','${f._id}')`:`showAtf('${f._id}')`}"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></button>
    <button class="lact la-del" title="Delete" onclick="delFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg></button>
  </div>`;
}
const DL_BTN_GRID=(f)=>`<button class="cact" title="Download" onclick="dlFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.88 18.09A5 5 0 0018 9h-1.26A8 8 0 103 16.29"/></svg></button>`;
const OPEN_BTN_GRID=(f)=>`<button class="cact" title="Open Link" onclick="window.open('${esc(f.linkUrl)}','_blank','noopener')"><svg viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></button>`;
const DL_BTN_LIST=(f)=>`<button class="lact la-dl" title="Download" onclick="dlFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg></button>`;
const OPEN_BTN_LIST=(f)=>`<button class="lact la-dl" title="Open Link" onclick="window.open('${esc(f.linkUrl)}','_blank','noopener')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></button>`;

// ── Bulk selection ───────────────────────────────────────────────────────
// Selection state lives entirely client-side (a Set of file IDs) — nothing
// server-side needs to know a "selection" exists, only the eventual batch
// action (delete/zip/move) does.
let selectMode=false;
const selectedIds=new Set();
const SEL_CHECK=(id)=>`<label class="sel-check" onclick="event.stopPropagation()"><input type="checkbox" ${selectedIds.has(id)?'checked':''} onchange="toggleSelect('${id}',this.checked)"/><span></span></label>`;
function toggleSelectMode(){
  selectMode=!selectMode;
  document.getElementById('fc').classList.toggle('select-mode',selectMode);
  document.getElementById('selectModeBtn').classList.toggle('active',selectMode);
  if(!selectMode)clearSelection();
}
function toggleSelect(id,checked){
  if(checked)selectedIds.add(id);else selectedIds.delete(id);
  updateSelBar();
}
function updateSelBar(){
  const bar=document.getElementById('selBar');
  const n=selectedIds.size;
  document.getElementById('selCount').textContent=`${n} selected`;
  bar.classList.toggle('show',n>0);
}
function clearSelection(){
  selectedIds.clear();
  document.querySelectorAll('#fc .sel-check input').forEach(cb=>{cb.checked=false;});
  updateSelBar();
}
async function bulkDelete(){
  if(!selectedIds.size)return;
  const ids=[...selectedIds];
  if(!confirm(`Delete ${ids.length} selected file${ids.length!==1?'s':''}? This can't be undone.`))return;
  const results=await Promise.allSettled(ids.map(id=>fetch(withFileToken(`${API}/${id}`,findKnownFile(id)),{method:'DELETE'})));
  results.forEach((r,i)=>{if(r.status==='fulfilled'&&r.value.ok)removeShare(ids[i]);});
  const failed=results.filter(r=>r.status==='rejected'||!r.value.ok).length;
  const okCount=ids.length-failed;
  toast(failed?`Deleted ${okCount}, ${failed} failed`:`Deleted ${okCount} file${okCount!==1?'s':''}`,failed?'error':'success');
  clearSelection();loadFiles();
}
async function bulkDownloadZip(){
  if(!selectedIds.size)return;
  const ids=[...selectedIds];
  toast('Preparing ZIP…','info');
  try{
    const res=await fetch(`${API}/batch-zip`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})});
    if(!res.ok){let m='Failed to build ZIP';try{m=(await res.json()).message||m;}catch{}throw new Error(m);}
    const blob=await res.blob();
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=`cryptex-selected-${Date.now()}.zip`;
    document.body.appendChild(a);a.click();document.body.removeChild(a);
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    toast('ZIP downloaded '+ICONS.download,'success');
  }catch(e){toast(e.message||'Failed to download ZIP','error');}
}
function bulkMove(){
  if(!selectedIds.size)return;
  showAtfBulk([...selectedIds]);
}

function mkGrid(f,i){
  const type=tc(f.fileType),label=tl(f.fileType);
  const d=document.createElement('div');
  const v=f.visibility||'public';
  d.className='fcard';d.id=`card-${f._id}`;d.style.animationDelay=`${Math.min(i,12)*.05}s`;
  if(isLink(f.fileType)){
    d.innerHTML=`
      ${SEL_CHECK(f._id)}
      <div class="cthumb clink-thumb" onclick="window.open('${esc(f.linkUrl)}','_blank','noopener')" style="cursor:pointer">
        ${isRecent(f.createdAt)?'<span class="new-badge">NEW</span>':''}
        ${f.linkImage?`<img src="${escH(f.linkImage)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">`:''}
        <div class="clink-fallback" style="${f.linkImage?'display:none':'display:flex'}"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></div>
        <span class="thbadge tb-link">LINK</span>
      </div>
      <div class="cbody">
        <div class="cname" title="${escH(f.originalName)}">${escH(f.originalName)}</div>
        <div class="cmeta"><span class="tpill tp-link">LINK</span><span class="dot"></span><span>${escH(f.linkDomain||'')}</span><span class="dot"></span><span>${fmtDt(f.createdAt)}</span><span class="dot"></span><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span></div>
        ${mkActionsGrid(f,v,OPEN_BTN_GRID(f))}
      </div>`;
    return d;
  }
  const canP=isImg(f.fileType)||isVid(f.fileType)||isPdf(f.fileType);
  d.innerHTML=`
    ${SEL_CHECK(f._id)}
    <div class="cthumb" onclick="${canP?`openPrev('${f._id}')`:''}" style="cursor:${canP?'pointer':'default'}">
      ${isRecent(f.createdAt)?'<span class="new-badge">NEW</span>':''}
      ${mkThumb(f)}
      ${canP?`<div class="cover"><span>${escH(stripExt(f.originalName))}</span></div>`:''}
      <span class="thbadge tb-${type}">${label}</span>
    </div>
    <div class="cbody">
      <div class="cname" title="${escH(f.originalName)}">${escH(stripExt(f.originalName))}</div>
      <div class="cmeta"><span class="tpill tp-${type}">${label}</span><span class="dot"></span><span>${fmtSz(f.fileSize)}</span><span class="dot"></span><span>${fmtDt(f.createdAt)}</span><span class="dot"></span><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span></div>
      ${mkActionsGrid(f,v,DL_BTN_GRID(f))}
    </div>`;
  return d;
}
function mkList(f,i){
  const type=tc(f.fileType),label=tl(f.fileType);
  const d=document.createElement('div');
  const v=f.visibility||'public';
  d.className='fcard';d.id=`card-${f._id}`;d.style.animationDelay=`${Math.min(i,12)*.04}s`;
  if(isLink(f.fileType)){
    d.innerHTML=`
      <div class="lrow">
        ${SEL_CHECK(f._id)}
        <div class="lthumb llink-thumb" onclick="window.open('${esc(f.linkUrl)}','_blank','noopener')" style="cursor:pointer">${f.linkImage?`<img src="${escH(f.linkImage)}" alt="" loading="lazy" onerror="this.style.display='none'">`:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>`}</div>
        <div class="linfo">
          <div class="lname" title="${escH(f.originalName)}">${escH(f.originalName)}${isRecent(f.createdAt)?'<span class="new-badge-list">NEW</span>':''}</div>
          <div class="lmeta"><span class="tpill tp-link">LINK</span><span>${escH(f.linkDomain||'')}</span><span>·</span><span>${fmtDt(f.createdAt)}</span><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span></div>
        </div>
        ${mkActionsList(f,v,OPEN_BTN_LIST(f))}
      </div>`;
    return d;
  }
  const canP=isImg(f.fileType)||isVid(f.fileType)||isPdf(f.fileType);
  d.innerHTML=`
    <div class="lrow">
      ${SEL_CHECK(f._id)}
      <div class="lthumb" onclick="${canP?`openPrev('${f._id}')`:''}" style="cursor:${canP?'pointer':'default'}">${mkLThumb(f)}</div>
      <div class="linfo">
        <div class="lname" title="${escH(f.originalName)}">${escH(stripExt(f.originalName))}${isRecent(f.createdAt)?'<span class="new-badge-list">NEW</span>':''}</div>
        <div class="lmeta"><span class="tpill tp-${type}">${label}</span><span>${fmtSz(f.fileSize)}</span><span>·</span><span>${fmtDt(f.createdAt)}</span><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span></div>
      </div>
      ${mkActionsList(f,v,DL_BTN_LIST(f))}
    </div>`;
  return d;
}

// ── PREVIEW ────────────────────────────────────────────────────────────────
// PDF: opens our /preview endpoint in a new browser tab (native PDF viewer)
// Image/Video: opens inline lightbox
function openPrev(id){
  // Falls back to tokenModalFile/tokenModalFolder so private files can be
  // previewed from the token modal without being pushed into allFiles
  // (which would make them appear in the gallery).
  const f=findKnownFile(id);
  if(!f)return;
  if(isPdf(f.fileType)){
    // BUG FIX 2: DO NOT open f.cloudinaryUrl directly for PDFs.
    // Reason: PDFs are stored as Cloudinary "raw" type. The URL has no .pdf extension
    // (since the public_id stripped it), so the browser has no way to know it's a PDF
    // and just downloads it as a nameless file with no extension.
    //
    // The /preview backend endpoint fetches from Cloudinary and serves the bytes back
    // with Content-Type: application/pdf + Content-Disposition: inline — so the
    // browser opens it in its native PDF viewer instead of downloading it.
    window.open(withReadToken(`${API}/${f._id}/preview`,f), '_blank');
    return;
  }
  // Image or Video — lightbox
  const img=document.getElementById('lbImg'),vid=document.getElementById('lbVid'),info=document.getElementById('lbInfo');
  img.style.display='none';vid.style.display='none';img.src='';vid.src='';
  const src=mediaSrc(f);
  if(isImg(f.fileType)){img.src=src;img.style.display='block';}
  else if(isVid(f.fileType)){vid.src=src;vid.style.display='block';}
  else return;
  info.textContent=`${stripExt(f.originalName)} · ${tl(f.fileType)} · ${fmtSz(f.fileSize)}`;
  document.getElementById('lb').classList.add('open');document.body.style.overflow='hidden';
}
function closeLB(){
  document.getElementById('lb').classList.remove('open');document.body.style.overflow='';
  const vid=document.getElementById('lbVid');vid.pause();vid.src='';
  setTimeout(()=>{document.getElementById('lbImg').src='';revokeBlobUrl('lb');},250);
}
// Decrypted previews are blob: URLs that pin their bytes in memory until revoked.
let heroBlobUrl=null,lbBlobUrl=null;
function revokeBlobUrl(which){
  if(which==='hero'&&heroBlobUrl){URL.revokeObjectURL(heroBlobUrl);heroBlobUrl=null;}
  if(which==='lb'&&lbBlobUrl){URL.revokeObjectURL(lbBlobUrl);lbBlobUrl=null;}
}
function lbClick(e){if(e.target===document.getElementById('lb'))closeLB();}

// ── DOWNLOAD — use backend /download endpoint for ALL file types ─────────
// BUG FIX 3: The old fl_attachment Cloudinary URL trick only works for
// image/video resource types. For raw resources (PDFs, ZIPs), Cloudinary
// silently ignores the fl_attachment transformation — so the file would be
// served inline (or not at all) with no filename and no extension.
//
// The /download endpoint handles ALL types correctly: it fetches from Cloudinary
// and serves the bytes with Content-Disposition: attachment; filename="original.pdf"
// so the browser always downloads it with the correct filename and extension.
function dlFile(id,name){
  const a=document.createElement('a');
  a.href=withReadToken(`${API}/${id}/download`,findKnownFile(id));
  a.download=name;
  document.body.appendChild(a);a.click();document.body.removeChild(a);
  toast(`Downloading ${name}…`,'info');
}

// ── DELETE ─────────────────────────────────────────────────────────────────
let pendingId=null;
function delFile(id,name){pendingId=id;document.getElementById('delFname').textContent=stripExt(name)||'This file';document.getElementById('delModal').classList.add('open');}
document.getElementById('delCancel').onclick=()=>{pendingId=null;document.getElementById('delModal').classList.remove('open');};
document.getElementById('delConfirm').onclick=()=>{
  if(!pendingId)return;
  const id=pendingId;const fname=document.getElementById('delFname').textContent||'File';
  pendingId=null;document.getElementById('delModal').classList.remove('open');
  const card=document.getElementById(`card-${id}`);
  // Capture full objects BEFORE removing so Undo can restore them exactly as they were.
  const fileObj=allFiles.find(f=>f._id===id);
  const folderFileObj=curFolder?(curFolder.files||[]).find(f=>f._id===id):null;
  // Optimistic removal — nothing is sent to the server yet. The actual DELETE
  // only fires if the undo window expires without the user clicking Undo.
  allFiles=allFiles.filter(f=>f._id!==id);
  if(curFolder)curFolder.files=(curFolder.files||[]).filter(f=>f._id!==id);
  if(card){card.style.animation='delOut .3s var(--ease) forwards';setTimeout(()=>{card.remove();renderAll();document.getElementById('badge').textContent=`${allFiles.length} file${allFiles.length!==1?'s':''}`;},320);}
  toastUndo(`"${fname}" deleted`,
    async()=>{ // window expired — commit the real delete now
      try{
        // Use the object captured BEFORE the optimistic removal above — by
        // now it's already gone from allFiles/curFolder.files, so
        // findKnownFile(id) would come up empty and lose the token.
        // fileObj/folderFileObj only cover public gallery files and files in
        // the open folder — a private file deleted from its token modal is in
        // neither, so fall back to the registry (it was remembered when the
        // modal opened).
        const res=await fetch(withFileToken(`${API}/${id}`,fileObj||folderFileObj||findKnownFile(id)),{method:'DELETE'});
        if(!res.ok){const d=await res.json().catch(()=>({}));throw new Error(d.message||'Failed');}
        removeShare(id);
      }catch(e){toast(e.message||'Delete failed','error');}
    },
    ()=>{ // user clicked Undo — nothing was ever sent to the server, just restore the UI
      if(fileObj)allFiles.unshift(fileObj);
      if(folderFileObj&&curFolder)curFolder.files=[folderFileObj,...(curFolder.files||[])];
      renderAll();
      if(curFolder)renderFolders();
      document.getElementById('badge').textContent=`${allFiles.length} file${allFiles.length!==1?'s':''}`;
      toast('Restored','success');
    }
  );
};
document.getElementById('delModal').addEventListener('click',e=>{if(e.target===document.getElementById('delModal')){pendingId=null;document.getElementById('delModal').classList.remove('open');}});

// ── Generic Rename modal — replaces window.prompt() for both file and folder
// rename, reusing the create-folder modal's markup/styling (same shape: a
// title + single text input + cancel/confirm).
let renameCallback=null;
function openRename(title,currentValue,onConfirm){
  document.getElementById('renameTitle').textContent=title;
  const input=document.getElementById('renameInput');
  input.value=currentValue;
  renameCallback=onConfirm;
  document.getElementById('renameModal').classList.add('open');
  setTimeout(()=>{input.focus();input.select();},60);
}
function closeRename(){document.getElementById('renameModal').classList.remove('open');renameCallback=null;}
function submitRename(){
  const val=document.getElementById('renameInput').value.trim();
  const cb=renameCallback;
  closeRename();
  if(val&&cb)cb(val);
}
document.getElementById('renameModal').addEventListener('click',e=>{if(e.target===document.getElementById('renameModal'))closeRename();});

// ── Generic Confirm modal (folder delete) — replaces window.confirm(),
// reusing the file-delete modal's markup/styling as a second, independent
// instance. Deliberately NOT sharing pendingId/state with the file-delete
// flow above — folder deletion has different semantics (no undo).
let folderDelCallback=null;
function openFolderDelConfirm(name,onConfirm){
  document.getElementById('folderDelName').textContent=name||'This folder';
  folderDelCallback=onConfirm;
  document.getElementById('folderDelModal').classList.add('open');
}
function closeFolderDelConfirm(){document.getElementById('folderDelModal').classList.remove('open');folderDelCallback=null;}
document.getElementById('folderDelCancel').onclick=closeFolderDelConfirm;
document.getElementById('folderDelConfirmBtn').onclick=()=>{
  const cb=folderDelCallback;
  closeFolderDelConfirm();
  if(cb)cb();
};
document.getElementById('folderDelModal').addEventListener('click',e=>{if(e.target===document.getElementById('folderDelModal'))closeFolderDelConfirm();});

// ── PROPERTIES — user-friendly info only, no Cloudinary details ────────────
function showProp(id){
  const f=findKnownFile(id);if(!f)return; // not just the gallery: files inside a token-opened folder too
  const type=tc(f.fileType);
  const icons={
    img:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
    vid:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>`,
    pdf:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    zip:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    doc:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>`,
    sheet:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="10" x2="9" y2="20"/><line x1="15" y1="10" x2="15" y2="20"/></svg>`,
    slide:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="13" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/></svg>`,
    code:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
    link:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>`,
    file:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>`
  };
  document.getElementById('propIcon').className=`prop-ficon fi-${type}`;
  document.getElementById('propIcon').innerHTML=icons[type]||icons.file;
  document.getElementById('propFname').textContent=f.originalName;
  document.getElementById('propFkind').textContent=typeHuman(f.fileType);
  const propDl=document.getElementById('propDl');
  if(isLink(f.fileType)){
    document.getElementById('propRows').innerHTML=`
      <div class="prop-row"><span class="prop-key">Type</span><span class="prop-val">${typeHuman(f.fileType)}</span></div>
      <div class="prop-row"><span class="prop-key">Domain</span><span class="prop-val">${escH(f.linkDomain||'')}</span></div>
      <div class="prop-row"><span class="prop-key">Added</span><span class="prop-val">${f.createdAt?new Date(f.createdAt).toLocaleString('en',{dateStyle:'medium',timeStyle:'short'}):'-'}</span></div>
    `;
    propDl.innerHTML=ICONS.extLink+' Open Link';
    propDl.onclick=()=>{window.open(f.linkUrl,'_blank','noopener');closeProp();};
  }else{
    // Only show user-relevant info — no Cloudinary internals
    document.getElementById('propRows').innerHTML=`
      <div class="prop-row"><span class="prop-key">Type</span><span class="prop-val">${typeHuman(f.fileType)}</span></div>
      <div class="prop-row"><span class="prop-key">Size</span><span class="prop-val">${fmtSz(f.fileSize)}</span></div>
      <div class="prop-row"><span class="prop-key">Uploaded</span><span class="prop-val">${f.createdAt?new Date(f.createdAt).toLocaleString('en',{dateStyle:'medium',timeStyle:'short'}):'-'}</span></div>
    `;
    propDl.innerHTML=ICONS.download+' Download';
    propDl.onclick=()=>{dlFile(f._id,f.originalName);closeProp();};
  }
  document.getElementById('propModal').classList.add('open');
}
function closeProp(){document.getElementById('propModal').classList.remove('open');}
document.getElementById('propModal').addEventListener('click',e=>{if(e.target===document.getElementById('propModal'))closeProp();});

document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeLB();closeProp();document.getElementById('delModal').classList.remove('open');closeTokenModal();closeAtf();closeCreateFolder();closeRename();closeFolderDelConfirm();closeMyShares();}});

// ── Single-key hotkeys ───────────────────────────────────────────────────────
// Ignored while typing in any input/textarea so they never hijack normal typing.
// They are listed (with their keys) in the Ctrl/⌘+K command palette below.
const SHORTCUT_KEYS={
  '/':()=>{document.getElementById('sInput').focus();},
  'u':()=>fInput.click(),
  'n':()=>showCreateFolder(),
  'l':()=>document.getElementById('linkInput').focus(),
  't':()=>document.getElementById('tInput')?.focus(),
  '?':()=>window.CryptexPalette.open(),
};
document.addEventListener('keydown',e=>{
  const tag=e.target.tagName;
  if(tag==='INPUT'||tag==='TEXTAREA'||e.target.isContentEditable)return;
  if(e.metaKey||e.ctrlKey||e.altKey)return; // don't intercept browser shortcuts
  const handler=SHORTCUT_KEYS[e.key];
  if(handler){e.preventDefault();handler();}
});

// ── Toast ──────────────────────────────────────────────────────────────────
function toast(msg,type='info'){
  const el=document.createElement('div');el.className=`toast ${type}`;
  el.style.setProperty('--toast-dur','2800ms');
  el.innerHTML=`<span class="td"></span>${msg}`;
  document.getElementById('toasts').appendChild(el);
  setTimeout(()=>{el.classList.add('out');setTimeout(()=>el.remove(),220);},2800);
}
// Like toast(), but holds an action open for a window before committing it —
// used for soft-delete: nothing destructive happens until the timer expires.
function toastUndo(msg,onExpire,onUndo,duration=5000){
  const el=document.createElement('div');el.className='toast info';
  el.style.setProperty('--toast-dur',duration+'ms');
  const btnId='u'+Math.random().toString(36).slice(2,9);
  el.innerHTML=`<span class="td"></span>${msg}<button class="toast-undo-btn" id="${btnId}">Undo</button>`;
  document.getElementById('toasts').appendChild(el);
  let settled=false;
  const timer=setTimeout(()=>{
    if(settled)return;settled=true;
    el.classList.add('out');setTimeout(()=>el.remove(),220);
    onExpire();
  },duration);
  document.getElementById(btnId).onclick=()=>{
    if(settled)return;settled=true;clearTimeout(timer);
    el.classList.add('out');setTimeout(()=>el.remove(),220);
    onUndo();
  };
}
function fmtSz(b){if(!b)return'–';if(b<1024)return b+'B';if(b<1048576)return(b/1024).toFixed(1)+'KB';return(b/1048576).toFixed(1)+'MB'}
function fmtDt(d){if(!d)return'';return new Date(d).toLocaleDateString('en',{month:'short',day:'numeric',year:'numeric'})}
// HTML-escape: for text nodes and quoted attribute values (titles, names,
// src URLs, anything shown rather than executed). Escapes & too, so a name or
// URL containing "&copy" or "&lt;" displays/works literally instead of being
// half-interpreted as an HTML entity.
function escH(s){return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
// For values dropped inside a single-quoted JS string in an inline handler,
// e.g. onclick="delFile('${f._id}','${esc(name)}')". Two layers, in this
// order: JS-escape so the string literal can't be broken out of, then
// HTML-escape the result so it survives the attribute (the browser decodes
// the attribute first, then runs the JS). Use escH() — NOT this — anywhere
// the value is simply displayed: this one adds backslashes that would show
// up as literal characters in a filename like "Rayan's notes.pdf".
function esc(s){
  return escH(String(s??'')
    .replace(/\\/g,'\\\\').replace(/'/g,"\\'")
    .replace(/\n/g,'\\n').replace(/\r/g,'\\r')
    .replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029'));
}
function isRecent(d){return d&&(Date.now()-new Date(d).getTime())<10*60*1000;} // uploaded in the last 10 minutes
// Display-only helpers — the real filename (with extension) is always kept
// for downloads/storage; only what's SHOWN to the user drops the extension.
function getExt(name){if(!name)return'';const i=name.lastIndexOf('.');return i>0?name.slice(i):'';}
function stripExt(name){if(!name)return name;const i=name.lastIndexOf('.');return i>0?name.slice(0,i):name;}

async function accessByToken(){
  const input=document.getElementById('tInput');
  const btn=document.getElementById('tBtn');
  // Tokens are lowercase (6 chars now, see utils/token.js; older ones are 16
  // lowercase hex) and meant to be typed by hand — so forgive stray spaces
  // and caps-lock instead of failing with "no file found" on a typo that
  // isn't really a wrong token.
  const token=input.value.trim().toLowerCase();
  if(!token)return toast('Enter a token first','error');
  const t=encodeURIComponent(token);
  btn.textContent='…';btn.disabled=true;
  try{
    let res=await fetch(`${API}/token/${t}`);
    if(res.ok){const d=await res.json();input.value='';openTokenModal(d.file,'file');return;}
    res=await fetch(`${FOLDERS_API}/token/${t}`);
    if(res.ok){const d=await res.json();input.value='';openTokenModal(d.folder,'folder');return;}
    toast('No file or folder found for this token','error');
  }catch{toast('Network error — check your connection','error');}
  finally{btn.innerHTML='Access '+ICONS.arrowRight;btn.disabled=false;}
}
// ── Token-modal v2: shared building blocks ──────────────────────────────────
// One set of hero colors/icons/info-grid builders reused across all 4
// population paths below (file, link, folder, encrypted) so the modal reads
// as one consistent design rather than four separately-built ones.
const fileIconPaths={
  img:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  vid:'<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
  pdf:'<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  zip:'<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  doc:'<path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/>',
  sheet:'<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="10" x2="9" y2="20"/><line x1="15" y1="10" x2="15" y2="20"/>',
  slide:'<rect x="2" y="5" width="20" height="13" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/>',
  code:'<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  link:'<path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/>',
  folder:'<path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>',
  lock:'<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',
  file:'<path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/>'
};
const heroBgMap={img:'linear-gradient(135deg,#60a5fa,#3b82f6)',vid:'linear-gradient(135deg,#4b5563,#1f2937)',pdf:'linear-gradient(135deg,#f87171,#ef4444)',zip:'linear-gradient(135deg,#fbbf24,#f59e0b)',doc:'linear-gradient(135deg,#22d3ee,#06b6d4)',sheet:'linear-gradient(135deg,#2dd4bf,#0d9488)',slide:'linear-gradient(135deg,#fb923c,#ea580c)',code:'linear-gradient(135deg,#a78bfa,#7c3aed)',link:'linear-gradient(135deg,#f472b6,#db2777)',folder:'linear-gradient(135deg,#fbbf24,#d97706)',lock:'linear-gradient(135deg,#8b8fa3,#5b5f73)',file:'linear-gradient(135deg,#9ca3af,#6b7280)'};
const svgIcon=(type,color='rgba(255,255,255,0.95)',sw=1.7)=>`<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${fileIconPaths[type]||fileIconPaths.file}</svg>`;
// Sets the hero banner: a real image for actual images, a big icon on a
// type-colored gradient for everything else.
function setTmodalHero(type,imgUrl){
  const hero=document.getElementById('tmodalHero');
  hero.style.background=heroBgMap[type]||heroBgMap.file;
  hero.innerHTML=(type==='img'&&imgUrl)?`<img src="${escH(imgUrl)}" alt="">`:svgIcon(type);
}
const tinfo=(label,value,full)=>`<div class="tinfo-item${full?' full':''}"><div class="tinfo-label">${label}</div><div class="tinfo-value">${value}</div></div>`;
const tinfoToken=(token)=>`<div class="tinfo-item full"><div class="tinfo-label">Share Token</div><div class="tinfo-value mono">${escH(token||'-')}${token?`<button class="tinfo-copy-btn" onclick="copyToken('${esc(token)}')" title="Copy token"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg></button>`:''}</div></div>`;
// Expiry + view-limit + token rows only make sense once something is
// actually gated behind a token — i.e. once it's private.
const privacyInfoRows=(item)=>(item.visibility||'public')!=='private'?'':
  tinfo('Expiry',fmtExpiryStatus(item.tokenExpiresAt))+tinfo('View Limit',fmtViewsStatus(item.maxViews,item.viewCount))+tinfoToken(item.shareToken);

function openTokenModal(data,kind){
  rememberItem(data);
  if(kind==='folder')rememberItems(data.files);
  const hd=document.getElementById('tmodalHead');
  const bd=document.getElementById('tmodalBody');
  const ft=document.getElementById('tmodalFoot');
  if(kind==='file'&&data.encrypted){openEncryptedTokenModal(data);return;}
  if(kind==='file'){
    const f=data;
    const t=tc(f.fileType);
    const v=f.visibility||'public';
    setTmodalHero(t,isImg(f.fileType)?mediaSrc(f):f.fileUrl);
    hd.innerHTML=`<div class="tmodal-title-lg" title="${escH(f.originalName)}">${escH(stripExt(f.originalName))}</div><div class="tmodal-badges"><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span><span style="font-size:12px;color:var(--t2)">${typeHuman(f.fileType)}</span></div>`;
    bd.innerHTML=isLink(f.fileType)
      ?`<div class="tmodal-info-grid">${tinfo('Domain',escH(f.linkDomain||'-'))}${tinfo('Type',typeHuman(f.fileType))}${tinfo('Added',f.createdAt?new Date(f.createdAt).toLocaleString('en',{dateStyle:'medium',timeStyle:'short'}):'-',true)}${privacyInfoRows(f)}</div>`
      :`<div class="tmodal-info-grid">${tinfo('Size',fmtSz(f.fileSize))}${tinfo('Type',typeHuman(f.fileType))}${tinfo('Uploaded',f.createdAt?new Date(f.createdAt).toLocaleString('en',{dateStyle:'medium',timeStyle:'short'}):'-',true)}${privacyInfoRows(f)}</div>`;
    const primaryBtn=isLink(f.fileType)
      ?`<button class="tmodal-primary-btn" onclick="window.open('${esc(f.linkUrl)}','_blank','noopener')"><svg viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>Open Link</button>`
      :`<button class="tmodal-primary-btn" onclick="dlFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.88 18.09A5 5 0 0018 9h-1.26A8 8 0 103 16.29"/></svg>Download</button>`;
    ft.innerHTML=primaryBtn+(v==='private'?`<div class="tmodal-secondary-row"><button class="tmodal-sec-btn" onclick="openSharePanel('file')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn" onclick="makeFilePublic('${f._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Make Public</button><button class="tmodal-sec-btn danger" onclick="delFileFromModal('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`:'');
    tokenModalFile=f;
  }else{
    const folder=data;
    if(folder.encrypted){openEncryptedFolderTokenModal(folder);return;}
    // Defensive filter: backend populate match already excludes private files,
    // but we filter again here in case of any stale cached data.
    const files=(folder.files||[]).filter(x=>(x.visibility||'public')!=='private');
    const v=folder.visibility||'public';
    setTmodalHero('folder');
    hd.innerHTML=`<div class="tmodal-title-lg" title="${escH(folder.name)}">${escH(folder.name)}</div><div class="tmodal-badges"><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span><span style="font-size:12px;color:var(--t2)">${files.length} file${files.length!==1?'s':''}</span></div>`;
    const infoGrid=`<div class="tmodal-info-grid">${tinfo('Files',files.length,true)}${privacyInfoRows(folder)}</div>`;
    bd.innerHTML=infoGrid+(files.length
      ?`<div class="tmodal-file-list">${files.map(f=>`<div class="tmodal-file-row"><span class="tmodal-file-name" title="${escH(f.originalName)}">${escH(stripExt(f.originalName))}</span><span class="tmodal-file-meta">${isLink(f.fileType)?escH(f.linkDomain||'Link'):fmtSz(f.fileSize)}</span><button class="tmodal-dl-btn" onclick="${isLink(f.fileType)?`window.open('${esc(f.linkUrl)}','_blank','noopener')`:`dlFile('${f._id}','${esc(f.originalName)}')`}" title="${isLink(f.fileType)?'Open Link':'Download'}">${isLink(f.fileType)?`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg>`}</button></div>`).join('')}</div>`
      :`<div style="text-align:center;padding:24px 0;color:var(--t3);font-size:14px">This folder is empty</div>`);
    ft.innerHTML=(files.length?`<button class="tmodal-primary-btn" onclick="downloadFolderZipFromModal()"><svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Download All as ZIP</button>`:'')+(v==='private'?`<div class="tmodal-secondary-row"><button class="tmodal-sec-btn" onclick="openSharePanel('folder')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn" onclick="makeFolderPublic('${folder._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Make Public</button><button class="tmodal-sec-btn danger" onclick="delFolderFromModal('${folder._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`:'');
    tokenModalFolder=folder; // store so delFolderFromModal can read folder name
  }
  document.getElementById('tokenModal').classList.add('open');
}

// ── Encrypted folder (vault): token-modal flow ──────────────────────────
// Mirrors the encrypted-file flow, but one key unlocks every file inside —
// each file still has its OWN random IV (required for GCM safety even
// under a shared key), so decryption happens per-file, just with the same
// imported key reused across all of them.
async function openEncryptedFolderTokenModal(folder){
  tokenModalFolder=folder;
  const hd=document.getElementById('tmodalHead'),bd=document.getElementById('tmodalBody'),ft=document.getElementById('tmodalFoot');
  const key=pendingDecryptKey||encKeyCache.get(folder._id)||null;
  pendingDecryptKey=null;

  if(key){
    try{
      await renderUnlockedVaultModal(folder,key);
      encKeyCache.set(folder._id,key);
      scrubKeyFromUrl();
      document.getElementById('tokenModal').classList.add('open');
      return;
    }catch{ /* fall through to the manual-key prompt below — key was wrong/stale */ }
  }

  setTmodalHero('lock');
  hd.innerHTML=`<div class="tmodal-title-lg">${escH(folder.name)}</div><div class="tmodal-badges"><span class="vis-badge vis-priv">${ICONS.lock} Encrypted Vault</span></div>`;
  bd.innerHTML=`<div class="enc-unlock"><p>This is an encrypted vault — every file inside shares one key, unreadable without it.</p><input id="encKeyInput" type="text" placeholder="Paste decryption key…" autocomplete="off" spellcheck="false" onkeydown="if(event.key==='Enter')unlockEncryptedVault('${folder._id}')"/></div>`;
  ft.innerHTML=`<button class="tmodal-primary-btn" onclick="unlockEncryptedVault('${folder._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Unlock Vault</button><div class="tmodal-secondary-row"><button class="tmodal-sec-btn" onclick="openSharePanel('folder')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" onclick="delFolderFromModal('${folder._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;
  document.getElementById('tokenModal').classList.add('open');
  setTimeout(()=>document.getElementById('encKeyInput')?.focus(),60);
}
async function unlockEncryptedVault(id){
  const input=document.getElementById('encKeyInput');
  const keyStr=input?.value.trim();
  if(!keyStr)return toast('Paste the decryption key first','error');
  const folder=tokenModalFolder;
  if(!folder||folder._id!==id)return;
  try{
    await renderUnlockedVaultModal(folder,keyStr);
    encKeyCache.set(folder._id,keyStr);
  }catch{
    toast("That key doesn't decrypt this vault — check you copied it in full",'error');
  }
}
// Throws if the key is wrong on the FIRST file (GCM's own auth check is the
// verification) — an empty vault has nothing to verify against, so an empty
// vault always "succeeds" here; there's no way to confirm a key against zero
// ciphertext, which is an inherent limitation, not a bug.
async function renderUnlockedVaultModal(folder,keyStr){
  const key=await importKeyB64url(keyStr);
  // Vault files are ALWAYS private (that's what makes them vault files), so the
  // old `visibility!=='private'&&encrypted` filter hid every one of them and a
  // vault always showed as empty. Encrypted is the only test that applies here.
  const files=(folder.files||[]).filter(x=>x.encrypted);
  const decrypted=[];let unreadable=0;
  for(const f of files){
    // Per-file: a single foreign/corrupt file must not make the whole vault
    // look like it has the wrong key. Only if NOTHING decrypts is the key wrong.
    try{
      const realName=await decryptString(key,f.encryptedName,f.encryptedNameIV);
      const realType=await decryptString(key,f.encryptedMimeType,f.encryptedMimeTypeIV);
      decrypted.push({...f,_realName:realName,_realType:realType});
    }catch{unreadable++;}
  }
  if(files.length&&!decrypted.length)throw new Error('Decryption failed — wrong key');
  folder._vaultKeyStr=keyStr;
  folder._decryptedFiles=decrypted;

  const hd=document.getElementById('tmodalHead'),bd=document.getElementById('tmodalBody'),ft=document.getElementById('tmodalFoot');
  setTmodalHero('folder');
  hd.innerHTML=`<div class="tmodal-title-lg" title="${escH(folder.name)}">${escH(folder.name)}</div><div class="tmodal-badges"><span class="vis-badge vis-priv">${ICONS.unlock} Vault Unlocked</span><span style="font-size:12px;color:var(--t2)">${decrypted.length} file${decrypted.length!==1?'s':''}</span></div>`;
  const infoGrid=`<div class="tmodal-info-grid">${tinfo('Files',decrypted.length,true)}${privacyInfoRows(folder)}</div>`;
  bd.innerHTML=infoGrid+(decrypted.length
    ?`<div class="tmodal-file-list">${decrypted.map(f=>`<div class="tmodal-file-row"><span class="tmodal-file-name" title="${escH(f._realName)}">${escH(stripExt(f._realName))}</span><span class="tmodal-file-meta">${fmtSz(f.fileSize)}</span><button class="tmodal-dl-btn" onclick="decryptAndDownloadVaultFile('${f._id}')" title="Decrypt & Download"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg></button></div>`).join('')}</div>`
    :`<div style="text-align:center;padding:24px 0;color:var(--t3);font-size:14px">This vault is empty</div>`)
    +(unreadable?`<div style="margin-top:10px;font-size:12px;color:var(--t2);text-align:center">⚠ ${unreadable} file${unreadable!==1?'s':''} in this vault couldn't be decrypted with this key and ${unreadable!==1?'were':'was'} skipped.</div>`:'')
    +`<div style="margin-top:12px;font-size:12px;color:var(--t3);text-align:center">${ICONS.lock} Decrypted locally — the server never sees the plaintext.</div>`;
  ft.innerHTML=`<div class="tmodal-secondary-row"><button class="tmodal-sec-btn" onclick="openSharePanel('folder')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" onclick="delFolderFromModal('${folder._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;
}
async function decryptAndDownloadVaultFile(id){
  const folder=tokenModalFolder;
  if(!folder||!folder._vaultKeyStr)return;
  const f=(folder._decryptedFiles||[]).find(x=>x._id===id);
  if(!f)return;
  toast('Decrypting…','info');
  try{
    const key=await importKeyB64url(folder._vaultKeyStr);
    const res=await fetch(withReadToken(`${API}/${id}/download`,f,folder));
    if(!res.ok)throw new Error();
    const blob=await decryptFileResponse(key,res,f,f._realType||'application/octet-stream');
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=f._realName||'decrypted-file';
    document.body.appendChild(a);a.click();document.body.removeChild(a);
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    toast(`${escH(f._realName)} decrypted & downloaded ${ICONS.unlock}`,'success');
  }catch{toast('Decryption failed — the key or file data may be corrupted','error');}
}

// ── Encrypted file: token-modal flow ────────────────────────────────────
// Distinct from the normal token modal above because an encrypted file needs
// a DECRYPTION KEY, not just the token, before anything about it (even its
// real name) can be shown. The key comes from the URL fragment on a full
// share link, or from this tab's session cache if it was just encrypted here.
async function openEncryptedTokenModal(f){
  tokenModalFile=f;
  const hd=document.getElementById('tmodalHead'),bd=document.getElementById('tmodalBody'),ft=document.getElementById('tmodalFoot');
  // pendingDecryptKey is single-shot: it represents the key from THIS page
  // load's URL fragment (if any), meant for the one file that link points
  // to. Consume it here so it's never mistakenly retried against a
  // different encrypted file opened later in the same session — the
  // per-file encKeyCache is what handles repeat opens correctly.
  const key=pendingDecryptKey||encKeyCache.get(f._id)||null;
  pendingDecryptKey=null;

  if(key){
    try{
      await renderUnlockedEncryptedModal(f,key);
      encKeyCache.set(f._id,key); // cache it so reopening this file later in the session doesn't need the URL fragment again
      scrubKeyFromUrl();
      document.getElementById('tokenModal').classList.add('open');
      return;
    }
    catch{ /* fall through to the manual-key prompt below — key was wrong/stale */ }
  }

  setTmodalHero('lock');
  hd.innerHTML=`<div class="tmodal-title-lg">Encrypted File</div><div class="tmodal-badges"><span class="vis-badge vis-priv">${ICONS.lock} E2E Encrypted</span></div>`;
  bd.innerHTML=`<div class="enc-unlock"><p>This file is end-to-end encrypted — its name and contents are unreadable without the decryption key from its share link.</p><input id="encKeyInput" type="text" placeholder="Paste decryption key…" autocomplete="off" spellcheck="false" onkeydown="if(event.key==='Enter')unlockEncryptedFile('${f._id}')"/></div>`;
  ft.innerHTML=`<button class="tmodal-primary-btn" onclick="unlockEncryptedFile('${f._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Unlock</button><div class="tmodal-secondary-row"><button class="tmodal-sec-btn" onclick="openSharePanel('file')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" onclick="delFileFromModal('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;
  document.getElementById('tokenModal').classList.add('open');
  setTimeout(()=>document.getElementById('encKeyInput')?.focus(),60);
}
async function unlockEncryptedFile(id){
  const input=document.getElementById('encKeyInput');
  const keyStr=input?.value.trim();
  if(!keyStr)return toast('Paste the decryption key first','error');
  const f=tokenModalFile;
  if(!f||f._id!==id)return;
  try{
    await renderUnlockedEncryptedModal(f,keyStr);
    encKeyCache.set(f._id,keyStr);
  }catch{
    toast("That key doesn't decrypt this file — check you copied it in full",'error');
  }
}
// Throws if the key is wrong — GCM's built-in authentication check IS the
// verification step here, no separate check is needed.
async function renderUnlockedEncryptedModal(f,keyStr){
  const key=await importKeyB64url(keyStr);
  const realName=await decryptString(key,f.encryptedName,f.encryptedNameIV);
  const realType=await decryptString(key,f.encryptedMimeType,f.encryptedMimeTypeIV);
  f._decKeyStr=keyStr;f._realName=realName;f._realType=realType; // stashed for download/preview below

  const hd=document.getElementById('tmodalHead'),bd=document.getElementById('tmodalBody'),ft=document.getElementById('tmodalFoot');
  const t=tc(realType),label=tl(realType);
  const canP=isImg(realType)||isVid(realType)||isPdf(realType);

  setTmodalHero(t);
  hd.innerHTML=`<div class="tmodal-title-lg" title="${escH(realName)}">${escH(stripExt(realName))}</div><div class="tmodal-badges"><span class="vis-badge vis-priv">${ICONS.lock} E2E Encrypted</span><span style="font-size:12px;color:var(--t2)">${escH(label)}</span></div>`;
  bd.innerHTML=`<div class="tmodal-info-grid">${tinfo('Size',fmtSz(f.fileSize))}${tinfo('Type',typeHuman(realType))}${tinfo('Uploaded',f.createdAt?new Date(f.createdAt).toLocaleString('en',{dateStyle:'medium',timeStyle:'short'}):'-',true)}${privacyInfoRows(f)}</div><div style="margin-top:12px;font-size:12px;color:var(--t3);text-align:center">${ICONS.lock} Decrypted locally — the server never sees the plaintext.</div>`;
  const previewBtn=canP?`<button class="tmodal-sec-btn" onclick="decryptAndPreviewEnc('${f._id}')"><svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>Preview</button>`:'';
  ft.innerHTML=`<button class="tmodal-primary-btn" onclick="decryptAndDownloadEnc('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg>Decrypt & Download</button><div class="tmodal-secondary-row">${previewBtn}<button class="tmodal-sec-btn" onclick="openSharePanel('file')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" onclick="delFileFromModal('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;

  // Nice-to-have: if it's actually an image, decrypt it once more and swap
  // the generic icon hero for the real picture. Best-effort — if this fails
  // for any reason, the icon hero already rendered above stays as-is, so a
  // failure here never blocks the (already-successful) unlock itself.
  if(isImg(realType)){
    try{
      const res=await fetch(withReadToken(`${API}/${f._id}/download`,f));
      if(res.ok){
        const blob=await decryptFileResponse(key,res,f,realType);
        revokeBlobUrl('hero');
        heroBlobUrl=URL.createObjectURL(blob);
        document.getElementById('tmodalHero').innerHTML=`<img src="${heroBlobUrl}" alt="">`;
      }
    }catch{ /* keep the icon hero already shown — not worth surfacing an error for a nice-to-have */ }
  }
}
// Fetches the raw ciphertext from the normal /download endpoint (it's just
// bytes to the server — it doesn't know or care they're encrypted), decrypts
// in-browser, then saves a Blob with the REAL filename/type restored.
async function decryptAndDownloadEnc(id){
  const f=tokenModalFile;
  if(!f||f._id!==id||!f._decKeyStr)return;
  toast('Decrypting…','info');
  try{
    const key=await importKeyB64url(f._decKeyStr);
    const res=await fetch(withReadToken(`${API}/${id}/download`,f));
    if(!res.ok)throw new Error();
    const blob=await decryptFileResponse(key,res,f,f._realType||'application/octet-stream');
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=f._realName||'decrypted-file';
    document.body.appendChild(a);a.click();document.body.removeChild(a);
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    toast(`${escH(f._realName)} decrypted & downloaded ${ICONS.unlock}`,'success');
  }catch{toast('Decryption failed — the key or file data may be corrupted','error');}
}
async function decryptAndPreviewEnc(id){
  const f=tokenModalFile;
  if(!f||f._id!==id||!f._decKeyStr)return;
  toast('Decrypting…','info');
  try{
    const key=await importKeyB64url(f._decKeyStr);
    const res=await fetch(withReadToken(`${API}/${id}/download`,f));
    if(!res.ok)throw new Error();
    const blob=await decryptFileResponse(key,res,f,f._realType||'application/octet-stream');
    const url=URL.createObjectURL(blob);
    if(isPdf(f._realType)){window.open(url,'_blank');return;}
    const img=document.getElementById('lbImg'),vid=document.getElementById('lbVid'),info=document.getElementById('lbInfo');
    img.style.display='none';vid.style.display='none';img.src='';vid.src='';
    revokeBlobUrl('lb'); // the previous preview's decrypted bytes
    if(isImg(f._realType)){lbBlobUrl=url;img.src=url;img.style.display='block';}
    else if(isVid(f._realType)){lbBlobUrl=url;vid.src=url;vid.style.display='block';}
    else{URL.revokeObjectURL(url);return;}
    info.innerHTML=`${escH(stripExt(f._realName))} · ${tl(f._realType)} · ${fmtSz(f.fileSize)} · ${ICONS.unlock} Decrypted locally`;
    document.getElementById('lb').classList.add('open');document.body.style.overflow='hidden';
  }catch{toast('Decryption failed — the key or file data may be corrupted','error');}
}

// Opens the same reveal-style panel used right after going private, but on-demand —
// reads from tokenModalFile/tokenModalFolder (already populated by openTokenModal),
// so it always reflects the CURRENT token + expiry, not a stale snapshot.
function fmtExpiryStatus(expiresAt){
  if(!expiresAt)return'Never';
  const diff=new Date(expiresAt)-new Date();
  if(diff<=0)return'Expired';
  const hrs=diff/3600000;
  return hrs<24?`${Math.round(hrs)}h left`:`${Math.round(hrs/24)}d left`;
}
function fmtViewsStatus(maxViews,viewCount){
  if(!maxViews)return'Unlimited';
  const left=Math.max(0,maxViews-(viewCount||0));
  return`${left} view${left!==1?'s':''} left`;
}
// Called every time privRevealModal is (re)populated for a different item —
// the QR image and view-limit line are per-item state that must never leak
// from whichever file/folder was showing before.
function resetPrivRevealExtras(maxViews,viewCount){
  document.getElementById('prm-views-status').textContent=fmtViewsStatus(maxViews,viewCount);
  document.getElementById('prm-qr-wrap').style.display='none';
  document.getElementById('prm-qr-img').src='';
}
function openSharePanel(type){
  const item=type==='folder'?tokenModalFolder:tokenModalFile;
  if(!item)return;
  // Close the Token Modal first — otherwise it stacks underneath privRevealModal
  // (double backdrop, confusing to dismiss). `item` is already captured above.
  document.getElementById('tokenModal').classList.remove('open');
  tokenModalFile=null;tokenModalFolder=null;
  privRevealCtx={id:item._id,type,encrypted:type==='file'&&!!item.encrypted};
  document.getElementById('prm-title').innerHTML=type==='folder'?'Manage Folder Sharing':(item.encrypted?'Manage Encrypted File Sharing '+ICONS.lock:'Manage File Sharing');
  document.getElementById('prm-sub').textContent=item.encrypted
    ?"Regenerating the token keeps the same key — use \"Copy shareable link\" again below to get the updated link"
    :"Update this token\'s expiry, or share it again";
  document.getElementById('prm-token').textContent=item.shareToken||'';
  document.getElementById('prm-expiry-status').textContent=fmtExpiryStatus(item.tokenExpiresAt);
  resetPrivRevealExtras(item.maxViews,item.viewCount);
  document.getElementById('privRevealModal').classList.add('open');
}
function downloadFolderZipFromModal(){
  if(!tokenModalFolder)return;
  const id=tokenModalFolder._id;
  const url=tokenModalFolder.visibility==='private'
    ?`${FOLDERS_API}/${id}/zip?token=${tokenModalFolder.shareToken}`
    :`${FOLDERS_API}/${id}/zip`;
  const a=document.createElement('a');a.href=url;document.body.appendChild(a);a.click();document.body.removeChild(a);
  toast('Preparing ZIP…','info');
}
function closeTokenModal(){
  revokeBlobUrl('hero'); // free the decrypted preview held for the modal's hero image
  document.getElementById('tokenModal').classList.remove('open');
  tokenModalFile=null;
  tokenModalFolder=null;
}
// ── Section switching ──────────────────────────────────────────────────────
function switchSection(sec){
  curSection=sec;
  document.getElementById('filesSection').style.display=sec==='files'?'':'none';
  document.getElementById('foldersSection').style.display=sec==='folders'?'':'none';
  document.getElementById('tab-files').classList.toggle('active',sec==='files');
  document.getElementById('tab-folders').classList.toggle('active',sec==='folders');
  if(sec==='folders')loadFolders();
  if(sec==='files'){curFolder=null;folderCtx=null;}
}
// ── Load + render folders ─────────────────────────────────────────────────
async function loadFolders(){
  try{
    const res=await fetch(FOLDERS_API);
    if(!res.ok)throw new Error();
    const d=await res.json();
    allFolders=d.folders;
    renderFolders();
  }catch{toast('Could not load folders','error');}
}
function renderFolders(){
  const grid=document.getElementById('folderGrid');
  const crumb=document.getElementById('folderCrumb');
  const btnNew=document.getElementById('btnNewFolder');
  const searchInput=document.getElementById('folderSearchInput');
  const btnZip=document.getElementById('btnDownloadAllZip');
  if(curFolder){
    // Defensive filter: backend already excludes private files via populate match,
    // but we filter again here in case of any stale cached data.
    const files=(curFolder.files||[]).filter(x=>(x.visibility||'public')!=='private');
    crumb.innerHTML=`<button class="crumb-back" onclick="backToFolders()"><svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg></button><span class="crumb-sep">Folders</span><span style="color:var(--t3);margin:0 4px">/</span><span>${escH(curFolder.name)}</span>`;
    btnNew.style.display='none';
    searchInput.style.display='none'; // searching folder names doesn't apply once you're inside one
    btnZip.style.display=files.length?'':'none';
    folderCtx=curFolder._id;
    if(!files.length){
      grid.className='';
      grid.innerHTML=`<div class="folder-empty"><div class="empty-ico"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></div><p>This folder is empty.<br>Add files from the <strong>Files</strong> tab.</p></div>`;
    }else{
      grid.className=curV==='grid'?'grid':'list';
      grid.innerHTML='';
      files.forEach((f,i)=>grid.appendChild(curV==='grid'?mkGrid(f,i):mkList(f,i)));
    }
  }else{
    crumb.textContent='All Folders';
    btnNew.style.display='';
    searchInput.style.display='';
    btnZip.style.display='none';
    folderCtx=null;
    const q=folderSearchQ.toLowerCase();
    const visibleFolders=q?allFolders.filter(f=>f.name.toLowerCase().includes(q)):allFolders;
    if(!allFolders.length){
      grid.className='';
      grid.innerHTML=`<div class="folder-empty"><div class="empty-ico"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></div><p>No folders yet.<br>Hit <strong>+ New Folder</strong> to create one.</p></div>`;
    }else if(!visibleFolders.length){
      grid.className='';
      grid.innerHTML=`<div class="folder-empty"><div class="empty-ico"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><p>No folders match "${escH(folderSearchQ)}".</p></div>`;
    }else{
      grid.className='fol-grid';
      grid.innerHTML='';
      visibleFolders.forEach((f,i)=>grid.appendChild(mkFolderCard(f,i)));
    }
  }
}
function downloadCurFolderZip(){
  if(!curFolder)return;
  const url=curFolder.visibility==='private'
    ?`${FOLDERS_API}/${curFolder._id}/zip?token=${curFolder.shareToken}`
    :`${FOLDERS_API}/${curFolder._id}/zip`;
  const a=document.createElement('a');a.href=url;document.body.appendChild(a);a.click();document.body.removeChild(a);
  toast('Preparing ZIP…','info');
}
function mkFolderCard(f,i){
  const cnt=f.fileCount!==undefined?f.fileCount:(f.files?f.files.length:0);
  const d=document.createElement('div');
  d.className='fol-card'+(f.encrypted?' fol-vault':'');d.id=`folder-${f._id}`;d.style.animationDelay=`${Math.min(i,12)*.05}s`;
  const visBtn=f.encrypted
    ?`<button class="cact cact-vis-priv" title="Encrypted vaults always stay private" disabled style="opacity:.4;cursor:not-allowed"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg></button>`
    :`<button class="cact cact-vis-${f.visibility==='public'?'pub':'priv'}" title="${f.visibility==='public'?'Make private':'Click to make public'}" onclick="toggleFolderVis('${f._id}','${f.visibility||'public'}')">${f.visibility==='public'?'<svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>'}</button>`;
  d.innerHTML=`
    <div class="fol-top">
      <div class="fol-ico-wrap">
        <div class="fol-ico">${f.encrypted?'<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>':'<svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>'}</div>
        ${cnt>0?`<span class="fol-count">${cnt>99?'99+':cnt}</span>`:''}
      </div>
      <div class="fol-info">
        <div class="fol-name">${escH(f.name)}</div>
        <div class="fol-meta"><span>${cnt} file${cnt!==1?'s':''}</span><span class="vis-badge vis-${f.visibility==='public'?'pub':'priv'}">${f.visibility==='public'?'Public':'Private'}</span>${f.encrypted?'<span class="vis-badge vault-badge">'+ICONS.lock+' Vault</span>':''}</div>
      </div>
    </div>
    <div class="cact-row" style="padding:8px 14px 12px">
      <button class="cact" title="Open folder" onclick="openFolder('${f._id}')"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></button>
      <button class="cact" title="Copy Token" onclick="copyToken('${f.shareToken||''}')"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></button>
      <button class="cact" title="Rename" onclick="renameFolderPr('${f._id}','${esc(f.name)}')"><svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
      <div class="cact-sep"></div>
      ${visBtn}
      <button class="cact cact-del" title="Delete folder" onclick="delFolderConfirm('${f._id}','${esc(f.name)}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg></button>
    </div>`;
  return d;
}
async function openFolder(id){
  try{
    // Pass shareToken so backend allows owner access to private folders
    const meta=allFolders.find(f=>f._id===id);
    const url=meta?.shareToken?`${FOLDERS_API}/${id}?token=${meta.shareToken}`:`${FOLDERS_API}/${id}`;
    const res=await fetch(url);
    if(!res.ok)throw new Error();
    const d=await res.json();
    curFolder=d.folder;
    rememberItem(d.folder);rememberItems(d.folder.files);
    renderFolders();
  }catch{toast('Could not open folder','error');}
}
function backToFolders(){curFolder=null;folderCtx=null;renderFolders();}
// ── Create folder ─────────────────────────────────────────────────────────
function showCreateFolder(){
  document.getElementById('cfModal').classList.add('open');
  setTimeout(()=>document.getElementById('cfInput').focus(),60);
}
function closeCreateFolder(){
  document.getElementById('cfModal').classList.remove('open');
  document.getElementById('cfInput').value='';
  document.getElementById('cfEncrypted').checked=false;
}
async function submitCreateFolder(){
  const name=document.getElementById('cfInput').value.trim();
  if(!name)return toast('Enter a folder name','error');
  const wantVault=document.getElementById('cfEncrypted').checked;
  const btn=document.getElementById('cfSubmit');
  btn.textContent='…';btn.disabled=true;
  try{
    const res=await fetch(FOLDERS_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,encrypted:wantVault})});
    if(!res.ok)throw new Error();
    const d=await res.json();
    saveManageKey(d.folder&&d.folder._id,d.manageKey);
    allFolders.unshift(d.folder);
    closeCreateFolder();
    renderFolders();
    if(wantVault){
      // Generate the vault's single shared key here, in the browser — this
      // is the ONLY time it's ever created, and (like per-file encryption)
      // it never touches the server. Every file added to this vault later
      // reuses this same key from encKeyCache, each with its own fresh IV.
      const key=await genAesKey();
      encKeyCache.set(d.folder._id,await exportKeyB64url(key));
      refreshVaultSelect(); // so this freshly-created vault is immediately selectable, without needing to re-toggle encryption
      openEncryptedFolderRevealModal(d.folder);
    }else{
      toast(`"${name}" created!`,'success');
    }
  }catch{toast('Failed to create folder','error');}
  finally{btn.textContent='Create';btn.disabled=false;}
}
// Shown right after creating a vault — same "save this now" urgency as the
// per-file encrypted-upload reveal, since this key is the ONLY copy that
// will ever exist outside this browser tab.
function openEncryptedFolderRevealModal(folder){
  rememberItem(folder);
  saveShare({id:folder._id,type:'folder',name:folder.name,token:folder.shareToken,encrypted:true});
  privRevealCtx={id:folder._id,type:'folder',encrypted:true};
  document.getElementById('prm-title').innerHTML='Vault Created '+ICONS.lock+ICONS.key;
  document.getElementById('prm-sub').textContent="Save this link now — every file you add to this vault will be encrypted under this key, and we have no way to recover it if it's lost.";
  document.getElementById('prm-token').textContent=folder.shareToken||'';
  document.getElementById('prm-expiry-status').textContent='Never';
  resetPrivRevealExtras(null,0);
  document.getElementById('privRevealModal').classList.add('open');
  copyPrivLink();
}
// ── Rename + delete folder ────────────────────────────────────────────────
async function renameFolderPr(id,currentName){
  openRename('Rename Folder',currentName,async(name)=>{
    if(name===currentName)return;
    try{
      const res=await fetch(withFileToken(`${FOLDERS_API}/${id}`,findKnownFolder(id)),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
      if(!res.ok)throw new Error();
      const f=allFolders.find(x=>x._id===id);if(f)f.name=name;
      if(curFolder&&curFolder._id===id)curFolder.name=name;
      renderFolders();toast('Renamed!','success');
    }catch{toast('Rename failed','error');}
  });
}
async function delFolderConfirm(id,name){
  openFolderDelConfirm(name,async()=>{
    try{
      const res=await fetch(withFileToken(`${FOLDERS_API}/${id}`,findKnownFolder(id)),{method:'DELETE'});
      if(!res.ok)throw new Error();
      removeShare(id);
      allFolders=allFolders.filter(f=>f._id!==id);
      if(curFolder&&curFolder._id===id){curFolder=null;folderCtx=null;}
      renderFolders();
      // Reload files: deleted folder's files had folderId set; they now need to
      // re-appear in the gallery (backend already set their folderId to null).
      await loadFiles();
      toast('Folder deleted','success');
    }catch{toast('Delete failed','error');}
  });
}
// ── Remove from folder (when in folder detail view) ───────────────────────
async function removeFromFolder(folderId,fileId){
  try{
    const res=await fetch(withFileTokenParam(withFileToken(`${FOLDERS_API}/${folderId}/files/${fileId}`,findKnownFolder(folderId)),fileId),{method:'DELETE'});
    if(!res.ok)throw new Error();
    const file=allFiles.find(f=>f._id===fileId);if(file)file.folderId=null;
    if(curFolder&&curFolder._id===folderId)curFolder.files=curFolder.files.filter(f=>f._id!==fileId);
    const folder=allFolders.find(f=>f._id===folderId);
    if(folder&&folder.fileCount>0)folder.fileCount--;
    renderFolders();toast('Removed from folder','success');
  }catch{toast('Failed to remove','error');}
}
// ── ATF modal (Add to Folder picker) ─────────────────────────────────────
async function showAtf(fileId){
  atfFileId=fileId;
  if(!allFolders.length){
    try{const res=await fetch(FOLDERS_API);if(res.ok){const d=await res.json();allFolders=d.folders;}}catch{}
  }
  renderAtf();
  document.getElementById('atfModal').classList.add('open');
}
function closeAtf(){document.getElementById('atfModal').classList.remove('open');atfFileId=null;atfBulkIds=null;}
document.getElementById('atfModal').addEventListener('click',e=>{if(e.target===document.getElementById('atfModal'))closeAtf();});
document.getElementById('cfModal').addEventListener('click',e=>{if(e.target===document.getElementById('cfModal'))closeCreateFolder();});
function renderAtf(){
  const body=document.getElementById('atfBody');
  const atfFolders=allFolders.filter(f=>!f.encrypted); // vaults only accept direct uploads
  if(!atfFolders.length){
    body.innerHTML=`<div class="atf-empty">No folders yet.<br>Create one first from the <strong>Folders</strong> tab.</div>`;
    return;
  }
  // Bulk mode (multiple files selected): every folder just offers "Add" —
  // showing per-file "already in this folder" state for a mixed batch would
  // need per-file rows, which isn't worth the complexity for this picker.
  if(atfBulkIds){
    body.innerHTML=atfFolders.map(folder=>{
      const cnt=folder.fileCount!==undefined?folder.fileCount:(folder.files?folder.files.length:0);
      return`<div class="atf-item"><div class="atf-item-ico"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></div><div class="atf-item-info"><div class="atf-item-name">${escH(folder.name)}</div><div class="atf-item-count">${cnt} file${cnt!==1?'s':''}</div></div><button class="atf-item-btn atf-btn-add" onclick="doAddToFolder('${folder._id}')">Add</button></div>`;
    }).join('');
    return;
  }
  const file=allFiles.find(f=>f._id===atfFileId);
  body.innerHTML=atfFolders.map(folder=>{
    const inThis=file&&file.folderId&&file.folderId===folder._id;
    const cnt=folder.fileCount!==undefined?folder.fileCount:(folder.files?folder.files.length:0);
    const btn=inThis
      ?`<button class="atf-item-btn atf-btn-rm" onclick="doRemoveFromFolder('${folder._id}')">Remove</button>`
      :`<button class="atf-item-btn atf-btn-add" onclick="doAddToFolder('${folder._id}')">Add</button>`;
    return`<div class="atf-item"><div class="atf-item-ico"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></div><div class="atf-item-info"><div class="atf-item-name">${escH(folder.name)}</div><div class="atf-item-count">${cnt} file${cnt!==1?'s':''}</div></div>${btn}</div>`;
  }).join('');
}
async function showAtfBulk(ids){
  atfBulkIds=ids;atfFileId=null;
  if(!allFolders.length){
    try{const res=await fetch(FOLDERS_API);if(res.ok){const d=await res.json();allFolders=d.folders;}}catch{}
  }
  renderAtf();
  document.getElementById('atfModal').classList.add('open');
}
async function doAddToFolder(folderId){
  if(atfBulkIds){
    const ids=atfBulkIds;
    const results=await Promise.allSettled(ids.map(id=>fetch(withSourceToken(withFileToken(`${FOLDERS_API}/${folderId}/files`,findKnownFolder(folderId)),id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileId:id})})));
    const okCount=results.filter(r=>r.status==='fulfilled'&&r.value.ok).length;
    ids.forEach(id=>{const file=allFiles.find(f=>f._id===id);if(file)file.folderId=folderId;});
    const folder=allFolders.find(f=>f._id===folderId);
    if(folder)folder.fileCount=(folder.fileCount||0)+okCount;
    closeAtf();clearSelection();loadFiles();
    toast(okCount?`Added ${okCount} file${okCount!==1?'s':''} to folder`:'Failed to add files to folder',okCount?'success':'error');
    return;
  }
  const fileId=atfFileId;
  try{
    const res=await fetch(withSourceToken(withFileToken(`${FOLDERS_API}/${folderId}/files`,findKnownFolder(folderId)),fileId),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileId})});
    if(!res.ok)throw new Error();
    const file=allFiles.find(f=>f._id===fileId);if(file)file.folderId=folderId;
    const folder=allFolders.find(f=>f._id===folderId);
    if(folder)folder.fileCount=(folder.fileCount||0)+1;
    closeAtf();reRenderCard(fileId);toast('Added to folder!','success');
  }catch{toast('Failed to add','error');}
}
async function doRemoveFromFolder(folderId){
  const fileId=atfFileId;
  try{
    const res=await fetch(withFileTokenParam(withFileToken(`${FOLDERS_API}/${folderId}/files/${fileId}`,findKnownFolder(folderId)),fileId),{method:'DELETE'});
    if(!res.ok)throw new Error();
    const file=allFiles.find(f=>f._id===fileId);if(file)file.folderId=null;
    const folder=allFolders.find(f=>f._id===folderId);
    if(folder&&folder.fileCount>0)folder.fileCount--;
    closeAtf();reRenderCard(fileId);toast('Removed from folder','success');
  }catch{toast('Failed to remove','error');}
}
function reRenderCard(id){
  const f=allFiles.find(x=>x._id===id);if(!f)return;
  const old=document.getElementById(`card-${id}`);if(!old)return;
  const card=curV==='grid'?mkGrid(f,0):mkList(f,0);
  card.style.animation='none';
  old.replaceWith(card);
}
async function copyToken(token){
  if(!token)return toast('Token not available — try refreshing','error');
  try{
    await navigator.clipboard.writeText(token);
    toast('Token copied to clipboard '+ICONS.check,'success');
  }catch{
    const ta=document.createElement('textarea');
    ta.value=token;ta.style.cssText='position:fixed;left:-9999px;opacity:0';
    document.body.appendChild(ta);ta.select();
    try{document.execCommand('copy');toast('Token copied '+ICONS.check,'success');}
    catch{toast('Token: '+token,'info');}
    document.body.removeChild(ta);
  }
}
async function toggleVis(id,currentVis){
  if(currentVis!=='public')return;
  try{
    const res=await fetch(`${API}/${id}/visibility`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:'private'})});
    if(!res.ok)throw new Error('Server error: '+res.status);
    const d=await res.json();
    // Use the token from the SERVER response — this is the authoritative token
    // stored in MongoDB, not a potentially stale value from the frontend state.
    const token=d.file?.shareToken||'';
    if(!token){toast('Token missing — contact support','error');return;}
    // Capture the name before the file is removed from allFiles just below.
    const fileName=allFiles.find(x=>x._id===id)?.originalName||d.file?.originalName||'File';
    rememberItem(d.file);
    saveShare({id,type:'file',name:fileName,token,encrypted:false});
    // Remove from allFiles so it never re-renders in the gallery
    allFiles=allFiles.filter(x=>x._id!==id);
    const card=document.getElementById(`card-${id}`);
    if(card){card.style.animation='delOut .3s var(--ease) forwards';setTimeout(()=>{card.remove();const n=allFiles.length;document.getElementById('badge').textContent=`${n} file${n!==1?'s':''}`;},320);}
    // Show token reveal popup + auto-copy
    privRevealCtx={id,type:'file'};
    document.getElementById('prm-title').innerHTML='File is now Private '+ICONS.lock;
    document.getElementById('prm-sub').textContent="Save this token — it\'s the only way to access this file";
    document.getElementById('prm-token').textContent=token;
    document.getElementById('prm-expiry-status').textContent='Never';
    resetPrivRevealExtras(null,0);
    document.getElementById('privRevealModal').classList.add('open');
    try{await navigator.clipboard.writeText(token);}catch{/* user can copy manually */}
  }catch(e){toast(e.message||'Failed to update visibility','error');}
}

function copyPrivToken(){
  const token=document.getElementById('prm-token').textContent;
  if(!token)return;
  navigator.clipboard.writeText(token).then(()=>toast('Token copied '+ICONS.check,'success')).catch(()=>toast('Token: '+token,'info'));
}
function fmtExpiry(minutes){
  if(!minutes||minutes<=0)return'never';
  if(minutes<60)return`${minutes}m`;
  if(minutes<1440)return`${Math.round(minutes/60)}h`;
  return`${Math.round(minutes/1440)}d`;
}
async function setPrivExpiry(minutes){
  if(!privRevealCtx.id)return;
  const apiBase=privRevealCtx.type==='folder'?FOLDERS_API:API;
  try{
    const res=await fetch(`${apiBase}/${privRevealCtx.id}/visibility?token=${encodeURIComponent(privToken())}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:'private',expiresIn:minutes})});
    if(!res.ok)throw new Error();
    const d=await res.json();
    const newExpiry=(d.file||d.folder)?.tokenExpiresAt??null;
    // Defensive: keep any still-cached references in sync, in case some future
    // code path reads them without a fresh fetch first.
    if(tokenModalFile&&tokenModalFile._id===privRevealCtx.id)tokenModalFile.tokenExpiresAt=newExpiry;
    if(tokenModalFolder&&tokenModalFolder._id===privRevealCtx.id)tokenModalFolder.tokenExpiresAt=newExpiry;
    if(curFolder&&curFolder._id===privRevealCtx.id)curFolder.tokenExpiresAt=newExpiry;
    document.getElementById('prm-expiry-status').textContent=minutes>0?`${fmtExpiry(minutes)} left`:'Never';
    toast(minutes>0?`Token now expires in ${fmtExpiry(minutes)}`:'Token will never expire','success');
  }catch{toast('Failed to update expiry','error');}
}
async function setPrivMaxViews(maxViews){
  if(!privRevealCtx.id)return;
  const apiBase=privRevealCtx.type==='folder'?FOLDERS_API:API;
  try{
    const res=await fetch(`${apiBase}/${privRevealCtx.id}/visibility?token=${encodeURIComponent(privToken())}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:'private',maxViews})});
    if(!res.ok)throw new Error();
    const d=await res.json();
    const item=d.file||d.folder;
    // Setting a new limit always resets the count server-side — mirror that here.
    if(tokenModalFile&&tokenModalFile._id===privRevealCtx.id){tokenModalFile.maxViews=item?.maxViews??null;tokenModalFile.viewCount=0;}
    if(tokenModalFolder&&tokenModalFolder._id===privRevealCtx.id){tokenModalFolder.maxViews=item?.maxViews??null;tokenModalFolder.viewCount=0;}
    document.getElementById('prm-views-status').textContent=fmtViewsStatus(item?.maxViews,0);
    toast(maxViews>0?`Link now self-destructs after ${maxViews} view${maxViews!==1?'s':''}`:'View limit removed — unlimited access','success');
  }catch{toast('Failed to update view limit','error');}
}
// Renders the share-link QR code entirely client-side (see
// public/js/vendor/qrcode.js) instead of asking the server to render it.
// This matters specifically because an encrypted item's link includes
// #key=... — sending that to a server endpoint as a ?text= query string
// would put the decryption key in the server's access logs, completely
// defeating the point of it being a URL *fragment* in the first place.
// Nothing about this link — encrypted or not — ever leaves the browser now.
function togglePrivQr(){
  const wrap=document.getElementById('prm-qr-wrap'),img=document.getElementById('prm-qr-img');
  const showing=wrap.style.display!=='none';
  if(showing){wrap.style.display='none';return;}
  const token=document.getElementById('prm-token').textContent;
  if(!token)return;
  let link=`${window.location.origin}${window.location.pathname}?token=${token}`;
  // Encrypted files need the key in the link too, or the QR just points to a
  // locked-file prompt instead of unlocking anything — same cached-key
  // constraint copyPrivLink() already works under (see there for why).
  if(privRevealCtx.encrypted){
    const key=encKeyCache.get(privRevealCtx.id);
    if(!key){toast("Decryption key isn't available in this session — use the link you saved when you encrypted this file",'error');return;}
    link+=`#key=${key}`;
  }
  try{
    const qr=qrcode(0,'M');
    qr.addData(link);
    qr.make();
    img.src=qr.createDataURL(6,8);
  }catch{
    toast('Could not generate QR code','error');
    return;
  }
  wrap.style.display='flex';
}
async function regenPrivToken(){
  if(!privRevealCtx.id)return;
  const apiBase=privRevealCtx.type==='folder'?FOLDERS_API:API;
  try{
    const res=await fetch(`${apiBase}/${privRevealCtx.id}/visibility?token=${encodeURIComponent(privToken())}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:'private',regenerateToken:true})});
    if(!res.ok)throw new Error();
    const d=await res.json();
    const item=d.file||d.folder;
    if(!item?.shareToken){toast('Server did not return a new token','error');return;}
    document.getElementById('prm-token').textContent=item.shareToken;
    const known=seenItems.get(privRevealCtx.id);if(known)known.shareToken=item.shareToken;
    rememberItem(item);
    updateShareToken(privRevealCtx.id,item.shareToken);
    // Defensive: keep any still-cached references in sync, in case some future
    // code path reads them without a fresh fetch first.
    if(tokenModalFile&&tokenModalFile._id===privRevealCtx.id)tokenModalFile.shareToken=item.shareToken;
    if(tokenModalFolder&&tokenModalFolder._id===privRevealCtx.id)tokenModalFolder.shareToken=item.shareToken;
    if(curFolder&&curFolder._id===privRevealCtx.id)curFolder.shareToken=item.shareToken;
    try{await navigator.clipboard.writeText(item.shareToken);}catch{}
    toast('New token generated & copied — the old one no longer works','success');
  }catch{toast('Failed to regenerate token','error');}
}
function copyPrivLink(){
  const token=document.getElementById('prm-token').textContent;
  if(!token)return;
  let link=`${window.location.origin}${window.location.pathname}?token=${token}`;
  if(privRevealCtx.encrypted){
    // The key never touched the server, so it only exists in THIS tab's
    // in-memory cache (set at encrypt-upload time) — if that's gone (e.g.
    // the page was refreshed since), we genuinely cannot rebuild the link.
    const key=encKeyCache.get(privRevealCtx.id);
    if(!key){toast("Decryption key isn't available in this session — use the link you saved when you encrypted this file",'error');return;}
    link+=`#key=${key}`;
    navigator.clipboard.writeText(link).then(()=>toast('Encrypted link copied '+ICONS.lock+' — this is the ONLY way to open this file','success')).catch(()=>toast('Link: '+link,'info'));
    return;
  }
  navigator.clipboard.writeText(link).then(()=>toast('Link copied '+ICONS.check+' — opening it auto-fills the token','success')).catch(()=>toast('Link: '+link,'info'));
}
async function toggleFolderVis(id,currentVis){
  if(currentVis!=='public')return;
  try{
    const res=await fetch(`${FOLDERS_API}/${id}/visibility`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:'private'})});
    if(!res.ok)throw new Error('Server error: '+res.status);
    const d=await res.json();
    const token=d.folder?.shareToken||'';
    if(!token){toast('Token missing — contact support','error');return;}
    rememberItem(d.folder);
    saveShare({id,type:'folder',name:d.folder?.name||allFolders.find(x=>x._id===id)?.name||'Folder',token,encrypted:false});
    allFolders=allFolders.filter(x=>x._id!==id);
    if(curFolder&&curFolder._id===id){curFolder=null;folderCtx=null;}
    // Also remove this folder's files from the gallery immediately
    allFiles=allFiles.filter(f=>!f.folderId||f.folderId.toString()!==id);
    renderFolders();renderAll();
    privRevealCtx={id,type:'folder'};
    document.getElementById('prm-title').innerHTML='Folder is now Private '+ICONS.lock;
    document.getElementById('prm-sub').textContent="Save this token — it\'s the only way to access this folder";
    document.getElementById('prm-token').textContent=token;
    document.getElementById('prm-expiry-status').textContent='Never';
    resetPrivRevealExtras(null,0);
    document.getElementById('privRevealModal').classList.add('open');
    try{await navigator.clipboard.writeText(token);}catch{/* user can copy manually */}
  }catch(e){toast(e.message||'Failed to update folder visibility','error');}
}

// ── Private file / folder management (called from token modal) ───────────
// Delete a private file — uses existing delModal for confirmation UX
function delFileFromModal(id){
  const name=tokenModalFile?._realName||tokenModalFile?.originalName||'This file';
  closeTokenModal(); // clears both tokenModalFile and tokenModalFolder
  setTimeout(()=>delFile(id,name),150);
}
// Restore a private file to public — adds it back to allFiles and re-renders gallery
async function renameFilePr(id,currentName){
  // The extension is preserved silently — the user only ever sees/types the base name.
  const ext=getExt(currentName);
  const base=stripExt(currentName);
  openRename('Rename File',base,async(newBase)=>{
    if(newBase===base)return;
    const fullName=newBase+ext;
    try{
      const res=await fetch(withFileToken(`${API}/${id}`,findKnownFile(id)),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:fullName})});
      if(!res.ok)throw new Error();
      const f1=allFiles.find(x=>x._id===id);if(f1)f1.originalName=fullName;
      if(curFolder){const f2=(curFolder.files||[]).find(x=>x._id===id);if(f2)f2.originalName=fullName;}
      renderAll();
      if(curFolder)renderFolders();
      toast('Renamed!','success');
    }catch{toast('Rename failed','error');}
  });
}
async function makeFilePublic(id){
  try{
    const res=await fetch(withFileToken(`${API}/${id}/visibility`,findKnownFile(id)),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:'public'})});
    if(!res.ok)throw new Error();
    // Use loadFiles() — the server is the single source of truth.
    // This correctly handles the edge case where the file's parent folder is private
    // (getAllFiles would exclude it; manual allFiles.unshift would wrongly show it).
    closeTokenModal();
    removeShare(id);
    toast('File is now public '+ICONS.check,'success');
    await loadFiles();
  }catch{toast('Failed to make public','error');}
}
// Delete a folder from token modal — files inside stay in vault, just unlinked
function delFolderFromModal(id){
  const name=tokenModalFolder?.name||'This folder';
  closeTokenModal();
  setTimeout(()=>delFolderConfirm(id,name),150);
}
// Restore a private folder to public — reloads the folders list
async function makeFolderPublic(id){
  try{
    const res=await fetch(withFileToken(`${FOLDERS_API}/${id}/visibility`,findKnownFolder(id)),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:'public'})});
    if(!res.ok)throw new Error();
    closeTokenModal();
    removeShare(id);
    // Reload both: folders list + gallery (folder's files now need to appear)
    await Promise.all([loadFolders(),loadFiles()]);
    toast('Folder is now public '+ICONS.check,'success');
  }catch{toast('Failed to make folder public','error');}
}

// ═══════════════════════════════════════════════════════════════════════
// My Shares — a local, per-browser memory of the private tokens YOU created
//
// A token is the only way back into a private item, and there's no account
// to recover it from — so if the link isn't saved somewhere, the item is
// effectively gone. This keeps a list in THIS browser's localStorage of every
// file/folder you made private (or encrypted) here, so you can always find
// the token again without having to remember it. It never leaves the device:
// nothing is sent to the server, only you can see it, and it disappears if
// browser data is cleared. Decryption keys and the real names of encrypted
// files are deliberately never written here.
// ═══════════════════════════════════════════════════════════════════════
const MY_SHARES_KEY='cv-my-shares';
const MY_SHARES_MAX=200;
function loadShares(){
  try{
    const a=JSON.parse(localStorage.getItem(MY_SHARES_KEY)||'[]');
    return Array.isArray(a)?a.filter(s=>s&&s.id&&s.token):[];
  }catch{return[];}
}
function persistShares(list){
  try{localStorage.setItem(MY_SHARES_KEY,JSON.stringify(list.slice(0,MY_SHARES_MAX)));}
  catch{/* storage full or blocked — this list is a convenience, never essential */}
}
function saveShare({id,type,name,token,encrypted}){
  if(!id||!token)return;
  const list=loadShares().filter(s=>s.id!==id);
  list.unshift({id,type,name:String(name||'').slice(0,200),token,encrypted:!!encrypted,createdAt:Date.now()});
  persistShares(list);
  // One-time pointer so the feature is discoverable the first time it's used.
  try{
    if(!localStorage.getItem('cv-shares-hint')){
      localStorage.setItem('cv-shares-hint','1');
      toast('Saved to My Shares (top bar) — stored in this browser only','info');
    }
  }catch{}
}
function updateShareToken(id,token){
  const list=loadShares();
  const s=list.find(x=>x.id===id);
  if(!s||!token)return; // only refresh entries this browser already tracks
  s.token=token;
  persistShares(list);
  if(document.getElementById('mySharesModal')?.classList.contains('open'))renderMyShares();
}
function removeShare(id){
  const list=loadShares();
  const next=list.filter(s=>s.id!==id);
  if(next.length!==list.length)persistShares(next);
}
function openMyShares(){renderMyShares();document.getElementById('mySharesModal').classList.add('open');}
function closeMyShares(){document.getElementById('mySharesModal').classList.remove('open');}
function renderMyShares(){
  const list=loadShares();
  const body=document.getElementById('msBody');
  document.getElementById('msFoot').style.display=list.length?'flex':'none';
  if(!list.length){
    body.innerHTML='<div class="atf-empty">Nothing saved yet.<br>When you make a file or folder private (or upload something encrypted) from this browser, its token will show up here.</div>';
    return;
  }
  const fileIco='<svg viewBox="0 0 24 24"><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>';
  const folderIco='<svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>';
  body.innerHTML=list.map((s,i)=>{
    const when=new Date(s.createdAt).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
    return `<div class="ms-item">
      <div class="ms-ico">${s.type==='folder'?folderIco:fileIco}</div>
      <div class="ms-info">
        <div class="ms-name" title="${escH(s.name)}">${escH(s.name)}</div>
        <div class="ms-meta"><code class="ms-token">${escH(s.token)}</code><span>${escH(s.type==='folder'?'Folder':'File')} · ${escH(when)}</span>${s.encrypted?'<span class="vis-badge ms-enc">Encrypted</span>':''}</div>
        ${s.encrypted?'<div class="ms-hint">The decryption key isn\'t stored here — use the full link you saved when you created this.</div>':''}
      </div>
      <div class="ms-actions">
        <button class="ms-btn" onclick="copyShareToken(${i})">Copy token</button>
        ${s.encrypted?'':`<button class="ms-btn" onclick="copyShareLink(${i})">Copy link</button>`}
        <button class="ms-btn" onclick="openShare(${i})">Open</button>
        <button class="ms-btn ms-rm" onclick="removeShareAt(${i})" title="Remove from this list (doesn't delete the ${s.type==='folder'?'folder':'file'})">✕</button>
      </div>
    </div>`;
  }).join('');
}
function copyShareToken(i){
  const s=loadShares()[i];if(!s)return;
  navigator.clipboard.writeText(s.token).then(()=>toast('Token copied '+ICONS.check,'success')).catch(()=>toast('Token: '+s.token,'info'));
}
function copyShareLink(i){
  const s=loadShares()[i];if(!s||s.encrypted)return;
  const link=`${window.location.origin}${window.location.pathname}?token=${encodeURIComponent(s.token)}`;
  navigator.clipboard.writeText(link).then(()=>toast('Link copied '+ICONS.check,'success')).catch(()=>toast('Link: '+link,'info'));
}
async function openShare(i){
  const s=loadShares()[i];if(!s)return;
  closeMyShares();
  // Opening an item from your own saved list shouldn't spend one of its views:
  // the by-id route is token-checked but doesn't count one. If that can't be
  // used (no id, expired, or the views are already used up) fall through to the
  // normal token lookup, which shows the proper expired / limit message.
  try{
    if(s.id){
      const base=s.type==='folder'?FOLDERS_API:API;
      const res=await fetch(`${base}/${s.id}?token=${encodeURIComponent(s.token)}`);
      if(res.ok){
        const d=await res.json();
        const item=d.folder||d.file;
        const expired=item&&item.tokenExpiresAt&&new Date(item.tokenExpiresAt)<new Date();
        const spent=item&&item.maxViews&&(item.viewCount||0)>=item.maxViews;
        if(item&&!expired&&!spent){openTokenModal(item,s.type==='folder'?'folder':'file');return;}
      }
    }
  }catch{ /* fall back to the token lookup below */ }
  const input=document.getElementById('tInput');
  if(input)input.value=s.token;
  accessByToken();
}
function removeShareAt(i){
  const list=loadShares();
  list.splice(i,1);
  persistShares(list);
  renderMyShares();
}
function clearMyShares(){
  if(!loadShares().length)return;
  if(!confirm("Remove every saved token from this browser? This only clears this list — it doesn't delete or change any of your files."))return;
  persistShares([]);
  renderMyShares();
}
document.getElementById('mySharesModal').addEventListener('click',e=>{if(e.target===document.getElementById('mySharesModal'))closeMyShares();});

loadFiles();

// ── Token deep-link: ?token=XXXX in the URL auto-fills and triggers access ──
// Generated by "Copy shareable link" in the private-reveal popup — same token
// system underneath, just a convenience so the recipient doesn't have to
// manually copy-paste the raw token into the input box.
//
// #key=XXXX (only present on encrypted-file links) is read here too, into
// pendingDecryptKey, BEFORE the token lookup fires — openEncryptedTokenModal
// checks that variable so an encrypted link unlocks immediately instead of
// prompting the recipient to paste the key by hand. Fragments are never sent
// to the server, so this read is purely local to the browser.
(function(){
  const hashKey=new URLSearchParams(window.location.hash.slice(1)).get('key');
  if(hashKey)pendingDecryptKey=hashKey;
  const t=new URLSearchParams(window.location.search).get('token');
  if(!t)return;
  const input=document.getElementById('tInput');
  if(input)input.value=t;
  // Every token lookup spends one of a view-limited link's views, and a browser
  // refresh would re-run this — so a reload only pre-fills the token; the person
  // presses Access if they really want to open it again.
  const nav=(window.performance&&performance.getEntriesByType)?performance.getEntriesByType('navigation')[0]:null;
  if(nav&&nav.type==='reload'){toast('Token filled in — press Access to open it again','info');return;}
  setTimeout(()=>accessByToken(),350);
})();

// ── Command palette (Ctrl/⌘+K) ───────────────────────────────────────────────
// Registers this page's quick actions with the shared palette (see shared.js).
// Single-key hotkeys above are surfaced here as hints. Everything calls the same
// functions the buttons call, so there is no second code path to keep in sync.
(function(){
  const P=window.CryptexPalette;
  if(!P)return;
  const $=(id)=>document.getElementById(id);
  const focusEl=(id)=>{const el=$(id);if(el){el.scrollIntoView({behavior:'smooth',block:'center'});el.focus();}};
  const filterTab=(f)=>()=>{switchSection('files');document.querySelector('.tab[data-f="'+f+'"]')?.click();$('fc')?.scrollIntoView({behavior:'smooth',block:'start'});};
  const Q='Quick actions',G='Go to',T='Browse by type',A='App';
  const commands=[
    {group:Q,label:'Upload files',keywords:'add file picker choose',icon:'upload',kbd:['U'],run:()=>fInput.click()},
    {group:Q,label:'Upload with end-to-end encryption',keywords:'encrypt e2e private secure',icon:'lock',run:()=>{const t=$('encToggle');if(t&&!t.checked){t.checked=true;t.dispatchEvent(new Event('change',{bubbles:true}));}fInput.click();}},
    {group:Q,label:'Add a link to share',keywords:'url paste website preview',icon:'link',kbd:['L'],run:()=>focusEl('linkInput')},
    {group:Q,label:'Open a private item with a token',keywords:'access code unlock',icon:'key',kbd:['T'],run:()=>focusEl('tInput')},
    {group:Q,label:'New folder',keywords:'create collection',icon:'folderPlus',kbd:['N'],run:()=>showCreateFolder()},
    {group:Q,label:'New encrypted vault',keywords:'folder e2e private secure',icon:'shield',run:()=>{showCreateFolder();const c=$('cfEncrypted');if(c)c.checked=true;}},
    {group:Q,label:'Search files',keywords:'find filter',icon:'search',kbd:['/'],run:()=>focusEl('sInput')},

    {group:G,label:'Files',keywords:'gallery public',icon:'file',run:()=>switchSection('files')},
    {group:G,label:'Folders',keywords:'collections vaults',icon:'folder',run:()=>switchSection('folders')},
    {group:G,label:'My Shares',keywords:'tokens private links saved',icon:'key',run:()=>openMyShares()},
    {group:G,label:'Home page',keywords:'landing cryptex',icon:'home',run:()=>{location.href='/';}},

    {group:T,label:'Images',keywords:'photos png jpg gif',icon:'image',searchOnly:true,run:filterTab('image')},
    {group:T,label:'Videos',keywords:'mp4 movie',icon:'video',searchOnly:true,run:filterTab('video')},
    {group:T,label:'PDFs',keywords:'documents',icon:'file',searchOnly:true,run:filterTab('pdf')},
    {group:T,label:'ZIP archives',keywords:'compressed',icon:'archive',searchOnly:true,run:filterTab('zip')},
    {group:T,label:'Docs',keywords:'word text document',icon:'file',searchOnly:true,run:filterTab('doc')},
    {group:T,label:'Code',keywords:'source script',icon:'code',searchOnly:true,run:filterTab('code')},
    {group:T,label:'Links',keywords:'urls websites',icon:'link',searchOnly:true,run:filterTab('link')},
    {group:T,label:'All files',keywords:'reset clear filter',icon:'file',searchOnly:true,run:filterTab('all')},

    {group:A,label:'Toggle light / dark theme',keywords:'appearance mode',icon:'theme',run:()=>$('themeBtn')?.click()},
    {group:A,label:'Select multiple files',keywords:'bulk selection',icon:'check',searchOnly:true,run:()=>toggleSelectMode()},
    {group:A,label:'Refresh files',keywords:'reload sync',icon:'refresh',searchOnly:true,run:()=>loadFiles()},
    {group:A,label:'API documentation',keywords:'docs openapi swagger',icon:'book',searchOnly:true,run:()=>window.open('/api-docs','_blank','noopener')},
    {group:A,label:'View source on GitHub',keywords:'repo code',icon:'github',run:()=>window.open('https://github.com/Zephyrex21/cryptex-file-sharing','_blank','noopener')}
  ];
  // Matches that depend on what is typed: your files, your folders, and a token.
  const dynamic=(q)=>{
    const low=q.toLowerCase(),out=[];
    allFiles.filter(f=>(f.originalName||'').toLowerCase().includes(low)).slice(0,5).forEach(f=>out.push({
      group:'Files',label:f.originalName,sub:'Show in gallery',icon:'file',
      run:()=>{switchSection('files');const si=$('sInput');si.value=f.originalName;searchQ=f.originalName;renderAll();$('fc')?.scrollIntoView({behavior:'smooth',block:'start'});}
    }));
    allFolders.filter(f=>(f.name||'').toLowerCase().includes(low)).slice(0,4).forEach(f=>out.push({
      group:'Folders',label:f.name,sub:'Open folder',icon:'folder',
      run:()=>{switchSection('folders');openFolder(f._id);}
    }));
    if(/^(?:[a-z0-9]{6}|[a-z0-9]{10}|[a-z0-9]{16})$/i.test(q))out.push({
      group:'Token',label:'Open private item with token “'+q.toLowerCase()+'”',icon:'key',
      run:()=>{$('tInput').value=q;accessByToken();}
    });
    return out;
  };
  // Folders are normally fetched only when the Folders tab is opened, so fetch them
  // (silently, once) the first time the palette opens — otherwise folder search is empty.
  let foldersPrimed=false;
  const onOpen=()=>{
    if(foldersPrimed||allFolders.length)return;
    foldersPrimed=true;
    fetch(FOLDERS_API).then(r=>r.ok?r.json():null).then(d=>{
      if(d&&Array.isArray(d.folders)&&!allFolders.length){allFolders=d.folders;P.refresh();}
    }).catch(()=>{});
  };
  P.register({commands,dynamic,onOpen});
})();
