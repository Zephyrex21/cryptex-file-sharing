// ── Section switching ──────────────────────────────────────────────────────
function switchSection(sec){
  curSection=sec;
  document.getElementById('filesSection').style.display=sec==='files'?'':'none';
  document.getElementById('foldersSection').style.display=sec==='folders'?'':'none';
  document.getElementById('tab-files').classList.toggle('active',sec==='files');
  document.getElementById('tab-files').setAttribute('aria-pressed',String(sec==='files'));
  document.getElementById('tab-folders').classList.toggle('active',sec==='folders');
  document.getElementById('tab-folders').setAttribute('aria-pressed',String(sec==='folders'));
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
    crumb.innerHTML=`<button class="crumb-back" data-cv-click="backToFolders()"><svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg></button><span class="crumb-sep">Folders</span><span style="color:var(--t3);margin:0 4px">/</span><span>${escH(curFolder.name)}</span>`;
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
    :`<button class="cact cact-vis-${f.visibility==='public'?'pub':'priv'}" title="${f.visibility==='public'?'Make private':'Click to make public'}" data-cv-click="toggleFolderVis('${f._id}','${f.visibility||'public'}')">${f.visibility==='public'?'<svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>'}</button>`;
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
      <button class="cact" title="Open folder" data-cv-click="openFolder('${f._id}')"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></button>
      <button class="cact" title="Copy Token" data-cv-click="copyToken('${f.shareToken||''}')"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></button>
      <button class="cact" title="Rename" data-cv-click="renameFolderPr('${f._id}','${esc(f.name)}')"><svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
      <div class="cact-sep"></div>
      ${visBtn}
      <button class="cact cact-del" title="Delete folder" data-cv-click="delFolderConfirm('${f._id}','${esc(f.name)}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg></button>
    </div>`;
  filterOwnerActions(d,f,ownerKeys);return d;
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
      if(!res.ok){const body=await res.json().catch(()=>({}));throw new Error(body.message||'Delete failed');}
      removeShare(id);
      allFolders=allFolders.filter(f=>f._id!==id);
      if(curFolder&&curFolder._id===id){curFolder=null;folderCtx=null;}
      renderFolders();
      // Reload files: deleted folder's files had folderId set; they now need to
      // re-appear in the gallery (backend already set their folderId to null).
      await loadFiles();
      toast('Folder deleted','success');
    }catch(e){toast(e.message||'Delete failed','error');}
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
      return`<div class="atf-item"><div class="atf-item-ico"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></div><div class="atf-item-info"><div class="atf-item-name">${escH(folder.name)}</div><div class="atf-item-count">${cnt} file${cnt!==1?'s':''}</div></div><button class="atf-item-btn atf-btn-add" data-cv-click="doAddToFolder('${folder._id}')">Add</button></div>`;
    }).join('');
    return;
  }
  const file=allFiles.find(f=>f._id===atfFileId);
  body.innerHTML=atfFolders.map(folder=>{
    const inThis=file&&file.folderId&&file.folderId===folder._id;
    const cnt=folder.fileCount!==undefined?folder.fileCount:(folder.files?folder.files.length:0);
    const btn=inThis
      ?`<button class="atf-item-btn atf-btn-rm" data-cv-click="doRemoveFromFolder('${folder._id}')">Remove</button>`
      :`<button class="atf-item-btn atf-btn-add" data-cv-click="doAddToFolder('${folder._id}')">Add</button>`;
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
    ids.forEach((id,i)=>{if(results[i].status==='fulfilled'&&results[i].value.ok){const file=allFiles.find(f=>f._id===id);if(file)file.folderId=folderId;}});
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
