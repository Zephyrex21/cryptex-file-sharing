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
  if(['INPUT','TEXTAREA','SELECT','BUTTON'].includes(tag)||e.target.isContentEditable)return;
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
const galleryDateFormatter=new Intl.DateTimeFormat('en',{month:'short',day:'numeric',year:'numeric'});
function fmtDt(d){if(!d)return'';const t=Date.parse(d);return Number.isFinite(t)?galleryDateFormatter.format(t):''}
// HTML-escape: for text nodes and quoted attribute values (titles, names,
// src URLs, anything shown rather than executed). Escapes & too, so a name or
// URL containing "&copy" or "&lt;" displays/works literally instead of being
// half-interpreted as an HTML entity.
function escH(s){return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
// For values dropped inside a single-quoted JS string in an inline handler,
// e.g. data-cv-click="delFile('${f._id}','${esc(name)}')". Two layers, in this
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

