"use strict";

const { CLIENT_ID, REDIRECT_URI } = window.HITSTER_CONFIG;
const SCOPES = "streaming user-read-email user-read-private user-modify-playback-state";
const API = "https://api.spotify.com/v1";

const $ = (id) => document.getElementById(id);

function setStatus(msg, isError = false) {
  const el = $("status");
  el.textContent = msg;
  el.classList.toggle("error", isError);
}

// ---------------------------------------------------------------- Auth (PKCE)

function randomString(len) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

async function sha256Base64Url(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function startLogin() {
  const verifier = randomString(64);
  localStorage.setItem("pkce_verifier", verifier);
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    code_challenge_method: "S256",
    code_challenge: await sha256Base64Url(verifier),
  });
  location.href = "https://accounts.spotify.com/authorize?" + params;
}

function saveToken(data) {
  localStorage.setItem("access_token", data.access_token);
  if (data.refresh_token) localStorage.setItem("refresh_token", data.refresh_token);
  localStorage.setItem("expires_at", String(Date.now() + (data.expires_in - 60) * 1000));
}

async function tokenRequest(body) {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  });
  if (!res.ok) throw new Error("Token request failed: " + (await res.text()));
  saveToken(await res.json());
}

async function handleRedirect() {
  const params = new URLSearchParams(location.search);
  if (params.has("error")) {
    history.replaceState(null, "", REDIRECT_URI);
    throw new Error("Spotify login refused: " + params.get("error"));
  }
  const code = params.get("code");
  if (!code) return;
  await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: localStorage.getItem("pkce_verifier"),
  });
  localStorage.removeItem("pkce_verifier");
  history.replaceState(null, "", REDIRECT_URI);
}

async function getToken() {
  const expiresAt = Number(localStorage.getItem("expires_at") || 0);
  if (Date.now() < expiresAt) return localStorage.getItem("access_token");
  const refresh = localStorage.getItem("refresh_token");
  if (!refresh) return null;
  try {
    await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
    return localStorage.getItem("access_token");
  } catch {
    localStorage.removeItem("refresh_token");
    return null;
  }
}

async function api(path, options = {}) {
  const token = await getToken();
  const res = await fetch(API + path, {
    ...options,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...options.headers },
  });
  if (!res.ok) throw new Error(`Spotify API ${res.status}: ${await res.text()}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

// ---------------------------------------------------------- Song resolution

const BAD_VERSION = /\b(live|karaoke|instrumental|cover|tribute|remix|acoustic|demo)\b/i;

function clean(s) {
  return s.replace(/[()'".!?,]/g, " ").replace(/\s+/g, " ").trim();
}

const norm = (s) => s.normalize("NFD").replace(/[^a-z0-9]/gi, "").toLowerCase();

function pickTrack(items, song) {
  const artist = norm(song.artist);
  const byArtist = items.filter((t) => t.artists.some((a) => {
    const n = norm(a.name);
    return n === artist || n.includes(artist) || artist.includes(n);
  }));
  return byArtist.find((t) => !BAD_VERSION.test(t.name)) || byArtist[0] || null;
}

async function resolveSong(song) {
  if (song.spotifyId) return song.spotifyId;
  const cacheKey = "track:" + song.artist + "|" + song.title;
  const cached = localStorage.getItem(cacheKey);
  if (cached) return cached;

  // Strict field search first; free text as fallback (classical titles on Spotify
  // are long, e.g. "Für Elise, WoO 59", and artist names vary: "Run–DMC").
  let best = null;
  for (const q of [
    `track:${clean(song.title)} artist:${clean(song.artist)}`,
    `${clean(song.title)} ${clean(song.artist)}`,
  ]) {
    const data = await api(`/search?type=track&limit=10&q=${encodeURIComponent(q)}`);
    best = pickTrack(data?.tracks?.items || [], song);
    if (best) break;
  }
  if (!best) return null;
  localStorage.setItem(cacheKey, best.id);
  return best.id;
}

// ------------------------------------------------------------------- Player

let player = null;
let deviceId = null;
let activated = false;

function hideMediaMetadata() {
  // Keep the OS media overlay / lock screen from showing the song title.
  if ("mediaSession" in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: "Hitster", artist: "?" });
  }
}

function createPlayer() {
  return new Promise((resolve, reject) => {
    player = new Spotify.Player({
      name: "Hitster",
      getOAuthToken: async (cb) => cb(await getToken()),
      volume: 0.8,
    });
    player.addListener("ready", ({ device_id }) => { deviceId = device_id; resolve(); });
    player.addListener("not_ready", () => setStatus("Spotify player went offline…", true));
    player.addListener("initialization_error", ({ message }) => reject(new Error("Player init: " + message)));
    player.addListener("authentication_error", ({ message }) => reject(new Error("Player auth: " + message)));
    player.addListener("account_error", () => reject(new Error("Spotify Premium is required for playback.")));
    player.addListener("playback_error", ({ message }) => setStatus("Playback error: " + message, true));
    player.addListener("player_state_changed", (state) => {
      hideMediaMetadata();
      if (!state) return;
      // Our own play/stop state is the source of truth: the SDK reports "paused"
      // while a track is still loading. Only use it to notice that a song ended.
      const ended = state.paused && state.position === 0 && game.lastPosition > 0;
      game.lastPosition = state.position;
      if (ended && game.isPlaying) {
        game.isPlaying = false;
        game.started = false; // next Space restarts the song from the beginning
        render();
      }
    });
    player.connect().then((ok) => { if (!ok) reject(new Error("Could not connect Spotify player.")); });
  });
}

const sdkReady = new Promise((resolve) => { window.onSpotifyWebPlaybackSDKReady = resolve; });

// --------------------------------------------------------------------- Game

const game = {
  players: [],      // [{ name, deck: [song], played: [key], pos }]
  turn: 0,          // index into players
  started: false,   // current card has been started at least once
  isPlaying: false,
  lastPosition: 0,
  revealed: false,
  busy: false,
  ready: Promise.resolve(),
};

// Progress is tracked per song: each player has an ordered list of songs they
// have had ("artist|title"). Their current song is the first song in their
// playlist that isn't in that list, so a new playlist file can keep the songs
// that weren't played yet. Saved to progress.json (via server.mjs) and to the
// browser as a backup.
const songKey = (s) => `${s.artist}|${s.title}`;

// Has the player had this song? Tolerant of a corrected artist credit: an
// entry "Bill Medley|Title" still matches "Bill Medley & Jennifer Warnes|Title".
function hadSong(p, song) {
  const title = norm(song.title), artist = norm(song.artist);
  return p.played.some((k) => {
    const i = k.lastIndexOf("|");
    return norm(k.slice(i + 1)) === title && artist.includes(norm(k.slice(0, i)));
  });
}

function refresh(p) {
  p.pos = p.deck.findIndex((s) => !hadSong(p, s));
  if (p.pos < 0) p.pos = p.deck.length;
}

// The player has had their current song (played or skipped).
function take(p) {
  if (p.pos < p.deck.length) p.played.push(songKey(p.deck[p.pos]));
  refresh(p);
}

function progressData() {
  const players = {};
  for (const p of game.players) players[p.name] = p.played;
  return { savedAt: Date.now(), turn: currentPlayer()?.name, players };
}

function saveProgress() {
  const data = JSON.stringify(progressData(), null, 2);
  localStorage.setItem("progress", data);
  fetch("progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: data })
    .catch((e) => console.warn("Could not save progress.json", e));
}

// Use the newest of progress.json and the browser's copy (a reset written to
// progress.json then wins over older browser data, and vice versa).
async function loadProgress() {
  let file = null, local = null;
  try {
    const res = await fetch("progress.json", { cache: "no-store" });
    if (res.ok) file = await res.json();
  } catch {}
  try {
    local = JSON.parse(localStorage.getItem("progress"));
  } catch {}
  if (file || local) {
    return (file?.savedAt || 0) >= (local?.savedAt || 0) ? file || local : local;
  }
  // Older versions stored a position per player in a fixed playlist.
  const players = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k.startsWith("progress:")) continue;
    try {
      const { sig, pos } = JSON.parse(localStorage.getItem(k));
      players[k.slice("progress:".length)] = sig.split("\n").slice(0, pos);
    } catch {}
  }
  return { turn: localStorage.getItem("turn"), players };
}

const currentPlayer = () => game.players[game.turn];
const current = () => {
  const p = currentPlayer();
  return p && p.deck[p.pos];
};

async function play() {
  if (game.busy || !current()) return;
  if (!activated) { await player.activateElement(); activated = true; }
  game.busy = true;
  try {
    await game.ready;
    if (!current()) return;
    if (!game.started) {
      game.lastPosition = 0;
      await api(`/me/player/play?device_id=${deviceId}`, {
        method: "PUT",
        body: JSON.stringify({ uris: ["spotify:track:" + current().spotifyId], position_ms: 0 }),
      });
      game.started = true;
    } else {
      await player.resume();
    }
    game.isPlaying = true;
    setStatus("");
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    game.busy = false;
    render();
  }
}

async function stop() {
  if (!game.started) return;
  await player.pause();
  game.isPlaying = false;
  render();
}

function toggle() {
  return game.isPlaying ? stop() : play();
}

function reveal() {
  if (!current()) return;
  game.revealed = !game.revealed; // R again hides the card
  render();
}

const hasSongs = (p) => p.pos < p.deck.length;

// Find the next player (starting with the current one if includeSelf) who still
// has songs left. If nobody has, the turn stays and current() is undefined.
// Turns go round in order. A player without songs left isn't skipped: their
// turn shows that they need a new playlist.
function nextTurn() {
  game.turn = (game.turn + 1) % game.players.length;
}

const missing = [];

// Look up a song on Spotify once; later calls get the same promise.
function lookup(song) {
  if (!song.lookup) {
    song.lookup = resolveSong(song)
      .catch((e) => { console.warn("Search failed for", song, e); return null; })
      .then((id) => {
        song.spotifyId = id;
        if (!id) {
          missing.push(`${song.owner}: ${song.artist} – ${song.title}`);
          $("warnings").textContent = "Not found on Spotify (skipped): " + missing.join("; ");
        }
        return id;
      });
  }
  return song.lookup;
}

// Make sure the current card has a Spotify track (dropping songs that can't be
// found), then look up the next player's song in the background.
async function prepareTurn() {
  for (;;) {
    const card = current();
    if (!card) break;
    if (await lookup(card)) break;
    const p = currentPlayer();
    if (p.deck[p.pos] === card) { take(p); saveProgress(); }
  }
  render();
  const n = game.players.length;
  for (let i = 1; i <= n; i++) {
    const q = game.players[(game.turn + i) % n];
    if (hasSongs(q)) { lookup(q.deck[q.pos]); break; }
  }
}

function newCard() {
  saveProgress();
  game.started = false;
  game.isPlaying = false;
  game.revealed = false;
  game.ready = prepareTurn();
  render();
}

async function next() {
  if (game.started) await player.pause();
  if (current()) take(currentPlayer());
  nextTurn();
  newCard();
}

// Undo "Next player": go back to the previous player (skipping anyone who
// hasn't had a song yet) and give them back their last song.
// Undo "Next player": back to the previous player, who gets their last song
// back (if they had one from their current playlist).
async function previous() {
  if (game.started) await player.pause();
  const n = game.players.length;
  game.turn = (game.turn - 1 + n) % n;
  const p = currentPlayer();
  const last = p.played.findLastIndex((k) => p.deck.some((s) => hadSong({ played: [k] }, s)));
  if (last >= 0) {
    p.played.splice(last, 1);
    refresh(p);
  }
  newCard();
}

// Every player discards their next song; the turn stays with the current player.
async function skipRound() {
  if (!game.players.some(hasSongs)) return;
  if (game.started) await player.pause();
  for (const p of game.players) if (hasSongs(p)) take(p);
  newCard();
}

// The current player skips this song and gets their next one.
async function skipSong() {
  if (!current()) return;
  if (game.started) await player.pause();
  take(currentPlayer());
  newCard();
}

async function back() {
  if (!game.started) return;
  const state = await player.getCurrentState();
  if (!state) return;
  await player.seek(Math.max(0, state.position - 30000));
}

async function forward() {
  if (!game.started) return;
  const state = await player.getCurrentState();
  if (!state) return;
  await player.seek(Math.min(state.position + 30000, state.duration - 1000));
}

function render() {
  const card = current();
  const p = currentPlayer();
  $("player-name").textContent = p.name;
  if (!card) {
    // This player has had all their songs: they stay in the rotation and need
    // a new playlist. Only the turn buttons work.
    $("counter").textContent = `All ${p.deck.length} songs played`;
    $("play-state").textContent = `${p.name} needs new songs!`;
    $("card").className = "card empty";
    for (const id of ["btn-toggle", "btn-back", "btn-forward", "btn-reveal", "btn-skip-song"]) $(id).disabled = true;
    for (const id of ["btn-prev", "btn-next", "btn-skip"]) $(id).disabled = false;
    $("btn-skip").disabled = !game.players.some(hasSongs);
    return;
  }
  for (const b of document.querySelectorAll(".controls button")) b.disabled = false;
  const done = p.deck.filter((s) => hadSong(p, s)).length;
  $("counter").textContent = `Song ${done + 1} / ${p.deck.length}`;
  $("card").className = "card" + (game.revealed ? " revealed" : "") + (game.isPlaying ? " playing" : "");
  $("play-state").textContent = card.spotifyId === undefined ? "Loading song…"
    : game.isPlaying ? "Playing…  (Space to stop)"
    : game.started ? "Stopped  (Space to resume, R to reveal)" : "Press Space to play";
  $("btn-toggle").innerHTML = "<kbd>Space</kbd> " + (game.isPlaying ? "Stop" : "Play");
  $("reveal-year").textContent = game.revealed ? card.year : "";
  $("reveal-title").textContent = game.revealed ? card.title : "";
  $("reveal-artist").textContent = game.revealed ? card.artist : "";
  // Soundtrack songs show their movie in the place of the country.
  $("reveal-country").textContent = game.revealed ? card.movie || card.country || "" : "";
}

function bindControls() {
  $("btn-toggle").onclick = toggle;
  $("btn-reveal").onclick = reveal;
  $("btn-next").onclick = next;
  $("btn-prev").onclick = previous;
  $("btn-forward").onclick = forward;
  $("btn-back").onclick = back;
  $("btn-skip-song").onclick = skipSong;
  $("btn-skip").onclick = skipRound;
  // Don't leave buttons focused, or Space would also "click" the focused button.
  for (const b of document.querySelectorAll("button")) b.addEventListener("click", () => b.blur());
  document.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === " ") { e.preventDefault(); toggle(); }
    else if (k === "r") reveal();
    else if (k === "n" || k === "arrowright") next();
    else if (k === "p" || k === "arrowleft") previous();
    else if (k === "f") forward();
    else if (k === "b") back();
    else if (k === "s") skipSong();
    else if (k === "k") skipRound();
  });
}

// --------------------------------------------------------------------- Boot

async function main() {
  if (!CLIENT_ID || CLIENT_ID.startsWith("PASTE_")) {
    setStatus("Set your Spotify Client ID in config.js first (see README.md).", true);
    return;
  }
  if (location.origin + "/" !== REDIRECT_URI) {
    setStatus(`Open the app at ${REDIRECT_URI} (Spotify requires the exact redirect address).`, true);
    return;
  }

  await handleRedirect();
  if (!(await getToken())) {
    setStatus("");
    $("login-view").hidden = false;
    $("login-btn").onclick = startLogin;
    return;
  }

  setStatus("Connecting Spotify player…");
  await sdkReady;
  await createPlayer();

  const fetchJson = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
    return res.json();
  };
  const playerDefs = await fetchJson("players.json");
  // A playlist file is { "prompt": "...", "songs": [...] } (or a plain list).
  const lists = (await Promise.all(playerDefs.map((p) => fetchJson(p.songs))))
    .map((f) => (Array.isArray(f) ? f : f.songs));
  // Songs play in file order and are looked up on Spotify only when it's their
  // turn (see prepareTurn).
  const progress = await loadProgress();
  game.players = playerDefs.map((p, i) => {
    const q = {
      name: p.name,
      deck: lists[i].map((song) => ({ ...song, owner: p.name })),
      played: progress.players?.[p.name] || [],
      pos: 0,
    };
    refresh(q);
    return q;
  });
  game.turn = Math.max(0, game.players.findIndex((p) => p.name === progress.turn));

  setStatus("");
  $("game-view").hidden = false;
  bindControls();
  newCard();
}

main().catch((e) => { console.error(e); setStatus(e.message, true); });
