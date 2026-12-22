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
    if(typeof input==='string'&&input.startsWith('/api/')&&/^\/api\/(files|folders)(\/|$)/.test(input)){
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

