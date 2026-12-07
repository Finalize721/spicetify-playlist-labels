# Playlist Painter (experimental personal branch)

This branch is based on personal/installable. Existing compatibility PRs remain separate.

## Install

Load dist/playlist-painter.js as a standalone Spicetify extension. To paint the miniature covers and individual hidden overflow entries, use the matching dist/spicetify-playlist-labels.js from this branch. Do not load multiple copies of Playlist Labels.

## Controls

- Left-click topbar brush: equip/unequip selected brush; opens palette if none exist.
- Right-click topbar brush: manage up to 10 named brushes (colors or PNG/JPEG/WebP). Images are center-cropped to 512px square and compressed as JPEG.
- In brush mode, click supported native playlist links, visible label covers or individual hidden playlist entries. Escape unequips. The +X button itself opens the original menu.
- Native playlist context menu: Playlist Painter > Apply brush or Manage brushes. This works independently of Playlist Labels.
- Only playlists verified as owned by the current user are eligible. Unknown/custom covers require confirmation unless their current URL matches a previous successful upload. No undo yet.

## Status / limitations

The script uses Spicetify CosmosAsync with Spotify's playlist image endpoint. Whether the desktop session has the required scope and transmits the raw base64 body correctly is unverified. Test first on an owned disposable playlist with no valuable artwork. No credentials are stored or transmitted outside Spotify. Brush images and verified cover URLs are stored locally. Cover refresh is best-effort for rendered label images; other Spotify surfaces may require reopening the playlist. Native link selectors depend on the client version. No bulk paint, undo, or full native UI runtime testing yet. The distribution label bundle was edited directly in parallel with its TSX source because the official npm build is unavailable. Syntax and utility tests are not a substitute for client testing.
