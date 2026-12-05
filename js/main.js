// Starts everything: join screen -> world + multiplayer + stations.
import { $, el, openModal, closeModal, store, toast } from "./ui.js";
import { backend } from "./backend/index.js";
import { loadConfig } from "./config.js";
import { customizer } from "./customize.js";
import { World } from "./world.js";
import { createStations } from "./stations/index.js";
import { setupChat } from "./chat.js";
import { setupPlayer, setMusic, startMusic, embedFor } from "./player.js";
import { inside } from "./world.js";
import { isNightNow } from "./scenery.js";
import { coupleMenu, setupConfetti } from "./couple.js";

const config = await loadConfig();
// Music links the couple set on the admin page override config/game.json
config.music = config.music || {};
config.time = config.time || {};
let theWorld = null;                                      // set once the game starts
const applySettings = (s = {}) => {
  if (s.music_playlist !== undefined) config.music.playlist = s.music_playlist;
  if (s.music_dance !== undefined) config.music.danceFloor = s.music_dance;
  // Memory Lane photos from a Google Drive folder (admin page → 🖼️ Memory Lane)
  config.memories = config.memories || {};
  if (s.memories_folder !== undefined) config.memories.folder = s.memories_folder;
  if (s.google_api_key !== undefined) config.memories.apiKey = s.google_api_key;
  const linkKeys = Object.keys(s).filter((k) => /^memory_[a-z]{2}$/.test(k));
  if (linkKeys.length) {
    const links = { ...(config.memories.linkMap || {}) };
    for (const k of linkKeys) links[k] = s[k];
    config.memories.linkMap = links;
    config.memories.links = Object.keys(links).sort().map((k) => { try { return JSON.parse(links[k] || "null"); } catch { return null; } }).filter((x) => x?.link);
  }
  // captions for photos in the Drive folder (memcap_<photo>)
  config.memories.captions = { ...(config.memories.captions || {}) };
  for (const k of Object.keys(s)) if (/^memcap_[a-z]+$/.test(k)) config.memories.captions[k] = s[k];
  // keepsake mode after the wedding: look around, nothing new is sent
  if (s.archive_mode !== undefined) {
    config.archive = s.archive_mode === "1";
    $("#archive-banner").classList.toggle("hidden", !config.archive);
    document.body.classList.toggle("archive", config.archive);
  }
  // day / night chosen by the couple ("" = follow the clock)
  if (s.time_mode !== undefined) {
    config.time.mode = s.time_mode || "auto";
    if (theWorld) theWorld.scenery.night = isNightNow(config.time);
  }
};
applySettings(await backend.getSettings().catch(() => ({})));
// In keepsake mode nothing new is saved (the photo booth still lets guests keep their photo).
const ARCHIVED = "งานจบแล้ว ขอบคุณที่มาร่วมงานนะ 💕 ตอนนี้เป็นโหมดที่ระลึก ดูได้อย่างเดียว ส่งเพิ่มไม่ได้แล้ว";
for (const k of ["uploadPhoto", "postMessage", "addWish", "addSong", "addSingle"]) {
  const send = backend[k];
  if (send) backend[k] = (...args) => (config.archive ? Promise.reject(new Error(ARCHIVED)) : send.apply(backend, args));
}
const w = config.wedding;
document.title = w.title;
$("#wedding-title").textContent = w.title;
$("#wedding-sub").textContent = `${w.couple} · ${w.date}`;
$("#wedding-welcome").textContent = w.welcome;
$("#hud-title").textContent = `💒 ${w.couple}`;
$("#env-from").textContent = `From: ${w.couple}`;
$("#env-names").textContent = w.couple;
$("#env-date").textContent = w.date;
if (!backend.online) { $("#demo-banner").classList.remove("hidden"); document.body.classList.add("demo"); }

// The bride & groom play as themselves (started from the admin page's 💍 Couple tab).
let role = store.get("coupleRole");                       // "bride" | "groom" | null
if (role && !(await backend.admin.session().catch(() => null))) { store.set("coupleRole", null); role = null; }

// What this guest looks like. Saved on the device so a refresh keeps the outfit.
const stateKey = role ? "coupleState" : "guest";
const state = store.get(stateKey, { name: "", status: "", look: {} });
// a guest keeps the name they claimed on this phone; the couple uses their own name
$("#join-customizer").append(customizer(config, state, { lockedName: role ? null : store.get("myName") }));

// Shared "game" object handed to every station module.
const listeners = {};
const game = {
  config,
  state,
  backend,
  world: null,
  room: null,
  on(name, fn) { (listeners[name] ||= []).push(fn); },
  emit(name, data) { (listeners[name] || []).forEach((fn) => fn(data)); },
  // Tell everyone (including me) that something happened, e.g. "message"
  broadcast(name, data) { game.room?.broadcast(name, data); game.emit(name, data); },
  role,
  save() { store.set(stateKey, state); },
  setName(name) {                                         // only the couple can rename
    state.name = (name || "").trim().slice(0, 24) || state.name;
    game.save();
    game.world.upsertPlayer({ id: game.world.me.id, name: state.name });
    game.sharePresence();
  },
  setLook(look) {
    state.look = look;
    game.save();
    game.world.upsertPlayer({ id: game.world.me.id, look });
    game.sharePresence();
  },
  setStatus(text) {
    state.status = (text || "").slice(0, 60);
    game.save();
    game.world.upsertPlayer({ id: game.world.me.id, status: state.status });
    game.sharePresence();
  },
  // Who I am + where I'm standing, for guests who join later.
  sharePresence() {
    const me = game.world.me;
    game.room?.update({ name: state.name, status: state.status, look: state.look, role: role || undefined, x: Math.round(me.x), y: Math.round(me.y), dir: me.dir });
  },
};
window.game = game; // handy for debugging in the browser console

// A random secret that proves "this phone owns this name". Kept on the device.
let deviceToken = store.get("deviceToken");
if (!deviceToken) {
  deviceToken = crypto.randomUUID?.() || "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (Math.random() * 16) >> (c / 4)).toString(16));
  store.set("deviceToken", deviceToken);
}

// One phone = one name. After the first join the name is remembered as
// "myName" and the guest goes straight back in on refresh / reopen.
async function enter() {
  state.name = (state.name || "").trim().replace(/\s+/g, " ").slice(0, 24);
  if (!state.name) return toast("Please type your name first 😊");
  const btn = $("#join-btn");
  btn.disabled = true;
  try {
    if (!(await backend.claimName(state.name, deviceToken))) {
      const mine = store.get("myName");
      if (mine && mine !== state.name) return toast(`This phone already joined as "${mine}" 🙂`, 4000);
      if (mine) {                              // freed by the couple and taken by someone else
        store.set("myName", null);
        $("#join-customizer input").readOnly = false;
      }
      return toast(`"${state.name}" is already taken. Please choose another name 🙏`, 4000);
    }
  } catch (e) {
    return toast(`Could not check your name: ${e.message}`, 4000);
  } finally {
    btn.disabled = false;
  }
  store.set("myName", state.name);
  game.save();
  $("#join").classList.add("hidden");
  $("#game").classList.remove("hidden");
  startGame();
}
$("#join-btn").addEventListener("click", enter);

if (role) {                                               // the couple goes straight in
  $("#join").classList.add("hidden");
  $("#game").classList.remove("hidden");
  startGame();
}

const myName = !role && store.get("myName");

// Guests always see the invitation envelope; tapping it opens the letter (join
// card) and they tap "Enter the party" themselves. Returning guests keep their name.
if (!role) {
  const scene = $("#envelope-scene"), card = $("#join .join-card");
  scene.classList.remove("hidden");
  card.style.visibility = "hidden";
  $("#envelope").addEventListener("click", () => {
    if (scene.classList.contains("opening")) return;
    scene.classList.add("opening");
    const quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => {
      scene.classList.add("gone");
      card.style.visibility = "";
      card.classList.add("unfold");
      setTimeout(() => scene.classList.add("hidden"), 700);
    }, quick ? 0 : 1500);
  }, { once: false });
}
if (myName) {
  state.name = myName;
  $("#join-btn").textContent = `Enter the party as ${myName} 🎉`;
  $("#env-to").textContent = `To: ${myName} 💕`;          // the envelope is addressed to them
}

// Background music everywhere; dance playlist (or the guest's own) on the dance floor.
function setupMusic(world) {
  setupPlayer();
  game.on("settings", (s) => applySettings(s));
  // backup: pick up changes from the admin page even if the live message was missed
  setInterval(() => backend.getSettings().then(applySettings).catch(() => {}), 120000);
  const pick = () => {
    const m = config.music;
    const onFloor = world.me && world.danceZones.some((z) => inside(world.me, z, 0));
    const mine = store.get("myDancePlaylist");
    if (onFloor && embedFor(mine)) return [mine, "💃 Your dance playlist"];
    if (onFloor && embedFor(m.danceFloor)) return [m.danceFloor, "💃 Dance floor"];
    return [m.playlist, `🎵 ${m.title || "Background music"}`];
  };
  const update = () => {
    const [link, title] = pick();
    setMusic(link, title);
    const any = embedFor(config.music.playlist) || embedFor(config.music.danceFloor) || embedFor(store.get("myDancePlaylist"));
    $("#hud-music").classList.toggle("hidden", !any);
  };
  update();
  setInterval(update, 700);
  startMusic();      // starts right after "Enter the party" (phones may need one tap on the player)
}

async function startGame() {
  const stations = createStations(config, game);
  const world = new World($("#world"), config, stations);
  game.world = world;
  theWorld = world;

  const myId = crypto.randomUUID?.() || String(Math.random()).slice(2);
  const spawn = config.world.spawn;
  await world.upsertPlayer({
    id: myId, name: state.name, status: state.status, look: state.look, role: role || undefined,
    x: spawn.x + Math.round(Math.random() * 160 - 80), y: spawn.y + Math.round(Math.random() * 80 - 40),
  }, true);

  // Re-share my position a moment after I stop walking (cheap: not on every step)
  let presenceTimer;
  const sharePresenceSoon = () => {
    clearTimeout(presenceTimer);
    presenceTimer = setTimeout(() => (world.me.moving ? sharePresenceSoon() : game.sharePresence()), 1500);
  };

  world.onWalk = (walk) => {
    game.room.broadcast("walk", { id: myId, ...walk });
    sharePresenceSoon();
  };

  game.room = backend.joinRoom({
    id: myId,
    state: { name: state.name, status: state.status, look: state.look, role: role || undefined, x: world.me.x, y: world.me.y, dir: 1 },
    onStatus: (online) => $("#connection").classList.toggle("hidden", online),
    onPlayers: async (list) => {
      const ids = new Set(list.map((p) => p.id));
      for (const id of world.players.keys()) if (id !== myId && !ids.has(id)) world.removePlayer(id);
      for (const p of list) if (p.id !== myId) await world.upsertPlayer(p);
      $("#hud-online").textContent = `👥 ${world.players.size}`;
    },
    onEvent: (type, data) => {
      if (type === "walk") world.walk(data);
      else game.emit(type, data);
    },
  });

  // Card at the top when you walk into a station: a short line + "go" / "later".
  // "Later" hides it until you walk out of that station and back in.
  const prompt = $("#station-prompt");
  world.onNearStation = (s) => {
    prompt.classList.toggle("hidden", !s);
    if (!s) return;
    const p = s.def.prompt || {};
    prompt.querySelector(".sp-title").textContent = `${s.def.icon} ${s.def.label}`;
    prompt.querySelector(".sp-text").textContent = p.text || "";
    prompt.querySelector(".sp-text").hidden = !p.text;
    $("#station-go").textContent = p.button || `${s.def.icon} Open ${s.def.label}`;
  };
  $("#station-go").addEventListener("click", () => world.nearStation?.module.open());
  $("#station-later").addEventListener("click", () => prompt.classList.add("hidden"));

  $("#hud-status").addEventListener("click", () => {
    const input = el("input", { maxlength: 60, value: state.status, placeholder: "e.g. Looking for the dessert table 🍰" });
    let done2 = null;
    const done = () => { done2?.(); game.setStatus(input.value); closeModal(); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") done(); });
    const nameInput = role ? el("input", { maxlength: 24, value: state.name, placeholder: "Your name" }) : null;
    if (nameInput) done2 = () => game.setName(nameInput.value);
    openModal("💬 Your status", el("div", {},
      nameInput ? el("label", {}, "Your name") : null,
      nameInput,
      el("label", {}, "Status"),
      el("p", { class: "muted" }, "Shown above your head when other guests are near you."),
      input,
      el("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" },
        el("button", { class: "btn", onclick: () => { input.value = ""; done(); } }, "Clear"),
        el("button", { class: "btn primary", onclick: done }, "Save")),
    ));
    input.focus();
  });
  $("#hud-wardrobe").addEventListener("click", () => {
    stations.find((s) => s.def.type === "wardrobe")?.module.open();
  });

  const showTime = () => { $("#hud-time").textContent = world.scenery.night ? "🌙" : "☀️"; };
  showTime();
  setInterval(showTime, 15000);

  setupChat(game);
  setupMusic(world);
  setupConfetti(game);
  if (role) {
    $("#hud-couple").classList.remove("hidden");
    $("#hud-couple").addEventListener("click", () => openModal("✨ Couple", coupleMenu(game)));
  }
  world.start();
}
