(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const MAX_SELECTION = 20;
  let credential = "", cursor = null, generation = 0, busy = false, idleTimer, detailId = null;
  let inventory = new Map(), selected = new Set(), activity = [], activeQuery = "";
  const status = text => { $("status").textContent = text; };
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; };
  const formatBytes = n => !Number.isFinite(n) ? "—" : n >= 1073741824 ? (n / 1073741824).toFixed(2) + " GB" : n >= 1048576 ? (n / 1048576).toFixed(2) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B";
  const formatDate = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "Unknown";
  function setBusy(value) {
    busy = value;
    for (const el of $("filters").elements) el.disabled = value;
    for (const id of ["refresh", "more", "export", "select-all", "delete-detail"]) $(id).disabled = value;
    for (const el of $("items").querySelectorAll("button,input")) el.disabled = value;
    $("bulk-delete").disabled = value || !selected.size;
  }
  function resetIdle() {
    clearTimeout(idleTimer);
    if (credential) idleTimer = setTimeout(() => lock("Session expired. Unlock again."), 15 * 60 * 1000);
  }
  function lock(message = "Locked.") {
    credential = ""; cursor = null; generation++; activeQuery = ""; clearTimeout(idleTimer);
    inventory.clear(); selected.clear(); activity = []; detailId = null;
    $("items").replaceChildren(); $("activity-list").textContent = "No actions yet.";
    $("detail-fields").replaceChildren(); if ($("details").open) $("details").close();
    $("health-fields").replaceChildren(node("dt","Storage privacy"),node("dd","Not checked"));
    $("workspace").hidden = true; $("gate").hidden = false; $("lock").hidden = true;
    $("session").classList.remove("active"); $("session").lastChild.textContent = " Locked";
    $("key").value = ""; $("key").type = "password"; $("reveal").textContent = "Show"; $("reveal").setAttribute("aria-label","Show access key");
    $("filters").reset(); $("more").hidden = true; $("empty").hidden = true;
    for (const id of ["total","encrypted","links","storage"]) $(id).textContent = "—";
    $("public-note").textContent = "Public and restricted items"; $("quota-note").textContent = "Metadata estimate, not provider billing"; $("quota").hidden = true;
    setBusy(false); updateSelection(); status(message); $("key").focus();
  }
  async function request(path, options = {}) {
    const res = await fetch("/api/moderation" + path, {
      ...options, credentials: "omit", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Admin-Key": credential },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.message || "Request failed"); e.status = res.status; throw e; }
    return data;
  }
  function handleError(e) {
    if (e.status === 401 || e.status === 503) lock(e.message);
    else status(e.message);
  }
  function updateSelection() {
    $("selected-count").textContent = selected.size + " selected";
    $("select-all").checked = selected.size > 0 && selected.size === Math.min(inventory.size,MAX_SELECTION);
    $("select-all").indeterminate = selected.size > 0 && !$("select-all").checked;
    $("bulk-delete").disabled = busy || selected.size === 0;
    for (const checkbox of $("items").querySelectorAll("input[type=checkbox]")) checkbox.checked = selected.has(checkbox.dataset.id);
  }
  function addActivity(message) {
    activity.unshift({ message, time: new Date().toLocaleTimeString() }); activity = activity.slice(0, 50); renderActivity();
  }
  function renderActivity() {
    $("activity-list").replaceChildren();
    if (!activity.length) { $("activity-list").textContent = "No actions yet."; return; }
    for (const event of activity) {
      const row = node("div", undefined, "event"); row.append(node("span",event.message),node("time",event.time)); $("activity-list").append(row);
    }
  }
  async function copyId(id) {
    try { await navigator.clipboard.writeText(id); status("Item ID copied."); }
    catch { status("Clipboard unavailable. Select the item ID in Details."); }
  }
  function showDetails(id) {
    const item = inventory.get(id); if (!item || busy) return;
    detailId = id; $("detail-fields").replaceChildren();
    const rows = [["Label", item.label || "Unnamed item"], ["Item ID", item.id], ["Type", item.kind], ["Visibility", item.visibility], ["Encryption", item.encrypted ? "End-to-end encrypted" : "Unencrypted"], ["Recorded size", formatBytes(item.bytes)], ["Created", formatDate(item.createdAt)]];
    for (const [label,value] of rows) $("detail-fields").append(node("dt",label),node("dd",value));
    $("details").showModal();
  }
  function renderItem(item) {
    const row = node("article",undefined,"item"); row.dataset.id = item.id;
    const main = node("div",undefined,"item-main"), checkbox = node("input"); checkbox.type = "checkbox"; checkbox.dataset.id = item.id; checkbox.setAttribute("aria-label","Select item " + item.id);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked && selected.size >= MAX_SELECTION) { checkbox.checked = false; status("Select at most 20 items per operation."); return; }
      if (checkbox.checked) selected.add(item.id); else selected.delete(item.id); updateSelection();
    });
    const details = node("div"); details.append(node("strong",item.label || "Unnamed item"),node("div",item.id,"meta"));
    const tags = node("div",undefined,"tags");
    tags.append(node("span",item.kind === "link" ? "Bookmark" : "File","tag"),node("span",item.visibility || "unknown","tag"),node("span",item.encrypted ? "Encrypted" : "Unencrypted",item.encrypted ? "tag protected" : "tag"));
    details.append(tags); main.append(checkbox, details);
    const actions = node("div",undefined,"row-actions");
    const inspect = node("button","Details"), copy = node("button","Copy ID"), del = node("button","Delete","danger");
    inspect.addEventListener("click",()=>showDetails(item.id)); copy.addEventListener("click",()=>copyId(item.id)); del.addEventListener("click",()=>deleteItems([item.id]));
    actions.append(inspect,copy,del);
    row.append(main,node("span",formatBytes(item.bytes),"cell"),node("span",formatDate(item.createdAt),"cell"),actions);
    return row;
  }
  function renderInventory() {
    $("items").replaceChildren(...Array.from(inventory.values(),renderItem));
    $("empty").hidden = inventory.size !== 0;
    $("more").hidden = !cursor;
    $("loaded").textContent = inventory.size + " loaded" + (cursor ? " · more available" : " · end of results");
    $("inventory-note").textContent = activeQuery && activeQuery !== "sort=newest" ? "Filtered inventory · private names are never searchable." : "All stored items · private names remain hidden.";
    updateSelection(); setBusy(busy);
  }
  function queryFromControls() {
    const p = new URLSearchParams();
    const q = $("search").value.trim(); if(q) p.set("q",q);
    for (const key of ["kind","visibility","encryption","sort"]) if ($(key).value) p.set(key,$(key).value);
    return p.toString();
  }
  async function refreshStats(current) {
    try {
      const s = await request("/stats"); if (current !== generation) return;
      $("total").textContent = s.total; $("encrypted").textContent = s.encrypted; $("links").textContent = s.links;
      $("storage").textContent = formatBytes(s.bytes); $("public-note").textContent = s.public + " public · " + (s.total - s.public) + " restricted";
      $("quota").hidden = !s.capBytes; $("quota").value = s.capBytes ? Math.min(100, s.bytes / s.capBytes * 100) : 0;
      $("quota-note").textContent = s.capBytes ? "of " + formatBytes(s.capBytes) + " configured quota · estimate" : "Metadata estimate";
    } catch (e) {
      if (current !== generation) return;
      if (e.status === 401 || e.status === 503) { handleError(e); return; }
      for (const id of ["total","encrypted","links","storage"]) $(id).textContent = "—";
      $("public-note").textContent = "Statistics unavailable"; $("quota").hidden = true;
      $("quota-note").textContent = "Statistics unavailable";
    }
  }
  async function checkHealth() {
    if (!credential) return;
    const current = generation, button = $("check-health");
    button.disabled = true;
    try {
      const h = await request("/health");
      if (current !== generation) return;
      const privacy = h.bucketPrivacy === "private" ? "Private" : h.bucketPrivacy === "public" ? "Public — action required" : "Unknown — verify in Supabase";
      const fields = [["Storage privacy",privacy],["Signed reads",h.signedReads?"Enabled":"Disabled"],["Quota coordination",h.quotaMode==="shared"?"Shared MongoDB":h.quotaMode==="local"?"Local process":"Unknown"],["Pending cleanup",String(h.pendingCleanup)],["Due for retry",String(h.dueCleanup)],["Checked",formatDate(h.checkedAt)]];
      $("health-fields").replaceChildren(...fields.flatMap(([k,v])=>[node("dt",k),node("dd",v)]));
    } catch (e) {
      if (current === generation) $("health-fields").replaceChildren(node("dt","Diagnostics"),node("dd","Unavailable — retry later"));
    } finally { button.disabled = false; }
  }
  $("check-health").addEventListener("click",checkHealth);
  async function load(append = false) {
    if (busy || !credential || (append && !cursor)) return;
    const current = generation; setBusy(true); status("Loading inventory…");
    try {
      const query = append ? activeQuery : queryFromControls();
      const p = new URLSearchParams(query); if (append) p.set("before",cursor);
      const data = await request("/files?" + p.toString());
      if (current !== generation) return;
      if (!append) { inventory.clear(); selected.clear(); activeQuery = query; }
      for (const item of data.items) inventory.set(item.id,item);
      cursor = data.nextCursor;
      renderInventory();
      $("workspace").hidden = false; $("gate").hidden = true; $("lock").hidden = false;
      $("session").classList.add("active"); $("session").lastChild.textContent = " Unlocked";
      status(inventory.size ? "" : "No matching items.");
      if (!append) await refreshStats(current);
    } catch(e) { if (current === generation) { handleError(e); if ($("workspace").hidden && credential) lock(e.message); } }
    finally { if (current === generation) setBusy(false); }
  }
  async function deleteItems(ids) {
    if (busy || !credential || !ids.length || ids.length > MAX_SELECTION) return;
    const label = ids.length === 1 ? "this item?\n" + ids[0] : ids.length + " selected items?";
    if (!confirm("Permanently delete " + label + "\nRecords and folder references will be deleted; object cleanup will be attempted. This cannot be undone.")) return;
    const current = generation; setBusy(true); if ($("details").open) $("details").close();
    let removed = 0, warnings = 0, failures = 0;
    for (const id of ids) {
      if (current !== generation) return;
      try {
        const result = await request("/files/" + encodeURIComponent(id), { method: "DELETE", body: JSON.stringify({ confirmId:id }) });
        if (current !== generation) return;
        inventory.delete(id); selected.delete(id); removed++;
        if (!result.storageRemoved) warnings++;
        addActivity((result.storageRemoved ? "Deleted " : "Cleanup required for ") + id);
      } catch (e) {
        if (current !== generation) return;
        if (e.status === 401 || e.status === 503) { handleError(e); return; }
        failures++; addActivity("Failed to delete " + id + ": " + e.message);
        if (e.status === 429) { failures += ids.length - removed - failures; break; }
      }
      status("Processed " + (removed + failures) + " of " + ids.length + "…");
    }
    if (current !== generation) return;
    renderInventory(); await refreshStats(current);
    if (current !== generation) return;
    setBusy(false); status(removed + " deleted" + (warnings ? " · " + warnings + " require storage cleanup" : "") + (failures ? " · " + failures + " not deleted" : "") + ".");
  }
  function exportInventory() {
    if (busy || !credential || !inventory.size) { status("No loaded items to export."); return; }
    const safe = [...inventory.values()].map(({id,kind,label,bytes,encrypted,visibility,createdAt})=>({id,kind,label,bytes,encrypted,visibility,createdAt}));
    const blob = new Blob([JSON.stringify({exportedAt:new Date().toISOString(), scope:"loaded inventory only",items:safe},null,2)],{type:"application/json"});
    const url = URL.createObjectURL(blob), a = node("a"); a.href = url; a.download = "cryptex-inventory.json"; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
    addActivity("Exported " + safe.length + " metadata records."); status("Inventory export prepared.");
  }
  $("unlock").addEventListener("submit",e=>{
    e.preventDefault(); if(busy)return; credential=$("key").value.trim(); $("key").value=""; $("key").type="password"; generation++;
    if(!/^[A-Za-z0-9_-]{43}$/.test(credential)){lock("Enter a valid 43-character key.");return;}
    resetIdle(); load();
  });
  $("filters").addEventListener("submit",e=>{e.preventDefault();load();});
  for (const field of ["kind","visibility","encryption","sort"]) $(field).addEventListener("change",()=>load());
  $("filter-reset").addEventListener("click",()=>{$("filters").reset();load();});
  $("refresh").addEventListener("click",()=>load());
  $("more").addEventListener("click",()=>load(true));
  $("lock").addEventListener("click",()=>lock());
  $("select-all").addEventListener("change",()=>{selected.clear(); if ($("select-all").checked) for(const id of [...inventory.keys()].slice(0,MAX_SELECTION))selected.add(id); updateSelection();});
  $("bulk-delete").addEventListener("click",()=>deleteItems([...selected]));
  $("export").addEventListener("click",exportInventory);
  $("close-details").addEventListener("click",()=>$("details").close());
  $("copy-detail").addEventListener("click",()=>{if(detailId)copyId(detailId);});
  $("delete-detail").addEventListener("click",()=>{if(detailId)deleteItems([detailId]);});
  $("details").addEventListener("close",()=>{detailId=null; $("detail-fields").replaceChildren();});
  $("clear-activity").addEventListener("click",()=>{activity=[];renderActivity();});
  $("reveal").addEventListener("click",()=>{const show=$("key").type==="password";$("key").type=show?"text":"password";$("reveal").textContent=show?"Hide":"Show";$("reveal").setAttribute("aria-label",show?"Hide access key":"Show access key");});
  const theme = dark => {document.documentElement.dataset.theme = dark?"dark":"light"; $("theme").textContent = dark?"Light mode":"Dark mode";};
  theme(matchMedia("(prefers-color-scheme: dark)").matches);
  $("theme").addEventListener("click",()=>theme(document.documentElement.dataset.theme!=="dark"));
  for (const event of ["pointerdown","keydown"]) document.addEventListener(event,resetIdle,{passive:true});
  window.addEventListener("pagehide",()=>lock());
})();
