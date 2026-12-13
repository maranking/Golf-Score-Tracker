# Golf Score Tracker

A simple, installable app to track how many shots you take on each hole during a round of golf. Optimized for use on your Android phone (add to home screen and use offline on the course).

## Features

- **Hole-by-hole scoring** — One hole at a time with big **+** / **−** buttons for every player. Each hole starts with every player's net par (par + shots received) shown in grey; tap it to accept, or use − / + to enter a different score. Only entered scores count towards the totals. Long-press an entered score to clear it. Swipe along the hole strip to jump to any hole.
- **Stableford scoring** — Points per hole and running totals, using each player's playing handicap and the hole's Stroke Index (SI). Shots received are shown as dots next to the player's name.
- **Handicaps** — Playing handicap worked out with the World Handicap System (WHS): Handicap Index (HI) × Slope ÷ 113 + (Course Rating − Par), times the handicap allowance (95% by default). Can be changed per round.
- **Saved courses** — Comes with South Cerney (White and Yellow tees) built in. Enter a course once (par and SI for each hole, plus optional tees, rating and slope). play all 18 (starting on the 1st or 10th tee), the front 9 or the back 9. A round can be finished after any number of holes.
- **Preset players** — Starts with Guy, Dylan and Alex (Handicap Index 28 until changed; new players also default to 28). Keep a list of the people you play with and their HI, and tick them when starting a round. Guests can be added for a single round.
- **Running leaderboard** — Shots (and to par), Stableford points and holes won for every player, updated as you score. Holes are won on net strokes (strokes minus shots received), as in match play; ties are halved.
- **Scorecard** — Full card view with Out / In / Total, birdies and bogeys coloured.
- **History and stats** — Finished rounds are saved. Compare players (average and best points and gross), see each player's trend over time, average score on par 3s, 4s and 5s, and scoring spread. Filter by course and by 9 or 18 holes.
- **Share rounds** — Whoever scored taps “Share round with the group” on a finished round and sends the link (WhatsApp, text, etc.). Tapping the link adds the round to that person's history, so everyone keeps the same record whoever scores. No accounts or server needed.
- **Export and backup** — Email or download a round as CSV, export every round as one CSV, and back up / restore all data as a file (handy when changing phone).
- **Works offline** — Install it once; it works without internet on the course. Everything is stored on the phone.
- **Installable** — Use “Add to Home screen” on Android to open it like an app from your launcher.

## Install on your Android phone

1. **Host the app** (you need HTTPS for “Add to Home screen”):
   - **Option A:** Push this repo to GitHub, then enable **GitHub Pages** (Settings → Pages → source: main branch). Your app will be at `https://<your-username>.github.io/Golf-Score-Tracker/`.
   - **Option B:** Deploy the folder to any static host (Netlify, Vercel, etc.) and note the URL.

2. **Open the app** on your Android phone in **Chrome** (same URL as above).

3. **Install the app:**
   - Tap the **⋮** menu → **“Add to Home screen”** (or **“Install app”**).
   - Confirm. An icon will appear on your home screen.

4. Open the app from the icon. Use it like any app; scores are saved on the device and it works offline.

## Run locally (for testing)

Serve the folder over HTTP (required for the service worker):

```bash
# Python
python -m http.server 8080

# Node (npx)
npx serve .
```

Then open `http://localhost:8080` in your browser. To test “Add to Home screen” on your phone, use a tunnel (e.g. ngrok) or deploy to GitHub Pages.

## Files

- `index.html` — Main page.
- `styles.css` — Layout and styling (large touch targets, readable in sunlight).
- `app.js` — Score state, localStorage, and UI updates.
- `manifest.json` — PWA manifest for install and theme.
- `sw.js` — Service worker for offline and caching.

No build step or account required; just host the files and open the URL on your phone.
