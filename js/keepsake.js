// After the wedding: keep everything.
//  - exportAll(): one ZIP with every photo, singles card, message, wish, song
//    request and guest name (CSV files open in Excel / Google Sheets), plus a
//    guestbook.html that works offline.
//  - openBook(): the same guestbook in a new tab, ready to "Save as PDF" / print.
import { el } from "./ui.js";

const when = (iso) => iso ? new Date(iso).toLocaleString("en-GB",
  { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safe = (s) => (String(s || "guest").replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "") || "guest").slice(0, 40);

// CSV that Excel opens with Thai text intact (UTF-8 with BOM)
function csv(rows, cols) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return "﻿" + [cols.map(cell).join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
}

const toDataUrl = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
const fetchBlob = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); });

// Everything from Supabase. onProgress(text) shows how far it got.
export async function collect(admin, onProgress = () => {}) {
  onProgress("Reading messages…");
  const [photos, messages, wishes, songs, singles, guests] = await Promise.all([
    admin.photos(), admin.messages(), admin.wishes(), admin.songs(), admin.singles(), admin.guests(),
  ]);
  // oldest first reads best in a book
  for (const list of [photos, messages, wishes, songs, singles, guests]) list.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const [i, p] of photos.entries()) {
    onProgress(`Photo ${i + 1} / ${photos.length}…`);
    p.file = `photos/${String(i + 1).padStart(3, "0")}-${safe(p.name)}.jpg`;
    try { p.blob = await fetchBlob(await admin.photoImage(p)); } catch { p.blob = null; }
  }
  for (const [i, s] of singles.entries()) {
    onProgress(`Singles card ${i + 1} / ${singles.length}…`);
    s.file = `singles/${String(i + 1).padStart(3, "0")}-${safe(s.name)}.jpg`;
    try { s.blob = await fetchBlob(s.image); } catch { s.blob = null; }
  }
  let logo = null;
  try { logo = await toDataUrl(await fetchBlob("assets/logo.png")); } catch { /* no logo */ }
  return { photos, messages, wishes, songs, singles, guests, logo };
}

// The guestbook as one HTML page. src(item) gives each picture's address.
export function bookHtml(data, config, src) {
  const w = config.wedding || {};
  const hashtag = (w.welcome || "").match(/#\S+/)?.[0] || "";
  const section = (title, body) => body ? `<section class="part"><h2>${title}</h2>${body}</section>` : "";
  const photos = data.photos.filter((p) => p.blob).map((p) => `
    <figure class="photo"><img src="${esc(src(p))}" alt="">
      <figcaption><b>${esc(p.name || "Guest")}</b><small>${esc(when(p.created_at))}</small>${p.note ? `<p>${esc(p.note)}</p>` : ""}</figcaption>
    </figure>`).join("");
  const notes = (list) => list.map((m) => `
    <div class="note"><p>${esc(m.text)}</p><b>— ${esc(m.name || "Guest")}</b><small>${esc(when(m.created_at))}</small></div>`).join("");
  const singles = data.singles.map((s) => `
    <div class="single">${s.blob ? `<img src="${esc(src(s))}" alt="">` : ""}<b>${esc(s.name)}</b>
      <span>@${esc(s.instagram)}</span>${s.bio ? `<p>${esc(s.bio)}</p>` : ""}</div>`).join("");
  const songs = data.songs.map((s) => `<li><b>${esc(s.song)}</b> <small>· ${esc(s.name)}</small></li>`).join("");
  const guests = data.guests.map((g) => `<span>${esc(g.name)}</span>`).join("");
  return `<!doctype html><html lang="th"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(w.title || "Wedding")} · Guestbook</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Mali:wght@400;600;700&display=swap">
<style>
  :root { --pink:#EDAFB8; --blush:#F7E1D7; --linen:#DEDBD2; --sage:#B0C4B1; --slate:#4A5759; --rose:#c27e8a; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Mali, system-ui, sans-serif; color: var(--slate); background: var(--blush); }
  .page { max-width: 820px; margin: 0 auto; padding: 24px 18px 60px; }
  .cover { min-height: 92vh; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
    background: #fffaf7; border-radius: 10px; box-shadow: inset 0 0 0 10px #fffaf7, inset 0 0 0 13px var(--pink); padding: 40px 20px; }
  .cover img { height: 150px; margin-bottom: 18px; }
  .cover h1 { font-size: 40px; margin: 0; letter-spacing: 1px; }
  .cover .date { color: #7e9a80; letter-spacing: 3px; margin: 6px 0 14px; }
  .cover .tag { color: var(--rose); font-weight: 700; }
  .cover .stats { margin-top: 28px; color: #85908f; font-size: 14px; }
  h2 { text-align: center; color: var(--rose); margin: 46px 0 18px; font-size: 26px; }
  .photos { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
  .photo { margin: 0; background: #fff; border-radius: 8px; padding: 10px 10px 12px; box-shadow: 0 2px 10px #4A575918; break-inside: avoid; }
  .photo img { width: 100%; border-radius: 4px; display: block; }
  figcaption { margin-top: 8px; display: grid; gap: 2px; }
  small { color: #85908f; font-size: 12px; }
  figcaption p, .note p { margin: 4px 0 0; white-space: pre-wrap; }
  .notes { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
  .note { background: #fffaf7; border-left: 5px solid var(--sage); border-radius: 6px; padding: 12px 14px; display: grid; gap: 2px; break-inside: avoid; }
  .part:nth-of-type(odd) .note { border-left-color: var(--pink); }
  .singles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .single { background: #fff; border-radius: 8px; padding: 8px; text-align: center; display: grid; gap: 2px; break-inside: avoid; }
  .single img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 6px; }
  .single span { color: var(--rose); font-size: 13px; }
  .single p { margin: 2px 0 0; font-size: 13px; }
  ul.songs { columns: 2; padding-left: 18px; }
  .guests { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
  .guests span { background: #fff; border: 1px solid var(--linen); border-radius: 999px; padding: 3px 10px; font-size: 14px; }
  .print { position: fixed; right: 16px; bottom: 16px; border: 0; border-radius: 999px; padding: 12px 20px; font: 700 16px Mali, sans-serif;
    background: var(--pink); color: var(--slate); box-shadow: 0 4px 14px #0002; cursor: pointer; }
  @media (max-width: 560px) { .photos, .notes { grid-template-columns: 1fr; } .singles { grid-template-columns: repeat(2, 1fr); } ul.songs { columns: 1; } }
  @page { size: A4; margin: 12mm; }
  @media print { body { background: #fff; } .print { display: none; } .page { padding: 0; } .part { break-before: page; } .cover { min-height: 260mm; } }
</style></head><body><div class="page">
  <section class="cover">
    ${data.logo ? `<img src="${data.logo}" alt="">` : ""}
    <h1>${esc(w.couple || "")}</h1>
    <div class="date">${esc(w.date || "")}</div>
    ${hashtag ? `<div class="tag">${esc(hashtag)}</div>` : ""}
    <div class="stats">${data.photos.length} photos · ${data.wishes.length} wishes · ${data.messages.length} messages · ${data.guests.length} guests</div>
  </section>
  ${section("📸 Photo booth", photos && `<div class="photos">${photos}</div>`)}
  ${section("🌳 Wishes", data.wishes.length && `<div class="notes">${notes(data.wishes)}</div>`)}
  ${section("🍸 Messages at the bar", data.messages.length && `<div class="notes">${notes(data.messages)}</div>`)}
  ${section("💘 Single station", singles && `<div class="singles">${singles}</div>`)}
  ${section("🎶 Song requests", songs && `<ul class="songs">${songs}</ul>`)}
  ${section("👥 Our guests", guests && `<div class="guests">${guests}</div>`)}
</div><button class="print" onclick="print()">🖨 Save as PDF</button></body></html>`;
}

export async function exportAll(admin, config, onProgress) {
  const { default: JSZip } = await import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm");
  const data = await collect(admin, onProgress);
  onProgress?.("Making the ZIP…");
  const zip = new JSZip();
  for (const item of [...data.photos, ...data.singles]) if (item.blob) zip.file(item.file, item.blob);
  const at = (r) => when(r.created_at);
  zip.file("photos.csv", csv(data.photos.map((p) => ({ ...p, when: at(p) })), ["file", "name", "note", "when"]));
  zip.file("wishes.csv", csv(data.wishes.map((x) => ({ ...x, when: at(x) })), ["name", "text", "when"]));
  zip.file("bar-messages.csv", csv(data.messages.map((x) => ({ ...x, when: at(x) })), ["name", "text", "when"]));
  zip.file("song-requests.csv", csv(data.songs.map((x) => ({ ...x, when: at(x) })), ["name", "song", "when"]));
  zip.file("singles.csv", csv(data.singles.map((x) => ({ ...x, instagram: "@" + x.instagram, when: at(x) })), ["file", "name", "instagram", "bio", "when"]));
  zip.file("guests.csv", csv(data.guests.map((x) => ({ ...x, when: at(x) })), ["name", "when"]));
  zip.file("guestbook.html", bookHtml(data, config, (item) => item.file));
  return zip.generateAsync({ type: "blob" });
}

export async function openBook(admin, config, onProgress) {
  const tab = window.open("", "_blank");               // open now: phones block pop-ups opened later
  if (!tab) throw new Error("Please allow pop-ups for this page, then try again.");
  tab.document.write("<p style='font-family:sans-serif;padding:20px'>Making your guestbook…</p>");
  const data = await collect(admin, onProgress);
  for (const item of [...data.photos, ...data.singles]) item.url = item.blob ? await toDataUrl(item.blob) : "";
  tab.document.open();
  tab.document.write(bookHtml(data, config, (item) => item.url));
  tab.document.close();
}

export function saveBlob(blob, name) {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
}
