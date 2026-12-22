/* Delegated UI actions. The data attributes contain only allowlisted action
   names and literal arguments; no JavaScript evaluation or arbitrary method
   dispatch. Strict CSP can therefore block all inline event handlers. */
(() => {
  "use strict";
  const allowed = new Set(["accessByToken", "backToFolders", "bulkDelete", "bulkDownloadZip", "bulkMove", "clearMyShares", "clearSelection", "closeAtf", "closeCreateFolder", "closeLB", "closeMyShares", "closeProp", "closeRename", "closeTokenModal", "copyPrivLink", "copyPrivToken", "copyShareLink", "copyShareToken", "copyToken", "decryptAndDownloadEnc", "decryptAndDownloadVaultFile", "decryptAndPreviewEnc", "delFile", "delFileFromModal", "delFolderConfirm", "delFolderFromModal", "dlFile", "doAddToFolder", "doRemoveFromFolder", "downloadCurFolderZip", "downloadFolderZipFromModal", "lbClick", "loadFiles", "loadOlderFiles", "makeFilePublic", "makeFolderPublic", "navTo", "closeMob", "openFolder", "openMyShares", "openPrev", "openShare", "openSharePanel", "regenPrivToken", "removeFromFolder", "removeShareAt", "renameFilePr", "renameFolderPr", "setPrivExpiry", "setPrivMaxViews", "showAtf", "showCreateFolder", "showMoreFiles", "showProp", "submitCreateFolder", "submitRename", "switchSection", "toggleFolderVis", "togglePrivQr", "toggleSelect", "toggleSelectMode", "toggleVis", "unlockEncryptedFile", "unlockEncryptedVault"]);
  const token = /^(?:'((?:\\.|[^'\\])*)'|(\d+)|(event|this\.checked))/;
  const decode = value => value.replace(/\\(u2028|u2029|n|r|['\\])/g, (_, c) => ({u2028:"\u2028",u2029:"\u2029",n:"\n",r:"\r"}[c] ?? c));
  function invoke(command, event, element) {
    if (!command) return;
    if (command === "event.stopPropagation()") { event.stopPropagation(); return; }
    if (command === "document.getElementById('privRevealModal').classList.remove('open')") {
      document.getElementById("privRevealModal")?.classList.remove("open");
      if (typeof resumeEncryptedQueue === "function") resumeEncryptedQueue();
      return;
    }
    if (command.startsWith("if(event.key===")) {
      const match = /^if\(event\.key==='(Enter|Escape)'\)(.*)$/.exec(command);
      if (!match) return;
      const split = match[2].indexOf(";if(event.key===");
      const first = split < 0 ? match[2] : match[2].slice(0,split);
      if (event.key === match[1]) invoke(first,event,element);
      if (split >= 0) invoke(match[2].slice(split+1),event,element);
      return;
    }
    if (command === "this.style.display='none'" || command === "this.style.display='none';this.nextElementSibling.style.display='flex'") {
      element.style.display="none";
      if (command.includes("nextElementSibling") && element.nextElementSibling) element.nextElementSibling.style.display="flex";
      return;
    }
    // The only compound click operation is navigation + closing mobile menu.
    const nav = /^(navTo\('(home|features|encryption|about)'\));closeMob\(\)$/.exec(command);
    if (nav) { invoke(nav[1],event,element); invoke("closeMob()",event,element); return; }
    const match = /^([A-Za-z][\w]*|window\.open)\((.*)\)$/.exec(command);
    if (!match) return;
    const [, name] = match;
    if (name !== "window.open" && !allowed.has(name)) return;
    const args=[]; let rest=match[2];
    while(rest.length) {
      const part=token.exec(rest);
      if(!part) return;
      args.push(part[1]!==undefined?decode(part[1]):part[2]!==undefined?Number(part[2]):part[3]==="event"?event:element.checked);
      rest=rest.slice(part[0].length);
      if(!rest)break;
      if(!rest.startsWith(","))return;
      rest=rest.slice(1);
    }
    if(name==="window.open"){
      try { const url=new URL(args[0]); if(["http:","https:"].includes(url.protocol)) window.open(url.href,"_blank","noopener"); } catch {}
      return;
    }
    if (typeof window[name] === "function") window[name](...args);
  }
  for (const type of ["click","change","keydown","error"]) {
    document.addEventListener(type,event=>{
      const target=event.target;
      if(!target?.closest)return;
      const element=target.closest("[data-cv-"+type+"]");
      if(!element)return;
      invoke(element.getAttribute("data-cv-"+type),event,element);
    }, type==="error");
  }
})();
