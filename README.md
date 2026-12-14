# Music Player

A simple, modern Windows music player for a network-share library organised as one folder per artist
(e.g. `\\192.168.1.145\rootshare\miscprojects\ytdlp`).

## Download

**[Download the latest installer](https://github.com/trendlinepros-afk/music-player/releases/latest/download/Music-Player-Setup.exe)**

Windows may show a SmartScreen warning because the app isn't code-signed: click **More info → Run anyway**.

## Features

- **Scan library for changes**: finds new songs and sorts each new artist into a category (Hip-Hop, Rap, R&B,
  Pop, Country, Electronic, Rock, Latin, …). Only new music is processed; known songs and artists are skipped.
  Categories live **inside the app only**. Your folders and files are never moved or changed.
- Change an artist's category yourself from the artist page. Your choice is never overwritten by a scan.
- **Check for updates**: installs the newest release from GitHub in one click.
- Keyboard **media keys** (play/pause, next, previous, stop) work even when the app is in the background,
  plus Windows' media overlay. `Space` = play/pause, `Ctrl+←/→` = previous/next, `Ctrl+F` = search.
- **Playlists**: create, rename, delete, and drag to reorder (songs inside a playlist, and the playlists themselves). Add the playing song with the **+** button next to repeat, or
  right-click / hover any song.
- **Song Assistant** (DeepSeek): describe a vibe and it builds a playlist from your library, then keep chatting to
  fine-tune it. Add your DeepSeek API key in Settings (stored encrypted on your PC).
- Shuffle, repeat, search, recently added, album art (when embedded in the file).

## How categories are decided

1. A built-in list of well-known artists
2. Artist genre tags from [MusicBrainz](https://musicbrainz.org) (free; can be turned off in Settings)
3. Genre tags inside the audio files
4. Otherwise "Uncategorized". Pick one on the artist page.

## Releases

Every push to `main` runs `.github/workflows/release.yml`, which builds the Windows installer and publishes it
as a new GitHub Release (`v1.0.<build number>`). The in-app update button reads those releases.

## Development

```bash
npm install
npm start
```
