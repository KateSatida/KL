// Private admin page (admin.html): log in, then see photos, messages and singles.
// Only emails listed in supabase/setup.sql can read the photos.
import { $, el, timeAgo } from "./ui.js";
import { backend } from "./backend/index.js";
import { loadConfig } from "./config.js";
import { embedFor } from "./player.js";
import { playAsCouple } from "./couple.js";
import { listDrivePhotos, driveFolderId, photoFromLink, memoryKey, captionKey } from "./drive.js";
import { exportAll, openBook, saveBlob } from "./keepsake.js";

const admin = backend.admin;

const removeBtn = (kind, row, node) => el("button", { class: "btn small", onclick: async () => {
  if (!confirm("Delete this permanently?")) return;
  try { await admin.remove(kind, row); node.remove(); } catch (e) { alert(e.message); }
} }, "🗑 Delete");

// Pictures load one by one as they scroll into view
const lazyImages = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    lazyImages.unobserve(e.target);
    const img = e.target;
    admin.photoImage(img._row).then((src) => { img.src = src; img.parentElement.href = src; })
      .catch(() => { img.alt = "Could not load photo"; });
  }
}, { rootMargin: "300px" });

const views = {
  async photos() {
    const items = await admin.photos();
    if (!items.length) return el("p", { class: "muted" }, "No photos yet. (If guests did upload photos, check that your email is in the admins list in supabase/setup.sql.)");
    return el("div", { class: "admin-grid" }, items.map((p) => {
      const node = el("div", { class: "admin-item" });
      const img = el("img", { alt: "Loading…", style: "min-height:120px;background:#f3e9ec" });
      img._row = p;
      lazyImages.observe(img);
      node.append(
        el("a", { target: "_blank" }, img),
        el("div", { class: "meta" }, el("b", {}, p.name || "Guest"), ` · ${timeAgo(p.created_at)}\n`, p.note || "",
          el("div", { class: "row", style: "margin-top:8px" }, removeBtn("photos", p, node))),
      );
      return node;
    }));
  },
  async messages() {
    const items = await admin.messages();
    if (!items.length) return el("p", { class: "muted" }, "No messages yet.");
    return el("div", { class: "wall card", style: "max-height:none" }, items.map((m) => {
      const node = el("div", { class: "msg" });
      node.append(el("b", {}, m.name), " ", el("small", {}, timeAgo(m.created_at)), el("div", {}, m.text), removeBtn("messages", m, node));
      return node;
    }));
  },
  async singles() {
    const items = await admin.singles();
    if (!items.length) return el("p", { class: "muted" }, "No singles yet.");
    return el("div", { class: "admin-grid" }, items.map((s) => {
      const node = el("div", { class: "admin-item" });
      node.append(el("img", { src: s.image, loading: "lazy" }),
        el("div", { class: "meta" }, el("b", {}, s.name), ` @${s.instagram}\n${s.bio || ""}\n`, removeBtn("singles", s, node)));
      return node;
    }));
  },
};

views.guests = async () => {
  const items = await admin.guests();
  if (!items.length) return el("p", { class: "muted" }, "No guests yet.");
  return el("div", { class: "wall card", style: "max-height:none" },
    el("p", { class: "muted" }, `${items.length} names taken. Each phone keeps its name. Delete one to free it, e.g. for a guest who changed phone or wants a new name.`),
    items.map((g) => {
      const node = el("div", { class: "msg" });
      node.append(el("b", {}, g.name), " ", el("small", {}, timeAgo(g.created_at)), " ", removeBtn("guest_names", g, node));
      return node;
    }));
};

views.wishes = async () => {
  const items = await admin.wishes();
  if (!items.length) return el("p", { class: "muted" }, "No wishes yet.");
  return el("div", { class: "wall card", style: "max-height:none" }, items.map((w) => {
    const node = el("div", { class: "msg" });
    node.append(el("span", { class: "ribbon", style: `background:${w.color}` }), " ", el("b", {}, w.name || "Guest"), " ",
      el("small", {}, timeAgo(w.created_at)), el("div", {}, w.text), removeBtn("wishes", w, node));
    return node;
  }));
};

views.songs = async () => {
  const items = await admin.songs();
  if (!items.length) return el("p", { class: "muted" }, "No song requests yet.");
  return el("div", { class: "wall card", style: "max-height:none" }, items.map((s) => {
    const node = el("div", { class: "msg" });
    const isLink = /^https?:\/\//.test(s.song);
    node.append(el("b", {}, s.name || "Guest"), " ", el("small", {}, timeAgo(s.created_at)),
      el("div", {}, isLink ? el("a", { href: s.song, target: "_blank", rel: "noopener" }, s.song) : s.song), removeBtn("song_requests", s, node));
    return node;
  }));
};

// Live connection to the game (tells open games about new music links)
let room = null;
const getRoom = () => room || (room = admin.watchRoom({ onPlayers: () => {} }));

// Couple: your names (saved in Supabase) and buttons to enter the game as yourselves
views.couple = async () => {
  const config = await loadConfig();
  const saved = await backend.getSettings().catch(() => ({}));
  // default: the names on the stand-in characters ("Kate 👰" → "Kate")
  const npcName = (role) => ((config.npcs || []).find((n) => n.role === role)?.name || "").replace(/[^\p{L}\p{N} .'-]/gu, "").trim();
  const bride = el("input", { maxlength: 24, value: saved.couple_bride_name || npcName("bride"), placeholder: "Bride's name" });
  const groom = el("input", { maxlength: 24, value: saved.couple_groom_name || npcName("groom"), placeholder: "Groom's name" });
  const note = el("p", { class: "muted" });
  const saveNames = async () => {
    const values = { couple_bride_name: bride.value.trim(), couple_groom_name: groom.value.trim() };
    await admin.saveSettings(values);
    return values;
  };
  const play = (role) => el("button", { class: "btn green big", onclick: async () => {
    try {
      const values = await saveNames();
      playAsCouple(config, role, role === "bride" ? values.couple_bride_name : values.couple_groom_name);
      location.href = "./";                                   // the game, as the bride / groom
    } catch (e) { note.textContent = `Error: ${e.message}`; }
  } }, role === "bride" ? "👰 Play as the bride" : "🤵 Play as the groom");
  return el("div", { class: "card" },
    el("p", {}, "Enter the game as yourselves: gold name tag, sparkle trail, and the ✨ menu (confetti, day / night for everyone). Guests can't see this option."),
    el("label", {}, "👰 Bride's name"), bride,
    el("label", {}, "🤵 Groom's name"), groom,
    el("div", { class: "row", style: "margin-top:12px" },
      el("button", { class: "btn", onclick: async () => {
        try { await saveNames(); note.textContent = "Names saved ✔"; } catch (e) { note.textContent = `Error: ${e.message}`; }
      } }, "💾 Save names"),
      play("bride"), play("groom")),
    note,
    el("p", { class: "muted" }, "You can still change your name in the game with 💬 Status. On two phones, log in to this page on each and press your button."));
};

// Memory Lane photos from a Google Drive folder
views.memories = async () => {
  const saved = await backend.getSettings().catch(() => ({}));
  const folder = el("input", { value: saved.memories_folder || "", placeholder: "https://drive.google.com/drive/folders/..." });
  const key = el("input", { value: saved.google_api_key || "", placeholder: "Google API key (AIza...)" });
  const note = el("p", { class: "muted" });
  const preview = el("div", { class: "admin-grid" });
  const test = async () => {
    note.textContent = "Checking the folder…";
    preview.replaceChildren();
    try {
      const list = await listDrivePhotos(folder.value, key.value.trim(), saved);
      if (!list) { note.textContent = "Paste the folder link and the API key."; return false; }
      note.textContent = list.length ? `Found ${list.length} photo(s) ✔` : "The folder has no photos (or isn't shared with 'Anyone with the link').";
      preview.replaceChildren(...list.map((p) => {
        const cap = el("input", { value: p.caption, maxlength: 120, placeholder: "Caption (optional)", "data-key": captionKey(p.id) });
        return el("div", { class: "admin-item" },
          el("img", { src: p.image, loading: "lazy", onerror: (e) => { e.target.onerror = null; e.target.src = p.fallback; } }),
          el("div", { class: "meta" }, p.name), cap);
      }));
      saveCaps.hidden = !list.length;
      return list.length > 0;
    } catch (e) { note.textContent = `Google says: ${e.message}`; return false; }
  };
  const save = el("button", { class: "btn primary", onclick: async () => {
    if (folder.value.trim() && !driveFolderId(folder.value)) return alert("That doesn't look like a Google Drive folder link.");
    const values = { memories_folder: folder.value.trim(), google_api_key: key.value.trim() };
    try {
      await admin.saveSettings(values);
      await getRoom().broadcast("settings", values);
      await test();
      note.textContent += " Saved ✔ Guests see the new photos right away.";
    } catch (e) { note.textContent = `Error: ${e.message}`; }
  } }, "💾 Save");
  const saveCaps = el("button", { class: "btn primary", hidden: true, onclick: async () => {
    const values = {};
    for (const input of preview.querySelectorAll("input[data-key]")) values[input.dataset.key] = input.value.trim();
    try {
      await admin.saveSettings(values);
      Object.assign(saved, values);
      await getRoom().broadcast("settings", values);
      note.textContent = "Captions saved ✔ Guests see them right away.";
    } catch (e) { note.textContent = `Error: ${e.message}`; }
  } }, "💾 Save captions");
  if (saved.memories_folder) test();

  // --- photo links, one by one (no API key needed) ---
  const rows = el("div");
  const addRow = (link = "", caption = "") => {
    const linkIn = el("input", { value: link, placeholder: "Photo link (Google Drive: ⋮ → Share → Copy link)" });
    const capIn = el("input", { value: caption, maxlength: 120, placeholder: "Caption, e.g. Where it all began 🌅" });
    const thumb = el("img", { style: "width:64px;height:64px;object-fit:cover;border-radius:8px;background:#f3e9ec" });
    const show = () => {
      const p = photoFromLink(linkIn.value);
      thumb.onerror = () => { thumb.onerror = null; if (p?.fallback) thumb.src = p.fallback; };
      thumb.src = p ? p.image : "";
    };
    linkIn.addEventListener("change", show);
    show();
    const row = el("div", { class: "card", style: "margin:8px 0;padding:10px" },
      el("div", { class: "row", style: "flex-wrap:nowrap;align-items:flex-start" }, thumb,
        el("div", { style: "flex:1;display:grid;gap:6px" }, linkIn, capIn),
        el("button", { class: "btn small", onclick: () => row.remove() }, "✕")));
    row._get = () => ({ link: linkIn.value.trim(), caption: capIn.value.trim() });
    rows.append(row);
  };
  const savedLinks = Object.keys(saved).filter((k) => /^memory_[a-z]{2}$/.test(k)).sort()
    .map((k) => { try { return JSON.parse(saved[k] || "null"); } catch { return null; } }).filter((x) => x?.link);
  savedLinks.forEach((p) => addRow(p.link, p.caption));
  if (!savedLinks.length) addRow();
  const oldCount = Object.keys(saved).filter((k) => /^memory_[a-z]{2}$/.test(k)).length;
  const linksNote = el("p", { class: "muted" });
  const saveLinks = el("button", { class: "btn primary", onclick: async () => {
    const list = [...rows.children].map((r) => r._get()).filter((p) => p.link);
    const bad = list.find((p) => !photoFromLink(p.link));
    if (bad) return alert(`This doesn't look like a photo link:\n${bad.link}`);
    const values = {};
    list.forEach((p, i) => { values[memoryKey(i)] = JSON.stringify(p); });
    for (let i = list.length; i < Math.max(oldCount, list.length + 1); i++) values[memoryKey(i)] = "";   // clear removed ones
    try {
      await admin.saveSettings(values);
      await getRoom().broadcast("settings", values);
      linksNote.textContent = `Saved ${list.length} photo(s) ✔ Guests see them right away.`;
    } catch (e) { linksNote.textContent = `Error: ${e.message}`; }
  } }, "💾 Save photos");

  return el("div", {},
    el("div", { class: "card" },
      el("h3", {}, "📷 Photo links"),
      el("p", {}, "Paste a link for each photo, in the order you want. For Google Drive photos: set each photo (or the folder) to \"Anyone with the link\", then ⋮ → Share → Copy link."),
      rows,
      el("div", { class: "row" }, el("button", { class: "btn", onclick: () => addRow() }, "➕ Add photo"), saveLinks),
      linksNote),
    el("div", { class: "card", style: "margin-top:16px" },
    el("h3", {}, "📁 Or a whole Drive folder (needs a Google API key)"),
    el("p", {}, "Show photos from a Google Drive folder on Memory Lane. Add, remove or rename photos in Drive any time; guests see the changes when they open the game."),
    el("label", {}, "Folder link (shared as \"Anyone with the link\")"), folder,
    el("label", {}, "Google API key"), key,
    el("p", { class: "muted" }, "Photos show in file-name order. Type a caption under each photo below and tap \"Save captions\" (file names are not shown to guests)."),
    el("div", { class: "row" }, save, el("button", { class: "btn", onclick: test }, "🔍 Test")),
    note, preview, saveCaps));
};

// Music links: saved in Supabase, guests pick them up straight away.
views.music = async () => {
  const config = await loadConfig();
  const saved = await backend.getSettings().catch(() => ({}));
  const bg = el("input", { value: saved.music_playlist ?? config.music?.playlist ?? "", placeholder: "https://youtube.com/playlist?list=..." });
  const dance = el("input", { value: saved.music_dance ?? config.music?.danceFloor ?? "", placeholder: "https://youtube.com/playlist?list=..." });
  const note = el("p", { class: "muted" });
  const save = el("button", { class: "btn primary", onclick: async () => {
    for (const [input, what] of [[bg, "Background"], [dance, "Dance floor"]]) {
      if (input.value.trim() && !embedFor(input.value)) return alert(`${what}: please paste a YouTube or Spotify link.`);
    }
    const values = { music_playlist: bg.value.trim(), music_dance: dance.value.trim() };
    try {
      await admin.saveSettings(values);
      await getRoom().broadcast("settings", values);
      note.textContent = "Saved ✔ Guests in the game switch right away.";
    } catch (e) { note.textContent = `Error: ${e.message}`; }
  } }, "💾 Save music");
  return el("div", { class: "card" },
    el("label", {}, "🎵 Background playlist (plays everywhere, random order, repeats)"), bg,
    el("label", {}, "💃 Dance floor playlist (plays while a guest is on the dance floor)"), dance,
    el("p", { class: "muted" }, "Paste a YouTube or Spotify link: playlist, album, song or video. Leave the dance floor empty to keep the background music there."),
    save, note);
};
async function show(tab) {
  for (const b of $("#admin-tabs").children) b.classList.toggle("active", b.dataset.tab === tab);
  $("#admin-content").replaceChildren(el("p", { class: "muted" }, "Loading…"));
  try {
    $("#admin-content").replaceChildren(await views[tab]());
  } catch (e) {
    $("#admin-content").replaceChildren(el("p", {}, `Error: ${e.message}`));
  }
}

// Everything as one ZIP: photos, singles cards, CSV files and an offline guestbook.html
async function downloadZip(btn = $("#zip"), note = null) {
  const label = btn.textContent;
  btn.disabled = true;
  try {
    const blob = await exportAll(admin, await loadConfig(), (t) => { btn.textContent = t; });
    saveBlob(blob, "wedding-guestbook.zip");
    if (note) note.textContent = `Downloaded ✔ (${(blob.size / 1048576).toFixed(1)} MB)`;
  } catch (e) {
    alert(e.message);
  }
  btn.disabled = false;
  btn.textContent = label;
}

// After the wedding: download everything, the guestbook as PDF, and keepsake mode
views.keepsake = async () => {
  const saved = await backend.getSettings().catch(() => ({}));
  const config = await loadConfig();
  let archived = saved.archive_mode === "1";
  const note = el("p", { class: "muted" });
  const zipBtn = el("button", { class: "btn primary", onclick: () => downloadZip(zipBtn, note) }, "⬇ Download everything (ZIP)");
  const bookBtn = el("button", { class: "btn primary", onclick: async () => {
    const label = bookBtn.textContent; bookBtn.disabled = true;
    try { await openBook(admin, config, (t) => { bookBtn.textContent = t; }); } catch (e) { alert(e.message); }
    bookBtn.disabled = false; bookBtn.textContent = label;
  } }, "📖 Open the guestbook (save as PDF)");
  const state = el("p");
  const toggle = el("button", { class: "btn" });
  const paint = () => {
    state.textContent = archived ? "🟢 Keepsake mode is ON: guests can walk around and look at everything, but can't send anything new."
      : "⚪ Keepsake mode is off: guests can still send photos, messages and wishes.";
    toggle.textContent = archived ? "Turn keepsake mode off" : "🎁 Turn keepsake mode on";
    toggle.className = archived ? "btn" : "btn green";
  };
  toggle.onclick = async () => {
    const values = { archive_mode: archived ? "" : "1" };
    try {
      await admin.saveSettings(values);
      await getRoom().broadcast("settings", values);
      archived = !archived; paint();
    } catch (e) { alert(e.message); }
  };
  paint();
  return el("div", {},
    el("div", { class: "card" },
      el("h3", {}, "⬇ Keep everything"),
      el("p", {}, "One ZIP with every photo-booth photo, the singles cards, and CSV files (open in Excel or Google Sheets) of the photo notes, wishes, bar messages, song requests and guest names. It also has guestbook.html: open it on any computer, no internet needed."),
      el("div", { class: "row" }, zipBtn),
      note,
      el("p", { class: "muted" }, "With many photos the file is big: use Wi-Fi, a computer is easiest.")),
    el("div", { class: "card", style: "margin-top:16px" },
      el("h3", {}, "📖 Guestbook book"),
      el("p", {}, "All the photos with each guest's note, the wishes, the bar messages, singles, songs and the guest list, laid out in your colours. Opens in a new tab: tap \"Save as PDF\" (on iPhone: Share → Print → pinch out on the preview → Save to Files)."),
      el("div", { class: "row" }, bookBtn)),
    el("div", { class: "card", style: "margin-top:16px" },
      el("h3", {}, "🎁 Keepsake mode"),
      el("p", {}, "Keep the game online as a memory: Memory Lane, the wishing tree, the bar wall and the projector stay open to look at, and the photo booth still lets guests save a photo to their phone, but nothing new is sent."),
      state, toggle));
};

async function start() {
  const session = await admin.session().catch(() => null);
  $("#login").classList.toggle("hidden", !!session);
  $("#dashboard").classList.toggle("hidden", !session);
  if (session) show("photos");
}

$("#login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#login-error").textContent = "";
  try {
    await admin.signIn($("#email").value, $("#password").value);
    start();
  } catch (err) {
    $("#login-error").textContent = err.message;
  }
});
$("#logout").addEventListener("click", async () => { await admin.signOut(); start(); });
$("#zip").addEventListener("click", () => downloadZip());
$("#admin-tabs").addEventListener("click", (e) => { if (e.target.dataset.tab) show(e.target.dataset.tab); });
start();
