// ── Search ─────────────────────────────────────────────────────────────────
// Debounced: without this, every single keystroke was tearing down and
// rebuilding the ENTIRE file grid from scratch (renderAll does c.innerHTML='';
// then re-creates every card, replaying its entrance animation) — the single
// biggest source of typing-lag in the app, especially on a large library or
// on mobile hardware. 180ms is short enough to still feel instant.
let searchDebounceT=null,folderSearchDebounceT=null;
document.getElementById('clearSearch').addEventListener('click',()=>{const input=document.getElementById('sInput');input.value='';clearTimeout(searchDebounceT);searchQ='';document.getElementById('clearSearch').hidden=true;renderAll();input.focus();});
document.getElementById('sInput').addEventListener('input',e=>{
  document.getElementById('clearSearch').hidden=!e.target.value;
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
document.getElementById('privRevealModal').addEventListener('click',e=>{if(e.target===document.getElementById('privRevealModal')&&!waitingForShareAck)document.getElementById('privRevealModal').classList.remove('open');});

// ── Filter ─────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(t=>t.addEventListener('click',()=>{
  document.querySelectorAll('.tab').forEach(x=>{x.classList.remove('active');x.setAttribute('aria-pressed','false');});
  t.classList.add('active');t.setAttribute('aria-pressed','true');curF=t.dataset.f;renderAll();
}));

// ── Sort ───────────────────────────────────────────────────────────────────
const sNames={newest:'Newest',oldest:'Oldest','name-az':'Name A→Z','name-za':'Name Z→A','size-desc':'Largest','size-asc':'Smallest'};
const sortButton=document.getElementById('sortBtn'),sortMenu=document.getElementById('sortMenu');
function setSortMenu(open,focus=false){
  sortMenu.classList.toggle('open',open);
  sortButton.setAttribute('aria-expanded',String(open));
  if(open&&focus)sortMenu.querySelector('.sopt.active')?.focus();
}
sortButton.addEventListener('click',e=>{e.stopPropagation();setSortMenu(!sortMenu.classList.contains('open'),true);});
sortButton.addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setSortMenu(true,true);}});
document.addEventListener('click',()=>setSortMenu(false));
sortMenu.addEventListener('focusout',e=>{if(e.relatedTarget&&!sortMenu.contains(e.relatedTarget)&&e.relatedTarget!==sortButton)setSortMenu(false);});
sortMenu.addEventListener('keydown',e=>{
  const options=[...sortMenu.querySelectorAll('.sopt')],index=options.indexOf(document.activeElement);
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setSortMenu(false);sortButton.focus();}
  else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();options[(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length]?.focus();}
});
document.querySelectorAll('.sopt').forEach(o=>o.addEventListener('click',e=>{
  e.stopPropagation();
  document.querySelectorAll('.sopt').forEach(x=>{x.classList.remove('active');x.setAttribute('aria-pressed','false');});
  o.classList.add('active');o.setAttribute('aria-pressed','true');curS=o.dataset.s;
  document.getElementById('sortLbl').textContent=sNames[curS];
  setSortMenu(false);sortButton.focus();renderAll();
}));

// ── View ───────────────────────────────────────────────────────────────────
document.querySelectorAll('.vtab').forEach(v=>v.addEventListener('click',()=>{
  document.querySelectorAll('.vtab').forEach(x=>{x.classList.remove('active');x.setAttribute('aria-pressed','false');});
  v.classList.add('active');v.setAttribute('aria-pressed','true');curV=v.dataset.v;
  // Preserve select-mode across a grid/list switch — className= replaces
  // the whole class list, so it'd otherwise silently drop out of select
  // mode (and leave the toolbar/checkboxes out of sync) every time.
  document.getElementById('fc').className=(curV==='grid'?'grid':'list')+(selectMode?' select-mode':'');renderAll();
}));

// ── Upload ─────────────────────────────────────────────────────────────────
const fInput=document.getElementById('fInput'),uzone=document.getElementById('uzone'),pickBtn=document.getElementById('pickBtn');
fInput.removeAttribute("accept");
// Populated with encrypted folders we actually hold the key for this
// session (encKeyCache) — a vault we don't have the key to can't be
// uploaded into anyway, so it's never worth listing.
function refreshVaultSelect(){
  const sel=document.getElementById('vaultSelect');
  const current=sel.value;
  // Vaults are private, so the PUBLIC folder list (allFolders) reloads without them;
  // anything we hold a key for is still resolvable from the known-items registry.
  const vaults=[...encKeyCache.keys()].map(id=>findKnownFolder(id)).filter(f=>f&&f.encrypted&&loadManageKeys()[f._id]);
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
uzone.addEventListener('click',e=>{if(!e.target.closest('#pickBtn,#vaultSelectWrap,.encryption-required,#fInput'))fInput.click();});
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
let queue=[],busy=false,batchTotal=0,waitingForShareAck=false;
function resumeEncryptedQueue(){
  if(!waitingForShareAck)return;
  waitingForShareAck=false;
  if(!busy)proc();
}
// Snapshotted per-file at drop/pick time, not read again later — so toggling
// the switch mid-batch never changes files already queued.
function doUpload(f){
  f=normalizeCodeFileType(f);
  const encrypt=true;
  const vaultFolderId=document.getElementById('vaultSelect')?.value||null;
  // The MIME allowlist exists so unencrypted content can be verified against
  // its claimed type server-side (see verifyMagicBytes in the backend). An
  // encrypted upload is opaque ciphertext by definition — the server can't
  // inspect it either way — so that restriction has nothing left to protect
  // once encryption is on, and encrypted mode can accept any file type.
  if(!encrypt&&!ALLOWED.includes(f.type))return toast(`"${f.type}" not supported`,'error');
  if((encrypt?encryptedSizeV3(f.size):f.size)>getLimit(f.type)*1024*1024)return toast(`${f.name} exceeds ${getLimit(f.type)}MB`,'error');
  if(!queue.length&&!busy)batchTotal=0; // starting a fresh batch
  queue.push({file:f,encrypt,vaultFolderId});batchTotal++;proc();
}
function proc(){
  if(busy||waitingForShareAck||!queue.length)return;
  busy=true;const item=queue.shift();const f=item.file;
  const pos=batchTotal-queue.length; // 1-indexed position of this file within the batch
  const pw=document.getElementById('prog'),pf=document.getElementById('pFill'),pn=document.getElementById('pName'),pp=document.getElementById('pPct'),ptr=pw.querySelector('.prog-track');
  pn.textContent=batchTotal>1?`${f.name} · ${pos} of ${batchTotal}`:f.name;
  pf.classList.remove('success');pf.style.width='0%';pp.textContent='0%';pw.classList.add('show');uzone.classList.add('busy');

  uploadEncrypted(f,pos,{pw,pf,pn,pp,ptr},item.vaultFolderId);
}

// ── Encrypted upload ─────────────────────────────────────────────────────
// Encrypts entirely in the browser, THEN uploads the ciphertext — the server
// never sees the plaintext bytes, name, or MIME type of this file. See the
// crypto helpers above and controllers/fileUpload.js for the matching
// server-side contract (which skips content verification here on purpose,
// since it structurally cannot inspect ciphertext).
const vaultKeyAvailable=id=>encKeyCache.has(id);
async function uploadEncrypted(f,pos,ui,vaultFolderId){
  const{pw,pf,pn,pp,ptr}=ui;
  try{
    // Uploads into a vault must present that vault's token (the server rejects
    // anything else) — look it up before spending time encrypting.
    const vaultItem=vaultFolderId?findKnownFolder(vaultFolderId):null;
    if(vaultFolderId&&!(vaultItem&&vaultItem.shareToken&&vaultKeyAvailable(vaultFolderId)&&loadManageKeys()[vaultFolderId])){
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
    const{cipherB64:encryptedName,ivB64:encryptedNameIV}=await encryptString(key,f.name,metadataRole('name'));
    const{cipherB64:encryptedMimeType,ivB64:encryptedMimeTypeIV}=await encryptString(key,f.type||'application/octet-stream',metadataRole('mime'));
    const binding=await metadataBinding({encryptedName,encryptedNameIV,encryptedMimeType,encryptedMimeTypeIV});
    const cipherBlob=await encryptFileChunked(key,f,binding);

    pn.textContent=batchTotal>1?`Uploading ${f.name} · ${pos} of ${batchTotal}…`:`Uploading ${f.name}…`;
    const fd=new FormData();
    // Non-file fields are appended BEFORE the file — multer parses multipart
    // fields in stream order, and the controller needs these already parsed
    // into req.body by the time it validates the file part.
    fd.append('encrypted','true');
    fd.append('encVersion','3');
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
          if(file){waitingForShareAck=true;openEncryptedRevealModal(file);}
        }
      }else{
        let m='Upload failed';try{m=JSON.parse(xhr.responseText).message||m;}catch{}
        toast(m,'error');pw.classList.remove('show');uzone.classList.remove('busy');proc();
      }
    };
    const interrupted=()=>{busy=false;toast('Upload interrupted. The server may have received it; check before retrying.','error');pw.classList.remove('show');uzone.classList.remove('busy');proc();};
    xhr.onerror=interrupted;xhr.ontimeout=interrupted;xhr.onabort=interrupted;
    xhr.open('POST',`${API}/upload`);
    xhr.timeout=240000;
    if(vaultItem&&vaultItem.shareToken){xhr.setRequestHeader('X-Share-Token',vaultItem.shareToken);xhr.setRequestHeader('X-Manage-Key',loadManageKeys()[vaultFolderId]);}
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
  if(['INPUT','TEXTAREA','SELECT','BUTTON'].includes(tag)||e.target.isContentEditable)return;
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

