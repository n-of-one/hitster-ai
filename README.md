# Hitster (browser edition)

A Hitster-style music game. The browser tab plays a hidden song through your Spotify Premium account. Players guess where it fits on their timeline, then you reveal the title, artist and year.

## One-time Spotify setup

1. Go to <https://developer.spotify.com/dashboard> and log in with your Spotify account.
2. Click **Create app**.
   - App name and description: anything you like (e.g. "Hitster").
   - **Redirect URI**: `http://127.0.0.1:8888/` (type it exactly, then click *Add*).
   - Under "Which API/SDKs are you planning to use?", tick **Web API** and **Web Playback SDK**.
   - Accept the terms and click **Save**.
3. Open the app's **Settings** and copy the **Client ID**.
4. Paste it into `config.js` in place of `PASTE_YOUR_CLIENT_ID_HERE`.

The app stays in Spotify's "development mode". That's fine: you (the owner) can log in. Other Spotify accounts only work if you add them under *User Management*.

## Run

Requires [Node.js](https://nodejs.org/) 18 or newer (on Windows: `winget install OpenJS.NodeJS.LTS`).

```bash
cd hitster-ai
npm start
```

(No `npm install` needed. The server in `server.mjs` uses only Node's built-in modules.) Setting up on a new computer with Claude Code? Claude reads `CLAUDE.md`, which has the full setup steps.

Open **http://127.0.0.1:8888/** in Chrome or Firefox. Use `127.0.0.1`, not `localhost`, because it has to match the Redirect URI. Log in, and the game continues where you left off. A song is looked up on Spotify only when its turn comes (the next player's song is looked up in the background).

## Controls

| Key            | Action                              |
|----------------|-------------------------------------|
| `Space`        | Play / stop (resumes where it was)  |
| `R`            | Reveal title + artist + year (again: hide) |
| `B`            | Go back 30 seconds                  |
| `F`            | Skip 30 seconds forward             |
| `S`            | Skip song: this player gets their next song |
| `P` / `←`      | Previous player (back to their last song) |
| `N` / `→`      | Next player                         |
| `K`            | Skip round: every player discards their next song; the turn stays |

## Notes

- **Spotify Connect shows the current song on your other devices** (the phone app, for example, shows "Playing on Hitster"). Keep phones out of sight while playing.
- `N` passes the turn to the next player, whose name is shown at the top. Players take turns in the order of `players.json`. A player who has had all their songs isn't skipped: their turn shows "<name> needs new songs!" until they get a new playlist.
- Songs play **in file order** (no shuffling). For each player the app remembers which songs they've had, played or skipped, and whose turn it is. This is saved in `progress.json` (written by the server) and in the browser, so a restart continues where you were.
- A player's current song is the first song in their playlist they haven't had yet. A new playlist can therefore keep the unplayed songs at the top and add new ones after them.
- Songs live in `songs/<player>.json`. The `year` there is used for the reveal, because Spotify's release dates are often those of remasters. You can add a `"spotifyId"` to pin a specific recording. Otherwise the app searches for one and caches the result in the browser. Clear the site data to force a new search.

## Players

`players.json` lists each player with their name, a prompt describing their music, and their song file:

```json
{ "name": "Floor", "prompt": "classical music", "songs": "songs/floor.json" }
```

The song files are written from the prompts (for now by asking Claude). Each song file starts with its prompt: `{ "prompt": "...", "songs": [...] }`. The songs are a list of `{ "title", "artist", "year", "country" }` (country of the artist, shown on reveal; optional). For soundtracks use `"movie"` instead of `"country"`: the movie's name is shown in its place, in a mixed order of years.

`used` archives old playlists. New songs are chosen so they don't appear in `used` or in the current playlist. `progress.json` shows which songs each player has already had.
