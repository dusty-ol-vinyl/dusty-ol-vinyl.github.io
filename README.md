# J's Dusty Ol' Vinyl

A small personal music player: a static web app that streams your own files from a Dropbox app folder.
Plain HTML, CSS and JavaScript, with no server, build step, third-party scripts or tracking.

Version 0.2: browse by album, artist or song, search, shuffle, a queue, covers from folders or from inside the songs,
favorites, playlists, mixes, picking up where the music stopped, and playback on a locked iPhone.
It follows the device's light or dark setting. The music list and small covers are kept on the device and cleared on sign-out.
Favorites and playlists are kept on the device too, are not cleared on sign-out, and can be saved to a file and brought back.

Playlist files (M3U, CSV, plain text or the app's own JSON) can be opened from the device, or put in a `Playlists` folder in the app's Dropbox folder.
An optional `Playlists/genres.json` there, `{"genres": {"artist name": ["Jazz"]}}`, lets the app make mixes by genre.

Press and hold a page heading to open the diagnostics page, which holds the playback log and test controls.

- `docs/` is the whole app, as served by GitHub Pages.
- `tests/` drives it in real browsers against a fake Dropbox with made-up music.

Sign-in uses OAuth with PKCE. The app key in `docs/js/config.js` is public by design and there is no app secret.
Dropbox access is read-only and limited to the app's own folder. Tokens stay in the browser on your device.

## Tests

Needs Python 3, ffmpeg and openssl.

    python3 -m venv .venv && .venv/bin/pip install playwright
    PLAYWRIGHT_BROWSERS_PATH=.browsers .venv/bin/playwright install webkit chromium
    tests/all.sh                      # everything, both browsers
    ONLY=controls tests/all.sh webkit # one scenario
