// Playlist Painter: experimental standalone Spicetify extension.
// Network writes are only initiated by explicit user interaction.
(function () {
  "use strict";
  const KEY = "playlist-painter:v1";
  const ATTR = "data-playlist-painter-uri";
  const LIMIT = 250000;
  const API = "https://api.spotify.com/v1";
  function uriOf(value) {
    if (typeof value !== "string") return null;
    const m = /^(?:spotify:playlist:|spotify:user:[^:]+:playlist:|\/playlist\/|https:\/\/open\.spotify\.com\/playlist\/)([A-Za-z0-9]{22})(?:[?#].*)?$/.exec(value);
    return m ? "spotify:playlist:" + m[1] : null;
  }
  function isAutomatic(images) {
    return Array.isArray(images) && (images.length === 0 || images.every(i => typeof i?.url === "string" && /^https:\/\/mosaic\.scdn\.co\//i.test(i.url)));
  }
  function knownCover(images, record) {
    return !!record?.url && Array.isArray(images) && images.some(i => i?.url === record.url);
  }
  function needsConfirmation(images, record) {
    return !isAutomatic(images) && !knownCover(images, record);
  }
  function cleanState(raw) {
    const brushes = Array.isArray(raw?.brushes) ? raw.brushes.filter(b =>
      typeof b?.id === "string" && typeof b.name === "string" && typeof b.jpeg === "string" &&
      b.jpeg.length <= LIMIT && /^[A-Za-z0-9+/]+={0,2}$/.test(b.jpeg)).slice(0, 10) : [];
    return {brushes, selected: brushes.some(b => b.id === raw?.selected) ? raw.selected : brushes[0]?.id || null,
      known: raw?.known && typeof raw.known === "object" ? raw.known : {}};
  }
  function start() {
    const S = window.Spicetify;
    if (!S?.Topbar?.Button || !S?.ContextMenu?.Item || !S?.CosmosAsync?.get || !S?.CosmosAsync?.put || !document.body) {
      setTimeout(start, 500); return;
    }
    if (window.__playlistPainterLoaded) return;
    window.__playlistPainterLoaded = true;
    let state;
    try { state = cleanState(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { state = cleanState({}); }
    let equipped = false, busy = false, palette = null, confirmation = null, context, topbar;
    const refreshed = new Map();
    const notify = (msg, error = false) => S.showNotification("Playlist Painter: " + msg, error);
    const chosen = () => state.brushes.find(b => b.id === state.selected);
    function save(next) {
      try { localStorage.setItem(KEY, JSON.stringify(next)); state = next; return true; }
      catch { notify("Could not save brushes; local storage may be full.", true); return false; }
    }
    const el = (tag, text, cls) => {const node = document.createElement(tag); if (text) node.textContent = text; if (cls) node.className = cls; return node;};
    function button(text, fn) { const b = el("button", text, "pp-action"); b.type = "button"; b.onclick = fn; return b; }
    function syncMode() {
      document.documentElement.classList.toggle("pp-equipped", equipped);
      if (topbar?.element) {
        topbar.element.setAttribute("aria-pressed", String(equipped));
        topbar.element.title = equipped ? "Playlist Painter: " + chosen()?.name + " (click to unequip)" : "Playlist Painter (right-click for brushes)";
        topbar.element.style.color = equipped ? "#1ed760" : "";
      }
    }
    function equip(value) { equipped = !!value && !!chosen(); syncMode(); }
    function closePalette() { palette?.remove(); palette = null; }
    function modal(title) {
      const overlay = el("div", "", "pp-overlay"), dialog = el("section", "", "pp-dialog");
      dialog.setAttribute("role", "dialog"); dialog.setAttribute("aria-modal", "true"); dialog.setAttribute("aria-label", title);
      dialog.append(el("h2", title)); overlay.append(dialog); document.body.append(overlay);
      return {overlay, dialog};
    }
    function ask(name, current, brush) {
      return new Promise(resolve => {
        const {overlay, dialog} = modal("Replace existing playlist cover?");
        confirmation = overlay;
        dialog.append(el("p", name + " has an unrecognized or custom cover. Painting changes the actual Spotify cover. Undo is not available in this prototype."));
        const row = el("div", "", "pp-row");
        for (const [url, alt] of [[current, "Current cover"], ["data:image/jpeg;base64," + brush.jpeg, "New cover"]]) {
          if (!url) continue;
          const img = el("img"); img.src = url; img.alt = alt; img.width = 100; img.height = 100; img.style.objectFit = "cover"; row.append(img);
        }
        dialog.append(row);
        const finish = answer => { overlay.remove(); confirmation = null; resolve(answer); };
        const controls = el("div", "", "pp-row"), cancel = button("Cancel", () => finish(false));
        controls.append(cancel, button("Replace cover", () => finish(true))); dialog.append(controls);
        overlay.addEventListener("click", e => { if (e.target === overlay) finish(false); });
        overlay.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); finish(false); } });
        cancel.focus();
      });
    }
    function canvasJPEG(canvas) {
      for (let q = .9; q >= .29; q -= .1) {
        const data = canvas.toDataURL("image/jpeg", q).split(",")[1];
        if (data && data.length <= LIMIT) return data;
      }
      throw Error("Image could not be compressed to Spotify's size limit.");
    }
    async function importImage(file) {
      if (!file || !/^image\/(?:png|jpeg|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) throw Error("Choose a PNG, JPEG or WebP under 20 MB.");
      const bitmap = await createImageBitmap(file);
      try {
        const c = document.createElement("canvas"); c.width = c.height = 512;
        const ctx = c.getContext("2d"); ctx.fillStyle = "#000"; ctx.fillRect(0,0,512,512);
        const side = Math.min(bitmap.width, bitmap.height);
        ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,512,512);
        return canvasJPEG(c);
      } finally { bitmap.close(); }
    }
    function addBrush(name, jpeg) {
      if (state.brushes.length >= 10) { notify("Maximum 10 brushes in this prototype.", true); return; }
      const brush = {id: crypto.randomUUID(), name: name.trim().slice(0,80) || "Brush", jpeg};
      if (save({...state,brushes:[...state.brushes,brush],selected:brush.id})) { rebuildContext(); syncMode(); openPalette(); }
    }
    function openPalette() {
      if (confirmation) return;
      closePalette();
      const {overlay, dialog} = modal("Playlist Painter"); palette = overlay;
      dialog.append(el("p", "Choose or import a reusable cover image. Equip a brush, then click a playlist, or use its right-click menu. Cover changes are permanent; no undo yet."));
      for (const b of state.brushes) {
        const row = el("div", "", "pp-row");
        const select = button("", () => { if (save({...state,selected:b.id})) { syncMode(); openPalette(); } });
        select.classList.add("pp-brush"); if (b.id === state.selected) select.classList.add("pp-selected");
        const img = el("img"); img.src = "data:image/jpeg;base64," + b.jpeg; img.alt = "";
        select.append(img,el("span",b.name));
        row.append(select,button("Delete", () => {
          const brushes = state.brushes.filter(x => x.id !== b.id);
          const selected = b.id === state.selected ? brushes[0]?.id || null : state.selected;
          if (save({...state,brushes,selected})) { if (!chosen()) equip(false); else syncMode(); rebuildContext(); openPalette(); }
        }));
        dialog.append(row);
      }
      const name = el("input","","pp-input"); name.placeholder = "Brush name (optional)"; name.maxLength = 80; name.setAttribute("aria-label","Brush name");
      const color = el("input"); color.type = "color"; color.value = "#1ed760"; color.setAttribute("aria-label","Brush color");
      const file = el("input"); file.type = "file"; file.accept = "image/png,image/jpeg,image/webp"; file.hidden = true;
      file.onchange = async () => { try { const f = file.files?.[0]; if (f) addBrush(name.value || f.name,await importImage(f)); } catch(e) { notify(e.message,true); } };
      dialog.append(name,file);
      const add = el("div","","pp-row");
      add.append(color,button("Add color",() => {
        try { const c = document.createElement("canvas"); c.width = c.height = 512; const ctx = c.getContext("2d"); ctx.fillStyle = color.value; ctx.fillRect(0,0,512,512); addBrush(name.value || color.value,canvasJPEG(c)); } catch(e) { notify(e.message,true); }
      }),button("Import image…",() => file.click())); dialog.append(add);
      const controls = el("div","","pp-row");
      controls.append(button(equipped ? "Unequip" : "Equip selected brush",() => {if (!chosen()) return notify("Add a brush first.",true); equip(!equipped); closePalette();}),button("Close",closePalette));
      dialog.append(controls); overlay.addEventListener("click", e => {if (e.target === overlay) closePalette();}); name.focus();
    }
    function refreshLabels() {
      document.querySelectorAll("[" + ATTR + "]").forEach(node => {
        const url = refreshed.get(uriOf(node.getAttribute(ATTR)));
        if (!url) return;
        const img = node.querySelector("img");
        if (img && img.src !== url) img.src = url;
      });
    }
    async function paint(uri, brush) {
      uri = uriOf(uri);
      if (!uri || !brush) return;
      if (busy) { notify("Another cover update is in progress."); return; }
      busy = true;
      try {
        const id = uri.split(":").pop(), url = API + "/playlists/" + id;
        const [me, playlist] = await Promise.all([S.CosmosAsync.get(API + "/me"),S.CosmosAsync.get(url + "?fields=id,name,owner(id),images")]);
        if (!me?.id || !playlist?.owner?.id || me.id !== playlist.owner.id || playlist.id !== id) throw Error("Only playlists you own can be painted.");
        const images = playlist.images, current = Array.isArray(images) ? images[0]?.url : null, record = state.known[id];
        if (knownCover(images,record) && record.brush === brush.id) { notify("Already painted: " + playlist.name); return; }
        if (needsConfirmation(images,record) && !await ask(playlist.name || "Playlist",current,brush)) return;
        const result = await S.CosmosAsync.put(url + "/images",brush.jpeg,{"Content-Type":"image/jpeg"});
        if (result?.error || (typeof result?.status === "number" && result.status >= 400)) throw Error("Spotify rejected the image upload.");
        let next = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          await new Promise(resolve => setTimeout(resolve,1250*(attempt+1)));
          try { const updated = await S.CosmosAsync.get(url + "/images"); const candidate = Array.isArray(updated) ? updated[0]?.url : null; if (candidate && candidate !== current) { next = candidate; break; } } catch {}
        }
        if (!next) { notify("Upload submitted; cover refresh not verified. Open the playlist to check."); return; }
        save({...state,known:{...state.known,[id]:{url:next,brush:brush.id}}});
        refreshed.set(uri,next); refreshLabels(); notify("Painted " + (playlist.name || "playlist"));
      } catch(e) { console.warn("[Playlist Painter] Cover operation failed",e); notify("Cover update failed or could not be verified. Check Spotify permissions and the playlist.",true); }
      finally { busy = false; }
    }
    function rebuildContext() {
      context?.deregister();
      const valid = uris => Array.isArray(uris) && uris.length === 1 && !!uriOf(uris[0]);
      const items = state.brushes.map(b => new S.ContextMenu.Item("Apply: " + b.name,uris => paint(uris[0],b),valid));
      items.push(new S.ContextMenu.Item("Manage brushes…",openPalette,valid));
      context = S.ContextMenu.SubMenu ? new S.ContextMenu.SubMenu("Playlist Painter",items,valid) : new S.ContextMenu.Item("Apply selected playlist brush",uris => chosen() ? paint(uris[0],chosen()) : openPalette(),valid);
      context.register();
    }
    const css = el("style");
    css.textContent = ".pp-overlay{position:fixed;inset:0;z-index:2147483645;background:#0008;display:grid;place-items:center}.pp-dialog{width:min(440px,90vw);max-height:85vh;overflow:auto;background:var(--spice-card,#252525);color:var(--spice-text,#fff);padding:20px;border-radius:12px;box-shadow:0 12px 40px #0009}.pp-dialog h2{margin:0 0 12px}.pp-dialog p{margin:10px 0;line-height:1.45}.pp-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}.pp-action{color:inherit;background:#ffffff20;border:0;border-radius:6px;padding:8px 12px;cursor:pointer}.pp-action:hover{background:#ffffff35}.pp-action:focus-visible{outline:2px solid currentColor}.pp-brush{display:flex;align-items:center;gap:10px;flex:1;min-width:0;text-align:left}.pp-brush img{width:36px;height:36px;border-radius:4px;object-fit:cover}.pp-brush span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pp-selected{outline:2px solid #1ed760}.pp-input{background:#ffffff20;color:inherit;padding:8px;border:1px solid #ffffff35;border-radius:6px;max-width:100%}.pp-equipped [data-playlist-painter-uri],.pp-equipped a[href^='/playlist/'],.pp-equipped a[href^='https://open.spotify.com/playlist/']{cursor:crosshair!important;outline:1px dashed #1ed760;outline-offset:1px}";
    document.head.append(css);
    const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6 4-4 4 4-10 10-4-4zM8 12c-5-1-3 6-7 9 5 1 11-2 11-5"/></svg>';
    topbar = new S.Topbar.Button("Playlist Painter",icon,() => chosen() ? equip(!equipped) : openPalette());
    topbar.element.addEventListener("contextmenu",e => {e.preventDefault();e.stopPropagation();openPalette();});
    syncMode(); rebuildContext();
    document.addEventListener("keydown",e => {if(e.key !== "Escape" || confirmation) return; if(palette) closePalette(); else if(equipped) equip(false);},true);
    document.addEventListener("click",e => {
      if (!equipped || !chosen() || palette || confirmation || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !(e.target instanceof Element)) return;
      const marked = e.target.closest("[" + ATTR + "]"), link = e.target.closest("a[href]");
      if (!marked && (!link || e.target.closest("button,[role=button]"))) return;
      const uri = uriOf(marked ? marked.getAttribute(ATTR) : link.getAttribute("href"));
      if (!uri) return;
      e.preventDefault(); e.stopImmediatePropagation(); paint(uri,chosen());
    },true);
    let queued = false;
    new MutationObserver(() => {
      if (queued || !refreshed.size) return;
      queued = true; requestAnimationFrame(() => {queued = false;refreshLabels();});
    }).observe(document.body,{subtree:true,childList:true});
    console.info("[Playlist Painter] Experimental branch loaded.");
  }
  start();
})();
