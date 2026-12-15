# سين جيم — Seen Jeem (Algerian edition)

An online, real-time, Jeopardy-style trivia game in Arabic (RTL), themed around Algeria.
Players open a link on their PCs or phones, pick a team, and play team vs. team. The answering
team types its answer and the server checks it automatically, forgiving small typos and spelling
variants. Nobody sees the right answer before it is revealed, so everyone can play.

- Node.js + Express + Socket.IO, plain HTML/CSS/JS (no build step)
- In-memory rooms (no database)
- Questions in an editable JSON file: [`data/questions.json`](data/questions.json)

## Run locally

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Open <http://localhost:3000>. The port comes from `PORT` (default `3000`).

### Try it with two tabs

1. Click **إنشاء غرفة**, enter a nickname. You are the host.
2. Click **📋 نسخ الرابط** and open the link in a second tab (or on your phone, using your
   computer's LAN IP instead of `localhost`). Enter another nickname.
3. Each tab taps a team. The host's **🚀 ابدأ اللعبة** button unlocks when both teams have a player.
4. Play: the team on turn picks a cell and types an answer; a wrong answer (or running out of
   time) passes the question to the other team, then the answer is revealed and the game moves on.

Two tabs of the same browser are handled: the second tab gets its own identity automatically.

### Automated test

```bash
npm test
```

Starts the server on a random port, simulates three players over Socket.IO, and checks the lobby
(join, teams, rename, kick, reconnect, host transfer) and a full game (turns, steals, lifelines,
timer, scoring, winner, play again). Takes about 30 seconds, because it waits out the 15-second
host grace period once.

## Game rules (as implemented)

- **Board:** 6 random categories × 3 values (200 / 400 / 600). Each cell holds up to 2 random
  questions from the JSON; the second one is used by the "swap question" lifeline.
- **Turns:** a random team starts; turns alternate after every question. Only the team on turn can
  pick (the room's host can pick for them only if nobody from that team is connected).
- **Answering:** any member of the answering team types the answer; the first submission counts.
  30-second countdown (set `QUESTION_SECONDS` to change).
  - Correct or close enough → the answering team gets the points.
  - Wrong, or time runs out → the other team gets one try for the same points (new countdown).
  - Wrong again → the answer is revealed and nobody scores.
- **Answer screen:** shows the right answer and every guess; anyone can tap **متابعة**, and it
  continues by itself after 8 seconds (`REVEAL_SECONDS`).
- **Room host:** the player who created the room. They start the game, rename teams, kick players
  and press "play again", and they play in a team like everyone else.
- **Lifelines** (once per team per game, only for the team currently answering):
  - 📞 **اتصال بصديق**: adds 30 seconds.
  - 🔄 **تغيير السؤال**: replaces the question with the cell's other question (first attempt only).
  - ⚡ **نقاط مضاعفة**: doubles the points if this team answers correctly.
- **End:** when every cell is used, a winner screen with confetti shows; the host's
  **العب مرة أخرى** button returns everyone to the lobby (teams kept, scores reset).

## Rooms and connections

- Room codes are 4 letters; the shareable link is `/room/ABCD`.
- A secret player token is kept in `localStorage`, so a refresh or dropped connection returns the
  player to the same room and team. Other players see them as "غير متصل" meanwhile.
- If the room host leaves (button) the host role moves immediately to the longest-present player; if
  the host just drops, they get 15 seconds to come back first.
- In the lobby, players disconnected for more than 2 minutes are removed. During a game they keep
  their seat.
- A room with nobody connected is deleted after 10 minutes.
- Kicked players cannot rejoin the room with the same identity.

## Editing the questions

`data/questions.json` is an array of:

```json
{ "category": "كرة القدم", "points": 400, "question": "…", "answer": "جمال بلماضي", "accept": ["بلماضي", "Belmadi"], "image": "https://… (optional)" }
```

- `points` must be `200`, `400` or `600`.
- `answer` is what's displayed on the answer screen. Text in `(…)` is shown but not required, and
  `/` separates equally valid answers (`"الخضر / محاربو الصحراء"`).
- `accept` (optional) lists other answers to count as correct: short forms, other spellings,
  French/English or Latin-script names. You don't need to list typos, hamza/alef variants, ة/ه,
  ى/ي, tashkeel, "ال" or Arabic-Indic digits: those are handled automatically.
- A category is used only if it has at least one question at each of the three values; give each
  value 2 or more questions so the swap lifeline is available.
- `image` is optional: a full URL, or a path such as `/img/photo.jpg` for a file you put in
  `public/img/`.
- The file is re-read every time a game starts, so edits apply without a restart. If the file is
  broken, the last valid version is used and the error is logged.

## Deploy to Render

1. Push this folder to a GitHub (or GitLab) repository.
2. In the [Render dashboard](https://dashboard.render.com), choose **New → Web Service** and
   connect the repository.
3. Settings:
   - **Runtime:** Node
   - **Build command:** `npm install`
   - **Start command:** `npm start`
   - **Instance type:** Free works for casual games.
4. Click **Create Web Service**. Render sets `PORT` automatically; the app reads it.
5. Open the `https://<your-service>.onrender.com` URL and share room links from there.

The repository also contains a [`render.yaml`](render.yaml) blueprint, so you can instead use
**New → Blueprint** and select the repository.

Notes:

- State is in memory: a redeploy or restart ends all running games. Run a **single instance**
  (don't scale horizontally); multiple instances would each have their own rooms.
- Render's free tier sleeps after ~15 minutes without traffic; the first visit after that takes
  a few seconds to wake up.
- WebSockets work on Render out of the box.

### Railway

New Project → Deploy from GitHub repo. Railway detects Node, runs `npm install` and `npm start`,
and provides `PORT`. Under **Settings → Networking**, click **Generate Domain** to get a public URL.

## Project structure

```
server/
  index.js      Express app, HTTP routes, Socket.IO event wiring
  rooms.js      Rooms, players, teams, host transfer, reconnection, cleanup
  game.js       Game rules: board, turns, timer, answers, lifelines, winner
  answers.js    Automatic answer checking (normalisation + typo tolerance)
  questions.js  Loads and validates data/questions.json, builds random boards
  errors.js     User-facing error type
public/
  index.html    Home page (create / join)
  room.html     Room page (lobby, game, winner)
  css/style.css
  js/common.js  Identity (localStorage), DOM helper, toasts, clipboard
  js/home.js
  js/room.js    Renders server state; sends player actions
  js/confetti.js
data/
  questions.json
test/
  answers.js    Answer checker cases
  smoke.js      End-to-end test over Socket.IO
```

The server is the single source of truth. Clients only send intents (`game:pick`,
`game:answer`, …); the server checks who is allowed to do what (host only, team on turn only,
lifeline not used yet, cell not used yet, …) and sends each player their own view. The right
answer is never sent to any client before the reveal.
