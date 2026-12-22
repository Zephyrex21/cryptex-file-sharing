// Sharing management, saved links and Vault initialization.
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
        <button class="ms-btn" data-cv-click="copyShareToken(${i})">Copy token</button>
        ${s.encrypted?'':`<button class="ms-btn" data-cv-click="copyShareLink(${i})">Copy link</button>`}
        <button class="ms-btn" data-cv-click="openShare(${i})">Open</button>
        <button class="ms-btn ms-rm" data-cv-click="removeShareAt(${i})" title="Remove from this list (doesn't delete the ${s.type==='folder'?'folder':'file'})">✕</button>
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
    {group:Q,label:'Upload with end-to-end encryption',keywords:'encrypt e2e private secure',icon:'lock',run:()=>{fInput.click();}},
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
