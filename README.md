# League Splash Cover

```
git clone https://github.com/muaadhali/league-splash-cover.git
```

(or use **Code → Download ZIP** on GitHub)

Two parts:

| Part | Covers | How |
|---|---|---|
| `splash-cover\` | Splash art in the client: champ select, collection, profile, store, home page | Pengu Loader plugin |
| `LoadingScreenCover.ps1` | The loading screen | Separate always-on-top window; Pengu can't reach the game |

Covered art becomes a black box with the champion's name. Champion icons, chromas and
small skin-picker boxes stay visible. Clicking works everywhere as normal.

## 1. Client plugin

1. Download Pengu Loader from https://github.com/PenguLoader/PenguLoader/releases
   (the setup EXE, or the ZIP extracted to a permanent folder; not inside `C:\Riot Games`).
2. Open Pengu Loader and turn it on with its switch.
3. Copy the whole `splash-cover` folder into Pengu's `plugins` folder
   (so you have `...\Pengu Loader\plugins\splash-cover\index.js`).
4. Start (or restart) the League client.

### Settings (top of `splash-cover\index.js`)

- `mode`: `'list'` covers only champions in `COVER_LIST`; `'all'` covers every champion.
- `COVER_LIST`: add or remove names freely (case and punctuation don't matter).
- `champSelectMinSize`: in champ select only, art smaller than this (longest side, pixels)
  is left visible, so the skin-picker boxes stay uncovered. Everywhere else skin art is
  covered at any size.
- `coverPromoImages`: web images (home page, events, store banners and bundles). Ones whose
  card text names a champion on your list are covered; ones naming no champion are covered
  only when banner-sized (`promoBannerSize`), so chests, keys and small logos stay visible.
- `showSkinNames`: label covered art with the skin's name ("Arcade Ahri") instead of only
  the champion's.

Restart the client after editing.

### If something is missed

Press `Ctrl+Shift+I` in the client to open DevTools, go to the Console tab and run:

```js
splashCover.report()
```

It lists every piece of skin art the plugin found, its size and whether it is covered.
Art that is not in the list at all is being drawn in a way the plugin doesn't recognise yet.

## 2. Loading screen cover

1. In League's settings, set **Window Mode** to **Borderless** (Full Screen hides overlays).
2. Start League with the **League of Legends (covered)** shortcut on the desktop (or
   `Play League.cmd`). It launches League and the cover together; the cover closes
   itself about a minute after you close League.
   To run only the cover, use `Start Loading Screen Cover.cmd`. An icon appears in the system tray.
3. That's it: when a game starts, the loading screen is covered by a black screen listing
   each player's champion, and the cover disappears when the match begins.

- To stop it: right-click the tray icon, choose Exit.
- To test it: run `powershell -ExecutionPolicy Bypass -File LoadingScreenCover.ps1 -Preview`
  (shows the cover on your main screen for 8 seconds).
- To start it with Windows: press `Win+R`, type `shell:startup`, and put a shortcut to
  `Start Loading Screen Cover.cmd` in the folder that opens.
- Problems are written to `LoadingScreenCover.log` next to the script.

The loading screen cover hides the whole loading screen (all 10 cards), not only the
champions in the list, because the card positions there can't be targeted reliably.
