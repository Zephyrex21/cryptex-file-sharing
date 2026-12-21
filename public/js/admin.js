(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let credential = "", cursor = null, generation = 0, busy = false;
  const status = text => { $("status").textContent = text; };
  const lock = () => {
    credential = ""; cursor = null; generation++; busy = false;
    $("items").replaceChildren(); $("workspace").hidden = true;
    $("unlock").hidden = false; $("key").value = "";
    $("more").hidden = true; status("Locked."); $("key").focus();
  };
  async function request(path, options = {}) {
    const res = await fetch("/api/moderation" + path, {
      ...options, credentials: "omit", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Admin-Key": credential },
    });
    if (!res.ok) {
      const e = new Error((await res.json().catch(() => ({}))).message || "Request failed");
      e.status = res.status; throw e;
    }
    return res.json();
  }
  function render(item) {
    const row = document.createElement("article"); row.className = "item";
    const details = document.createElement("div");
    const name = document.createElement("strong"); name.textContent = item.label || "Unnamed item";
    const meta = document.createElement("div"); meta.className = "meta";
    meta.textContent = [item.kind, item.visibility, item.encrypted ? "Encrypted" : "Unencrypted", (item.bytes / 1048576).toFixed(2) + " MB", item.createdAt ? new Date(item.createdAt).toLocaleString() : "", item.id].filter(Boolean).join(" · ");
    details.append(name, meta);
    const del = document.createElement("button"); del.textContent = "Delete";
    del.addEventListener("click", async () => {
      if (busy || !credential || !confirm("Permanently delete this item?\n" + item.id + "\nThis removes the stored record and attempts object removal.")) return;
      const current = generation; busy = true; del.disabled = true;
      try {
        const result = await request("/files/" + encodeURIComponent(item.id), { method: "DELETE", body: JSON.stringify({ confirmId: item.id }) });
        if (current !== generation) return;
        row.remove(); status(result.message);
      } catch (e) { if (current === generation) { if (e.status === 401) lock(); status(e.message); } }
      finally { if (current === generation) { busy = false; del.disabled = false; } }
    });
    row.append(details, del); $("items").append(row);
  }
  async function load(append = false) {
    if (busy || !credential) return;
    const current = generation; busy = true; status("Loading items…");
    try {
      const data = await request("/files" + (append && cursor ? "?before=" + encodeURIComponent(cursor) : ""));
      if (generation !== current) return;
      if (!append) $("items").replaceChildren();
      for (const item of data.items) render(item);
      cursor = data.nextCursor; $("more").hidden = !cursor;
      $("workspace").hidden = false; $("unlock").hidden = true;
      status(data.items.length ? "Select an item to remove." : "No more items.");
    } catch (e) {
      if (generation === current) { if (e.status === 401 || e.status === 503) lock(); status(e.message); }
    } finally { if (generation === current) busy = false; }
  }
  $("unlock").addEventListener("submit", e => {
    e.preventDefault(); if (busy) return;
    credential = $("key").value.trim(); $("key").value = ""; generation++;
    if (!/^[A-Za-z0-9_-]{43}$/.test(credential)) { lock(); status("Enter a valid 43-character key."); return; }
    load();
  });
  $("refresh").addEventListener("click", () => load());
  $("more").addEventListener("click", () => load(true));
  $("lock").addEventListener("click", lock);
  window.addEventListener("pagehide", lock);
})();
