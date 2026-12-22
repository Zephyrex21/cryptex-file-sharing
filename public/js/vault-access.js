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
const tinfoToken=(token)=>`<div class="tinfo-item full"><div class="tinfo-label">Share Token</div><div class="tinfo-value mono">${escH(token||'-')}${token?`<button class="tinfo-copy-btn" data-cv-click="copyToken('${esc(token)}')" title="Copy token"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg></button>`:''}</div></div>`;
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
      ?`<button class="tmodal-primary-btn" data-cv-click="window.open('${esc(f.linkUrl)}','_blank','noopener')"><svg viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>Open Link</button>`
      :`<button class="tmodal-primary-btn" data-cv-click="dlFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.88 18.09A5 5 0 0018 9h-1.26A8 8 0 103 16.29"/></svg>Download</button>`;
    ft.innerHTML=primaryBtn+(v==='private'?`<div class="tmodal-secondary-row"><button class="tmodal-sec-btn" data-cv-click="openSharePanel('file')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn" data-cv-click="makeFilePublic('${f._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Make Public</button><button class="tmodal-sec-btn danger" data-cv-click="delFileFromModal('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`:'');
    filterOwnerActions(ft,f);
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
      ?`<div class="tmodal-file-list">${files.map(f=>`<div class="tmodal-file-row"><span class="tmodal-file-name" title="${escH(f.originalName)}">${escH(stripExt(f.originalName))}</span><span class="tmodal-file-meta">${isLink(f.fileType)?escH(f.linkDomain||'Link'):fmtSz(f.fileSize)}</span><button class="tmodal-dl-btn" data-cv-click="${isLink(f.fileType)?`window.open('${esc(f.linkUrl)}','_blank','noopener')`:`dlFile('${f._id}','${esc(f.originalName)}')`}" title="${isLink(f.fileType)?'Open Link':'Download'}">${isLink(f.fileType)?`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg>`}</button></div>`).join('')}</div>`
      :`<div style="text-align:center;padding:24px 0;color:var(--t3);font-size:14px">This folder is empty</div>`);
    ft.innerHTML=(files.length?`<button class="tmodal-primary-btn" data-cv-click="downloadFolderZipFromModal()"><svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Download All as ZIP</button>`:'')+(v==='private'?`<div class="tmodal-secondary-row"><button class="tmodal-sec-btn" data-cv-click="openSharePanel('folder')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn" data-cv-click="makeFolderPublic('${folder._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Make Public</button><button class="tmodal-sec-btn danger" data-cv-click="delFolderFromModal('${folder._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`:'');
    filterOwnerActions(ft,folder);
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
      refreshVaultSelect();
      scrubKeyFromUrl();
      document.getElementById('tokenModal').classList.add('open');
      return;
    }catch{ /* fall through to the manual-key prompt below — key was wrong/stale */ }
  }

  setTmodalHero('lock');
  hd.innerHTML=`<div class="tmodal-title-lg">${escH(folder.name)}</div><div class="tmodal-badges"><span class="vis-badge vis-priv">${ICONS.lock} Encrypted Vault</span></div>`;
  bd.innerHTML=`<div class="enc-unlock"><p>This is an encrypted vault — every file inside shares one key, unreadable without it.</p><input id="encKeyInput" type="text" placeholder="Paste decryption key…" autocomplete="off" spellcheck="false" data-cv-keydown="if(event.key==='Enter')unlockEncryptedVault('${folder._id}')"/></div>`;
  ft.innerHTML=`<button class="tmodal-primary-btn" data-cv-click="unlockEncryptedVault('${folder._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Unlock Vault</button><div class="tmodal-secondary-row"><button class="tmodal-sec-btn" data-cv-click="openSharePanel('folder')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" data-cv-click="delFolderFromModal('${folder._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;
    filterOwnerActions(ft,folder);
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
    refreshVaultSelect();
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
      const realName=await decryptFileMetadata(key,f,'name');
      const realType=await decryptFileMetadata(key,f,'mime');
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
    ?`<div class="tmodal-file-list">${decrypted.map(f=>`<div class="tmodal-file-row"><span class="tmodal-file-name" title="${escH(f._realName)}">${escH(stripExt(f._realName))}</span><span class="tmodal-file-meta">${fmtSz(f.fileSize)}</span><button class="tmodal-dl-btn" data-cv-click="decryptAndDownloadVaultFile('${f._id}')" title="Decrypt & Download"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg></button></div>`).join('')}</div>`
    :`<div style="text-align:center;padding:24px 0;color:var(--t3);font-size:14px">This vault is empty</div>`)
    +(unreadable?`<div style="margin-top:10px;font-size:12px;color:var(--t2);text-align:center">⚠ ${unreadable} file${unreadable!==1?'s':''} in this vault couldn't be decrypted with this key and ${unreadable!==1?'were':'was'} skipped.</div>`:'')
    +`<div style="margin-top:12px;font-size:12px;color:var(--t3);text-align:center">${ICONS.lock} Decrypted locally — the server never sees the plaintext.</div>`;
  ft.innerHTML=`<div class="tmodal-secondary-row"><button class="tmodal-sec-btn" data-cv-click="openSharePanel('folder')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" data-cv-click="delFolderFromModal('${folder._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;
    filterOwnerActions(ft,folder);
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
  bd.innerHTML=`<div class="enc-unlock"><p>This file is end-to-end encrypted — its name and contents are unreadable without the decryption key from its share link.</p><input id="encKeyInput" type="text" placeholder="Paste decryption key…" autocomplete="off" spellcheck="false" data-cv-keydown="if(event.key==='Enter')unlockEncryptedFile('${f._id}')"/></div>`;
  ft.innerHTML=`<button class="tmodal-primary-btn" data-cv-click="unlockEncryptedFile('${f._id}')"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>Unlock</button><div class="tmodal-secondary-row"><button class="tmodal-sec-btn" data-cv-click="openSharePanel('file')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" data-cv-click="delFileFromModal('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;
    filterOwnerActions(ft,f);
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
  const realName=await decryptFileMetadata(key,f,'name');
  const realType=await decryptFileMetadata(key,f,'mime');
  f._decKeyStr=keyStr;f._realName=realName;f._realType=realType; // stashed for download/preview below

  const hd=document.getElementById('tmodalHead'),bd=document.getElementById('tmodalBody'),ft=document.getElementById('tmodalFoot');
  const t=tc(realType),label=tl(realType);
  const canP=isImg(realType)||isVid(realType)||isPdf(realType);

  setTmodalHero(t);
  hd.innerHTML=`<div class="tmodal-title-lg" title="${escH(realName)}">${escH(stripExt(realName))}</div><div class="tmodal-badges"><span class="vis-badge vis-priv">${ICONS.lock} E2E Encrypted</span><span style="font-size:12px;color:var(--t2)">${escH(label)}</span></div>`;
  bd.innerHTML=`<div class="tmodal-info-grid">${tinfo('Size',fmtSz(f.fileSize))}${tinfo('Type',typeHuman(realType))}${tinfo('Uploaded',f.createdAt?new Date(f.createdAt).toLocaleString('en',{dateStyle:'medium',timeStyle:'short'}):'-',true)}${privacyInfoRows(f)}</div><div style="margin-top:12px;font-size:12px;color:var(--t3);text-align:center">${ICONS.lock} Decrypted locally — the server never sees the plaintext.</div>`;
  const previewBtn=canP?`<button class="tmodal-sec-btn" data-cv-click="decryptAndPreviewEnc('${f._id}')"><svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>Preview</button>`:'';
  ft.innerHTML=`<button class="tmodal-primary-btn" data-cv-click="decryptAndDownloadEnc('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg>Decrypt & Download</button><div class="tmodal-secondary-row">${previewBtn}<button class="tmodal-sec-btn" data-cv-click="openSharePanel('file')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 10v6M4.22 4.22l4.24 4.24m7.08 7.08l4.24 4.24M1 12h6m10 0h6M4.22 19.78l4.24-4.24m7.08-7.08l4.24-4.24"/></svg>Manage</button><button class="tmodal-sec-btn danger" data-cv-click="delFileFromModal('${f._id}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Delete</button></div>`;
    filterOwnerActions(ft,f);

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
  if(!loadManageKeys()[item._id])return toast('Only the creator can manage this share','error');
  // Close the Token Modal first — otherwise it stacks underneath privRevealModal
  // (double backdrop, confusing to dismiss). `item` is already captured above.
  document.getElementById('tokenModal').classList.remove('open');
  tokenModalFile=null;tokenModalFolder=null;
  privRevealCtx={id:item._id,type,encrypted:!!item.encrypted};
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
