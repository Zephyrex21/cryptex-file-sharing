// ── Load ───────────────────────────────────────────────────────────────────
let galleryRevision=0,nextGalleryCursor=null,galleryLoading=false;
const galleryUrl=cursor=>API+'?cursor='+encodeURIComponent(cursor)+'&limit=100';
function updateGalleryPaging(){
  const button=document.getElementById('olderFiles');
  if(button){button.hidden=!nextGalleryCursor;button.disabled=galleryLoading;button.textContent=galleryLoading?'Loading…':'Load older files';}
  document.getElementById('badge').textContent=`${allFiles.length} file${allFiles.length!==1?'s':''}${nextGalleryCursor?' loaded':''}`;
}
async function loadOlderFiles(){
  if(!nextGalleryCursor||galleryLoading)return;
  const revision=galleryRevision,cursor=nextGalleryCursor;
  galleryLoading=true;updateGalleryPaging();
  try{
    const res=await fetch(galleryUrl(cursor));if(!res.ok)throw new Error();
    const data=await res.json();if(revision!==galleryRevision)return;
    const seen=new Set(allFiles.map(f=>f._id));
    for(const file of data.files||[])if(!seen.has(file._id)){seen.add(file._id);allFiles.push(file);}
    nextGalleryCursor=data.nextCursor||null;
    renderAll();
  }catch{if(revision===galleryRevision)toast('Could not load older files — try again','error');}
  finally{if(revision===galleryRevision){galleryLoading=false;updateGalleryPaging();}}
}
async function loadFiles(){
  const revision=++galleryRevision;galleryLoading=true;updateGalleryPaging();
  const btn=document.getElementById('rfBtn'),gallery=document.getElementById('fc');btn.classList.add('spin');gallery.setAttribute('aria-busy','true');
  try{
    const res=await fetch(galleryUrl("start"));if(!res.ok)throw new Error();
    const data=await res.json();if(revision!==galleryRevision)return;allFiles=data.files||[];nextGalleryCursor=data.nextCursor||null;galleryLimit=GALLERY_BATCH;
    if(data.truncated)toast(`Showing the newest ${allFiles.length} files`,'info');
    renderAll();
    updateGalleryPaging();
  }catch{if(revision===galleryRevision){toast('Cannot reach server','error');if(gallery.querySelector('.sk-card')){gallery.innerHTML='<div class="empty"><h3>Could not load your Vault</h3><p>Check your connection and try again.</p><button class="show-more-btn" data-cv-click="loadFiles()">Retry</button></div>';}}}
  finally{if(revision===galleryRevision){galleryLoading=false;updateGalleryPaging();btn.classList.remove('spin');gallery.setAttribute('aria-busy','false');}}
}
const galleryCollator = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
function getDisplay(){
  const q=searchQ.toLowerCase();
  const matches=allFiles.filter(x=>{
    if((x.visibility||'public')==='private')return false;
    const m=x.fileType||'';
    if(q&&!String(x.originalName||'').toLowerCase().includes(q))return false;
    switch(curF){
      case 'image':return isImg(m); case 'video':return isVid(m);
      case 'pdf':return isPdf(m); case 'zip':return m.includes('zip');
      case 'doc':return isDoc(m)||isSheet(m)||isSlide(m);
      case 'code':return isCode(m); case 'link':return isLink(m);
      default:return true;
    }
  });
  const name=f=>String(f.originalName||'');
  if(curS==='name-az'||curS==='name-za'){
    const dir=curS==='name-az'?1:-1;
    return matches.sort((a,b)=>dir*galleryCollator.compare(name(a),name(b)));
  }
  if(curS==='size-desc'||curS==='size-asc'){
    const dir=curS==='size-asc'?1:-1;
    return matches.sort((a,b)=>dir*((a.fileSize||0)-(b.fileSize||0)));
  }
  // Parse dates once, not repeatedly in the sort comparator.
  const dir=curS==='oldest'?1:-1;
  return matches.map(f=>({f,time:Date.parse(f.createdAt)||0})).sort((a,b)=>dir*(a.time-b.time)).map(x=>x.f);
}
function renderAll(){
  const files=getDisplay(),c=document.getElementById('fc');
  document.getElementById('clearSearch').hidden=!document.getElementById('sInput').value;
  const matching=new Set(files.map(f=>f._id));
  // A filter must not leave invisible files selected for a destructive action.
  for(const id of selectedIds)if(!matching.has(id))selectedIds.delete(id);
  updateSelBar();
  document.getElementById('reslbl').textContent=(searchQ||curF!=='all')?`${files.length} result${files.length!==1?'s':''}`:`${files.length} item${files.length!==1?'s':''}`;
  if(nextGalleryCursor)document.getElementById('reslbl').textContent+=' · loaded files only';
  const sig=JSON.stringify([searchQ,curF,curS,curV]);
  if(sig!==gallerySig){gallerySig=sig;galleryLimit=GALLERY_BATCH;}
  if(!files.length){
    c.innerHTML=`<div class="empty"><div class="eico"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15v4c0 1.1.9 2 2 2h14a2 2 0 002-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div><h3>${searchQ||curF!=='all'?'No matching items':'Nothing here yet'}</h3><p>${searchQ||curF!=='all'?'Change your search or file type':'Upload your first file above'}</p></div>`;
    return;
  }
  c.replaceChildren(buildGalleryBatch(files,0,galleryLimit));
}
const GALLERY_BATCH=60;let galleryLimit=GALLERY_BATCH,gallerySig='';
function buildGalleryBatch(files,from,to){
  const fragment=document.createDocumentFragment();
  const ownerKeys=loadManageKeys(); // one localStorage read for the whole batch
  files.slice(from,to).forEach((f,i)=>fragment.append(curV==='grid'?mkGrid(f,i,ownerKeys):mkList(f,i,ownerKeys)));
  if(files.length>to)fragment.append(mkShowMore(files.length-to));
  return fragment;
}
function mkShowMore(remaining){
  const d=document.createElement('div');d.id='showMoreWrap';d.className='show-more-wrap';
  d.innerHTML=`<button class="show-more-btn" type="button" data-cv-click="showMoreFiles()">Show ${Math.min(remaining,GALLERY_BATCH)} more <span>(${remaining} remaining)</span></button>`;
  return d;
}
function showMoreFiles(){
  const files=getDisplay(),c=document.getElementById('fc'),from=galleryLimit;
  galleryLimit+=GALLERY_BATCH;
  document.getElementById('showMoreWrap')?.remove();
  c.append(buildGalleryBatch(files,from,galleryLimit));
  // Keep keyboard users at the newly appended content, not at the top of the page.
  const next=document.getElementById('showMoreWrap')?.querySelector('button');
  if(next)next.focus({preventScroll:true});
  else{const card=document.getElementById(`card-${files[from]?._id}`);if(card){card.tabIndex=-1;card.focus({preventScroll:true});}}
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
  if(isImg(f.fileType))return`<img src="${escH(mediaSrc(f))}" alt="" loading="lazy" decoding="async">`;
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
  if(isImg(f.fileType))return`<img src="${escH(mediaSrc(f))}" alt="" loading="lazy" decoding="async">`;
  const col=isVid(f.fileType)?'lph-vid':isPdf(f.fileType)?'lph-pdf':isZip(f.fileType)?'lph-zip':isDoc(f.fileType)?'lph-doc':isSheet(f.fileType)?'lph-sheet':isSlide(f.fileType)?'lph-slide':isCode(f.fileType)?'lph-code':'lph-file';
  const sc=isVid(f.fileType)?'rgba(255,255,255,.7)':isPdf(f.fileType)?'var(--red)':isZip(f.fileType)?'var(--ylw)':isDoc(f.fileType)?'var(--cyn)':isSheet(f.fileType)?'var(--tel)':isSlide(f.fileType)?'var(--org)':isCode(f.fileType)?'var(--cod)':'var(--t3)';
  const icons={vid:`<polygon points="4,3 13,8 4,13" fill="${sc}"/>`,pdf:`<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" stroke="${sc}" fill="none"/><polyline points="14 2 14 8 20 8" stroke="${sc}" fill="none"/>`,zip:`<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" stroke="${sc}" fill="none"/><polyline points="7 10 12 15 17 10" stroke="${sc}" fill="none"/><line x1="12" y1="15" x2="12" y2="3" stroke="${sc}"/>`,doc:`<path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z" stroke="${sc}" fill="none"/><polyline points="13 2 13 9 20 9" stroke="${sc}" fill="none"/><line x1="8" y1="13" x2="16" y2="13" stroke="${sc}"/><line x1="8" y1="17" x2="16" y2="17" stroke="${sc}"/>`,sheet:`<rect x="3" y="4" width="18" height="16" rx="2" stroke="${sc}" fill="none"/><line x1="3" y1="10" x2="21" y2="10" stroke="${sc}"/><line x1="9" y1="10" x2="9" y2="20" stroke="${sc}"/><line x1="15" y1="10" x2="15" y2="20" stroke="${sc}"/>`,slide:`<rect x="2" y="5" width="20" height="13" rx="2" stroke="${sc}" fill="none"/><line x1="8" y1="21" x2="16" y2="21" stroke="${sc}"/><line x1="12" y1="18" x2="12" y2="21" stroke="${sc}"/>`,code:`<polyline points="9 8 5 12 9 16" stroke="${sc}" fill="none"/><polyline points="15 8 19 12 15 16" stroke="${sc}" fill="none"/>`,file:`<path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z" stroke="${sc}" fill="none"/><polyline points="13 2 13 9 20 9" stroke="${sc}" fill="none"/>`};
  const k=isVid(f.fileType)?'vid':isPdf(f.fileType)?'pdf':isZip(f.fileType)?'zip':isDoc(f.fileType)?'doc':isSheet(f.fileType)?'sheet':isSlide(f.fileType)?'slide':isCode(f.fileType)?'code':'file';
  return`<div class="lfph ${col}"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">${icons[k]}</svg></div>`;
}

const isLink=m=>m==='text/x-url';
function filterOwnerActions(root,item,ownerKeys=loadManageKeys()){
  if(!root||!item||ownerKeys[item._id])return;
  for(const button of root.querySelectorAll('[data-cv-click]')){
    const action=button.getAttribute('data-cv-click');
    if(/^(renameFilePr|renameFolderPr|delFile|delFolderConfirm|delFileFromModal|delFolderFromModal|toggleVis|toggleFolderVis|showAtf|removeFromFolder|makeFilePublic|makeFolderPublic|openSharePanel)\(/.test(action))button.hidden=true;
  }
}
function mkActionsGrid(f,v,primaryBtn){
  return`<div class="cact-row">
    ${primaryBtn}
    <button class="cact" title="Copy Token" data-cv-click="copyToken('${f.shareToken||''}')"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></button>
    <button class="cact" title="Properties" data-cv-click="showProp('${f._id}')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></button>
    <button class="cact" title="Rename" data-cv-click="renameFilePr('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
    <div class="cact-sep"></div>
    <button class="cact cact-vis-${v==='public'?'pub':'priv'}" id="visBtn-${f._id}" title="${v==='public'?'Make private':'Click to make public'}" data-cv-click="toggleVis('${f._id}','${v}')">${v==='public'?'<svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>'}</button>
    <button class="cact" title="${(folderCtx||f.folderId)?'Remove from folder':'Add to folder'}" data-cv-click="${(folderCtx||f.folderId)?`removeFromFolder('${folderCtx||f.folderId}','${f._id}')`:`showAtf('${f._id}')`}"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></button>
    <button class="cact cact-del" title="Delete" data-cv-click="delFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg></button>
  </div>`;
}
function mkActionsList(f,v,primaryBtn){
  return`<div class="lacts">
    ${primaryBtn}
    <button class="lact la-tok" title="Copy Token" data-cv-click="copyToken('${f.shareToken||''}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></button>
    <button class="lact" title="Properties" data-cv-click="showProp('${f._id}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></button>
    <button class="lact" title="Rename" data-cv-click="renameFilePr('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
    <button class="lact la-vis-${v==='public'?'pub':'priv'}" id="visBtn-${f._id}" title="${v==='public'?'Public — click to make private':'Private — click to make public'}" data-cv-click="toggleVis('${f._id}','${v}')">${v==='public'?'<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>'}</button>
    <button class="lact ${(folderCtx||f.folderId)?'la-rmfolder':'la-folder'}" title="${(folderCtx||f.folderId)?'Remove from folder':'Add to folder'}" data-cv-click="${(folderCtx||f.folderId)?`removeFromFolder('${folderCtx||f.folderId}','${f._id}')`:`showAtf('${f._id}')`}"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></button>
    <button class="lact la-del" title="Delete" data-cv-click="delFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg></button>
  </div>`;
}
const DL_BTN_GRID=(f)=>`<button class="cact" title="Download" data-cv-click="dlFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.88 18.09A5 5 0 0018 9h-1.26A8 8 0 103 16.29"/></svg></button>`;
const OPEN_BTN_GRID=(f)=>`<button class="cact" title="Open Link" data-cv-click="window.open('${esc(f.linkUrl)}','_blank','noopener')"><svg viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></button>`;
const DL_BTN_LIST=(f)=>`<button class="lact la-dl" title="Download" data-cv-click="dlFile('${f._id}','${esc(f.originalName)}')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="12" x2="12" y2="21"/></svg></button>`;
const OPEN_BTN_LIST=(f)=>`<button class="lact la-dl" title="Open Link" data-cv-click="window.open('${esc(f.linkUrl)}','_blank','noopener')"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></button>`;

// ── Bulk selection ───────────────────────────────────────────────────────
// Selection state lives entirely client-side (a Set of file IDs) — nothing
// server-side needs to know a "selection" exists, only the eventual batch
// action (delete/zip/move) does.
let selectMode=false;
const selectedIds=new Set();
const SEL_CHECK=(id)=>`<label class="sel-check" data-cv-click="event.stopPropagation()"><input type="checkbox" ${selectedIds.has(id)?'checked':''} data-cv-change="toggleSelect('${id}',this.checked)"/><span></span></label>`;
function toggleSelectMode(){
  selectMode=!selectMode;
  document.getElementById('fc').classList.toggle('select-mode',selectMode);
  document.getElementById('selectModeBtn').classList.toggle('active',selectMode);
  document.getElementById('selectModeBtn').setAttribute('aria-pressed',String(selectMode));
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

function mkGrid(f,i,ownerKeys){
  const type=tc(f.fileType),label=tl(f.fileType);
  const d=document.createElement('div');
  const v=f.visibility||'public';
  d.className='fcard';d.id=`card-${f._id}`;d.style.animationDelay=`${Math.min(i,12)*.05}s`;
  if(isLink(f.fileType)){
    d.innerHTML=`
      ${SEL_CHECK(f._id)}
      <div class="cthumb clink-thumb" data-cv-click="window.open('${esc(f.linkUrl)}','_blank','noopener')" style="cursor:pointer">
        ${isRecent(f.createdAt)?'<span class="new-badge">NEW</span>':''}
        ${f.linkImage?`<img src="${escH(f.linkImage.startsWith("/api/")?withReadToken(f.linkImage,f):f.linkImage)}" alt="" loading="lazy" decoding="async" data-cv-error="this.style.display='none';this.nextElementSibling.style.display='flex'">`:''}
        <div class="clink-fallback" style="${f.linkImage?'display:none':'display:flex'}"><svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg></div>
        <span class="thbadge tb-link">LINK</span>
      </div>
      <div class="cbody">
        <div class="cname" title="${escH(f.originalName)}">${escH(f.originalName)}</div>
        <div class="cmeta"><span class="tpill tp-link">LINK</span><span class="dot"></span><span>${escH(f.linkDomain||'')}</span><span class="dot"></span><span>${fmtDt(f.createdAt)}</span><span class="dot"></span><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span></div>
        ${mkActionsGrid(f,v,OPEN_BTN_GRID(f))}
      </div>`;
    filterOwnerActions(d,f,ownerKeys);return d;
  }
  const canP=isImg(f.fileType)||isVid(f.fileType)||isPdf(f.fileType);
  d.innerHTML=`
    ${SEL_CHECK(f._id)}
    <div class="cthumb" data-cv-click="${canP?`openPrev('${f._id}')`:''}" style="cursor:${canP?'pointer':'default'}">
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
  filterOwnerActions(d,f,ownerKeys);return d;
}
function mkList(f,i,ownerKeys){
  const type=tc(f.fileType),label=tl(f.fileType);
  const d=document.createElement('div');
  const v=f.visibility||'public';
  d.className='fcard';d.id=`card-${f._id}`;d.style.animationDelay=`${Math.min(i,12)*.04}s`;
  if(isLink(f.fileType)){
    d.innerHTML=`
      <div class="lrow">
        ${SEL_CHECK(f._id)}
        <div class="lthumb llink-thumb" data-cv-click="window.open('${esc(f.linkUrl)}','_blank','noopener')" style="cursor:pointer">${f.linkImage?`<img src="${escH(f.linkImage.startsWith("/api/")?withReadToken(f.linkImage,f):f.linkImage)}" alt="" loading="lazy" decoding="async" data-cv-error="this.style.display='none'">`:`<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>`}</div>
        <div class="linfo">
          <div class="lname" title="${escH(f.originalName)}">${escH(f.originalName)}${isRecent(f.createdAt)?'<span class="new-badge-list">NEW</span>':''}</div>
          <div class="lmeta"><span class="tpill tp-link">LINK</span><span>${escH(f.linkDomain||'')}</span><span>·</span><span>${fmtDt(f.createdAt)}</span><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span></div>
        </div>
        ${mkActionsList(f,v,OPEN_BTN_LIST(f))}
      </div>`;
    filterOwnerActions(d,f,ownerKeys);return d;
  }
  const canP=isImg(f.fileType)||isVid(f.fileType)||isPdf(f.fileType);
  d.innerHTML=`
    <div class="lrow">
      ${SEL_CHECK(f._id)}
      <div class="lthumb" data-cv-click="${canP?`openPrev('${f._id}')`:''}" style="cursor:${canP?'pointer':'default'}">${mkLThumb(f)}</div>
      <div class="linfo">
        <div class="lname" title="${escH(f.originalName)}">${escH(stripExt(f.originalName))}${isRecent(f.createdAt)?'<span class="new-badge-list">NEW</span>':''}</div>
        <div class="lmeta"><span class="tpill tp-${type}">${label}</span><span>${fmtSz(f.fileSize)}</span><span>·</span><span>${fmtDt(f.createdAt)}</span><span class="vis-badge vis-${v==='public'?'pub':'priv'}">${v==='public'?'Public':'Private'}</span></div>
      </div>
      ${mkActionsList(f,v,DL_BTN_LIST(f))}
    </div>`;
  filterOwnerActions(d,f,ownerKeys);return d;
}

