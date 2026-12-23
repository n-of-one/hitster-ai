# Hitster (browser edition): instructions for Claude Code

A Hitster-style music game that runs in the browser. A small Node server (`server.mjs`, no dependencies) serves the page. The page plays hidden songs through the user's **Spotify Premium** account with the Spotify Web Playback SDK. Players guess the year, then the card is revealed. Each player has their own playlist, made by Claude from a prompt.

The human-facing manual is `README.md`. This file tells you, Claude, how to set the game up on a new computer and how to make playlists.

---

## 1. First-time setup on a new computer (Windows)

Walk the user through these steps. Run the commands yourself where you can. Ask the user to do the steps that need their browser or their Spotify account.

### 1.1 Node.js
Check `node --version`. If Node is missing or older than v18, ask the user to install it:
```powershell
winget install OpenJS.NodeJS.LTS
```
Afterwards a **new** terminal (or a restarted Claude Code session) is needed for `node` to be on the PATH. No `npm install` is needed, because the project has no dependencies.

### 1.2 Get the project
```powershell
git clone https://github.com/n-of-one/hitster-ai.git
cd hitster-ai
```

### 1.3 Spotify
The user needs **Spotify Premium**, because the Web Playback SDK refuses free accounts. The `CLIENT_ID` in `config.js` belongs to the original owner's Spotify developer app. Spotify's development mode only lets allow-listed accounts log in, so pick one of these:

- **A. Own Spotify app (recommended, about 3 minutes):**
  1. Go to <https://developer.spotify.com/dashboard>, log in with the user's own Spotify account and click **Create app**.
  2. Any name and description will do. **Redirect URI**: exactly `http://127.0.0.1:8888/` (click *Add*). Tick **Web API** and **Web Playback SDK**. Then save.
  3. Copy the **Client ID** from the app's Settings into `config.js` (`CLIENT_ID: "..."`). Leave `REDIRECT_URI` as it is.
- **B. Use the original owner's app:** the owner adds the user's Spotify e-mail address under *User Management* in their dashboard. Then nothing needs to change.

### 1.4 Start the server
```powershell
npm start
```
Run it in the background so the session stays usable: it keeps running and prints `Hitster running at http://127.0.0.1:8888/`. If Windows Firewall asks, access is not needed, because the server only listens on 127.0.0.1. Port 8888 is fixed, because it has to match the Spotify Redirect URI.

### 1.5 Play
The user opens **http://127.0.0.1:8888/** in Chrome, Edge or Firefox. It must be `127.0.0.1` and not `localhost`, because the login only works on the exact Redirect URI. They log in with Spotify, and the first player's card appears.
- If the page shows a red message saying the Client ID is missing, `config.js` still has the placeholder.
- `INVALID_CLIENT: Invalid redirect URI` means the Redirect URI in the Spotify dashboard doesn't exactly match `http://127.0.0.1:8888/`.
- "Spotify Premium is required" means a free account is being used.
- Songs listed in orange under "Not found on Spotify" were skipped. Fix them by adding `"spotifyId": "<track id>"` to that song.

### 1.6 Set up the new group's players
The repo comes with the original family's players and playlists. For a new group:
1. Ask the user for each player's **name** and **music prompt**, for example "rock 1990-2000" or "songs from Disney movies".
2. Rewrite `players.json`, with one entry per player, in turn order:
   ```json
   { "name": "Anna", "prompt": "rock 1990-2000", "songs": "songs/anna.json", "used": "songs/used/anna.json" }
   ```
3. For each player, create `songs/used/<name>.json` containing `[]` and write their playlist `songs/<name>.json` (see section 2).
4. Old players' files that are no longer in `players.json` can be deleted.
5. Reset progress: write `progress.json` as `{ "savedAt": <current time in ms, e.g. Date.now()>, "turn": "<first player's name>", "players": {} }`. The app uses the newest of `progress.json` and the browser's copy, so this reset overrides old browser data.
6. The user reloads the page. If the server was running before these edits, restarting it is not necessary, because files are read on every request.

---

## 2. Making playlists (the main ongoing task)

The user will ask things like "new playlist for Anna", "change Bob's prompt to 80s disco" or "add 10 songs for Anna".

### Hard rules
- **Never reveal songs in your replies.** The user plays the game too. Don't name titles, artists or years in chat, summaries, tables or examples. Report only the player, the number of songs, and anything that needs the user's attention, such as unclear years flagged without naming the song. Exception: the user asks about a specific song, or a song needs fixing.
- **Full artist credit:** for example "Bill Medley & Jennifer Warnes", "Lady Gaga & Bradley Cooper" or "Guus Meeuwis & Vagant". Never shorten it to the lead artist.
- **Year = the year the recording was first released.** Use the original single or album release, not a remaster or compilation. If you aren't sure, verify it. Wikipedia raw wikitext (`https://<lang>.wikipedia.org/w/index.php?title=<Page>&action=raw`) and MusicBrainz (`https://musicbrainz.org/ws/2/recording/?query=...&fmt=json`) work well from a script. For MusicBrainz, send a descriptive User-Agent and at most 1 request per second.
- **Mixed order of years.** Songs play in file order with no shuffling, so don't sort them chronologically.
- **No repeats:** a new song must not appear in the player's `songs/used/<name>.json` or in their current playlist. Compare artist and title, normalized.
- Follow every constraint in the prompt, such as a period, "no Dutch songs", "traditional, no remakes" or "no English". Check every song against it.
- Default size is **10 songs**, unless the user asks for another number.

### File format
`songs/<name>.json`, with the prompt at the top:
```json
{
  "prompt": "rock 1990-2000",
  "songs": [
    { "title": "...", "artist": "...", "year": 1994, "country": "USA" }
  ]
}
```
- `country` is the artist's country. It's shown on the revealed card.
- For **soundtrack** prompts, use `"movie": "<movie name>"` **instead of** `country`. The card then shows the movie.
- Optional: `"spotifyId"` pins an exact Spotify track.
- Keep the prompt the same in `players.json` and at the top of the playlist file.

### Changing a playlist
- **New prompt or "renew playlist":** move all songs of the current playlist to `songs/used/<name>.json` (append them and skip duplicates). Then write the new playlist, so the player starts at song 1.
- **"Add songs":** append the new songs after the existing ones. Progress is kept.
- **Removing or replacing single songs:** move the removed songs to `used` and put the replacements in the same positions.
- Before renewing, you can read `progress.json`, which lists the songs each player has had as `"artist|title"`. Use it when the user asks to keep the songs that haven't been played yet. The browser also keeps progress, and it can be newer than the file.

### How progress works (for reasoning about changes)
For each player, the app stores the list of songs they've had, played or skipped. A player's current song is the first song in their playlist file that isn't in that list. Matching tolerates a corrected artist credit: an entry "X|Title" still matches "X & Y|Title". A player whose songs have all been played stays in the rotation, and their card shows "<name> needs new songs!". That is the cue to make them a new playlist.

---

## 3. Code overview
- `server.mjs`: static file server on 127.0.0.1:8888. Also handles `POST /progress`, which writes `progress.json`.
- `app.js`: Spotify login (PKCE, Client ID only), the Web Playback SDK player, song lookup via Spotify search (cached in localStorage), turns, progress and keyboard controls.
- `index.html` and `style.css`: the UI. `config.js`: the Client ID and Redirect URI.
- `players.json`, `songs/*.json`, `songs/used/*.json` and `progress.json`: the game data.
