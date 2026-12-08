# Architecture

Strato is a static web app. There is no server: the rules engine is Rust compiled to WebAssembly and runs in the browser.

```
strato/        Rust rules engine (pure library, no I/O)
strato-wasm/   wasm-bindgen wrapper: JSON strings in, JSON strings out
web/           SvelteKit app (adapter-static), deployed to GitHub Pages
docs/          This file and the multiplayer/bots plan
```

## Engine (`strato/`)

- `Game` is the whole state, including the seeded RNG (`ChaCha8Rng`), so a seed plus a list of actions replays a game exactly. It serializes with serde; the web app saves it to `localStorage` after every move.
- `Game::apply(player, action) -> Result<Vec<Event>, RuleError>` works on a clone and only commits on success, so a rejected action never changes anything.
- `Game::view()` returns a `GameView`: everything players may see (grids as `CellView::{Empty, Hidden, Revealed}`, pile sizes, the discard top, totals, phase). It hides only the deck order.
- `Game::legal_actions()` lists every action that would succeed right now. Bots and tests drive games with it. It never offers `EndMatch`.
- Events (`card_flipped`, `swapped`, `column_cleared`, `round_ended`, …) describe what happened, in order, so the UI can animate and narrate without diffing state.
- `GameBuilder` (in the library, used by tests) builds games with stacked grids, draws and totals.

Module map: `game.rs` (state machine), `spread.rs` (a player's 3×4 grid), `rules.rs` (deck mix and house rules), `view.rs` (public view), `bot.rs` (computer players), `error.rs`, `builder.rs`, `card.rs`.

### Bots

`bot::decide(view, seat, difficulty, rng)` picks a move from the public `GameView` only, so bots can't see the deck. Seats are set up with `Game::with_seats` (`Seat::human` / `Seat::bot`). A seat's difficulty is part of the saved game and shows in `PlayerView::bot`, and `Game::bot_action(seat, seed)` is the one-call entry point the app uses.

- **Novice:** about 25% of its decisions are random legal moves, and otherwise it plays a simple greedy strategy.
- **Intermediate:** greedy, with column completion, valuing a hidden card at the deck average, half-heeding the risk of being doubled for going out, and about 7% random moves.
- **Master:** never blunders. It counts cards, weighs a sure discard against the expected value of a deck draw, values pairs that could become a column, and estimates the odds of being doubled before it goes out.

Bot strength is measured on a fixed scale in `strato/tests/strength.rs`: each level's points per round at a three-seat table against two frozen v1 Masters (`strato/tests/support/bot_v1.rs`, never tuned). Run `cargo test --release -p strato --test strength -- --ignored --nocapture` for the table.

`strato/tests/bots.rs` checks that every bot move is legal, that each level beats the one below over seeded tournaments, that blunder rates stay in band, and a set of hand-built situations.

## WebAssembly bridge (`strato-wasm/`)

`WasmGame` wraps `Game`: `new(setup_json)` (with an optional `bots` list matching `names`), `load(saved)`, `save()`, `apply(seat, action_json)`, `view()`, `legal_actions()`, `bot_action(seat, seed)`. Errors are thrown as `{ code, message }` JSON strings. Every value crosses the boundary as JSON, which keeps the TypeScript side a thin typed layer (`web/src/lib/engine/`).

Build it with `pnpm wasm` in `web/`. The output lands in `web/src/lib/engine/pkg/`, which is git-ignored.

## Web app (`web/`)

- `src/lib/engine/`: TypeScript types mirroring the engine's JSON, plus the `Engine` class around `WasmGame`.
- `src/lib/game/store.svelte.ts`: the single app store (Svelte 5 runes). It turns taps into engine actions, reacts to events (sounds, toasts, history lines, card flights, column-clear ghosts), persists the game, and holds a short hand-off pause so each player sees their move land before the next player's grid appears. When a bot is up, it waits a moment and plays the bot's move; taps on a bot's seat are ignored. Dealing the next round is always left to a human.
- `src/lib/game/logic.ts`: pure helpers (whose grid is shown, standings, colours).
- `src/lib/audio/sfx.ts`: Web Audio synthesized sounds. They are stand-ins for CC0 files (Kenney, uisfx) and can be swapped without touching callers.
- `src/lib/components/`: `Table` (the game screen, plus card-flight animations), `Card`, `Grid`, `Home`, `RoundOver`, `MatchOver`, `Scores`, `Sheet`, `RulesSheet`, `SeatRow` and `AddSeat` (the player list shared by Home and the lobby).

### Installable app

`static/manifest.webmanifest` plus the icons in `static/icons/` (made from `icons/icon.svg`) make the site installable. `src/service-worker.ts` precaches each release's app shell, scripts, the engine's WebAssembly and static files, and serves them offline. Google Fonts are cached as they're used. Paths are relative to wherever the worker is served, so the GitHub Pages sub-path works. On Chromium browsers the new-game screen shows an "Install app" button; on iOS it shows a one-line "Add to Home Screen" hint instead.

`src/lib/audio/haptics.ts` vibrates for your own flips and swaps, column clears, the last round, your turn coming round after bots, mistakes, and wins. It can be switched off in the menu. iOS Safari has no Vibration API, so there it does nothing.

### Online play

One device hosts and runs the engine. Everyone else is a guest: their device sends moves and shows the view the host sends back.

- **Connecting** (`src/lib/net/room.ts`, a thin wrapper over [Trystero](https://github.com/dmotz/trystero)): devices find each other through public Nostr relays, then talk directly over encrypted WebRTC. The room name and password come from a four-letter code with no look-alike characters, and invite links are `…/strato/?join=CODE`. Rooms are cached per code, because Trystero allows one join per room name per page. A guest still joining is told when Trystero reports that a peer answered but no direct connection opened (`peer-connect-failed`) or that no relay could be reached (`relay-failed`); the Joining screen says so and keeps trying. With no such report, it gives up after 30 seconds as "Couldn't find room".
- **Identity and joining** (`src/lib/net/identity.ts`, `src/lib/net/protocol.ts`):
  - Each device has its own ECDSA P-256 keypair in `localStorage`. The fingerprint of its public key is the seat `key`, and the private key never leaves the device.
  - The host announces itself to each new peer (`host`): its public key, its signature over the room code and `epoch`, and a one-time challenge sent only to that peer.
  - The guest checks the signature and, once it knows the seats, that the key owns the seat the announcer names. It then answers that peer only with `hello`: its public key and a signature over the room and challenge.
  - A captured signature is useless for any other challenge or room, so nobody can take someone else's seat or collect anything replayable.
  - Guests accept game messages (`lobby`, `sync`, `step`, `seats`, `nope`, `closed`) only from the peer they verified as host.
  - Every incoming message is shape-checked (`isMessage`) before it's used.
- **Moves:** guests send `act`. The host decides which seat a move is for from the key the sending peer proved, never from the message. It applies the move and sends everyone a `step` of about 100 bytes: a running number `seq`, the move (or a bot taking or handing back a seat), and `check`, a checksum of the host's save afterwards.
  - Each guest keeps its own copy of the engine, loaded from the whole game in `sync` when it joins or rejoins, and applies every step to it. The engine is deterministic (the shuffle's state is part of the game), so every copy stays identical. Guests run the same event handling as the host, so sounds, card flights, toasts and history all match.
  - A guest that sees a gap in `seq`, a step its copy refuses, or a checksum that doesn't match asks for `resync`, and the host sends `sync` again. Messages stay small however long the game runs, and every device always has the whole game.
  - Seat changes (someone connects, drops, or opens a replay) go out as `seats`, without the game.
- **Table talk** (`src/lib/game/talk.ts`): chat and quick reactions travel the same way as moves. Guests send `say` or `react`; the host takes the seat from the key the peer proved, drops it if the host has that switch off or the seat is over its rate limit, cleans the text (one line, no direction overrides or invisible characters, 140 characters), stamps it with the round, how far into that round's move log it came and how many moves the game has had (`frame`, for replays), and sends everyone `talk`. On a device with several people, whoever's turn it is speaks. The host's switches (`talk`) ride on every `sync` and `seats`, and `sync` carries recent lines so someone rejoining sees what they missed; a new host keeps the lines it already had. The feed slots talk between the moves it came after, reactions rise from the sender's avatar, and chat shows as a bubble pointing at them. A new game clears the talk. Each device keeps the whole game's talk (`sync` only sends the last 120 lines, so a device rejoining the same game merges them with what it had), and a finished game is kept with it: the replay shows the feed up to the frame being watched, docked or as a sheet exactly as in the game, and plays bubbles and reactions as it reaches them.
- **Rules of the table:** only the host can end the game; anyone can deal the next round; bots run on the host and flip their opening pair straight away.
- **Someone leaves:** after WebRTC notices (about 10 seconds), their seat shows *away*. If they're holding up the game, the host sees "Let a bot play for Jess". The bot (`Game::set_bot`) keeps their seat, cards and total, and gives the seat back the moment they rejoin from Home. "Play again" gives anyone still away a stand-in bot automatically.
- **The host leaves:** guests show "Waiting for … to reconnect" and wait 10 seconds in case it's just a reload. Then the first connected person in seat order (`successionRank`; never bots or stand-ins) takes over:
  - It promotes its own copy of the game to the real one (nothing is unwound) and bumps the `epoch`.
  - It announces itself, and everyone re-sends `hello`.
  - Each later person in line waits another 6 seconds, in case the one before them is gone too.
- **A host comes back:**
  - If its saved game is still the current one, Continue reopens the same room and guests reconnect on their own.
  - If someone else took over in the meantime, it hears the newer epoch and checks that the announcement is signed by another seat in this game. It then steps down to a guest and reclaims its seat. When two devices claim the same epoch, the lower seat wins.
- **On screen:** each device shows whoever's turn it is, and its own grid when it's that device's turn or when it still has to flip its opening pair. Stats record only the device's own seat.
- **Testing on one machine:** in development, `?profile=b` gives a tab its own device id, so two tabs can play each other.

**Trade-offs:**
- Because any device can take over, every device holds the full game, deck order included, so a determined player could read upcoming cards out of memory.
- A player in the game running a modified app could still take over as host (a newer epoch signed with their own seat key) and disrupt the game. Outsiders can't.
- Some strict networks (often mobile data) block direct WebRTC connections, and there's no relay server to fall back on.

### Stats and the daily deal

`src/lib/game/stats.ts` holds pure functions over a small `StatsData` record, saved in `localStorage` under `strato:stats:v1` on this device only. For each human player name it tracks games, wins, the current and best win streak, rounds, best round, columns cleared, and wins against each bot level. Bot seats aren't tracked. The store records a round when it ends, a column when it's cleared, and the match when it's over.

The daily deal seeds the engine with `dailySeed(date)` (FNV-1a of the local date), so every device deals the same cards that day. Seating is fixed: you, then a Master bot, then an Intermediate bot, with deterministic bot seeds. It's a single round: once the round ends the store quietly ends the match, so the recap leads straight to the results. Only the first finished attempt each day is recorded, which feeds the daily streak. The results screen offers Share (the share sheet, or the clipboard where sharing isn't available).

### Replays

The engine keeps a move log on every game: the table as first dealt (`record.start`) plus each accepted move, packed as short strings (`"2s13"`: seat, action, row, column). It travels inside the save, and every online guest builds the same log in its own copy. `strato::Replay` rebuilds any frame from it, with checkpoints every 32 moves so seeking stays quick; frame k is the table after k moves. Saves from before the log existed load fine and just can't be replayed.

When a match ends, the store files it in IndexedDB (`src/lib/game/archive.ts`, database `strato`, store `games`), keeping the newest 10, daily deals included. Its id hashes the first deal, so the same game saved twice is kept once. `ReplayPlayer` (`replay.svelte.ts`) implements the same `TableSource` the live store does, so `Table.svelte` draws a replay exactly as that device saw the game, with `ReplayBar` as the seek bar and controls. Online, watching a replay never leaves the room: the guest sends `{t:'watching'}`, seats show a "replay" tag, and if the host deals again the bar offers Join.

To test the service worker, run the production build with the `web-preview` launch config (`pnpm build && pnpm preview`). The dev server doesn't exercise it.

Layout is CSS-only and sized from the viewport (`--cw`, `--ow`, `--pw` card widths), so phones, foldables and desktops fit without scrolling. Below 700px wide, other players are avatars you can tap to see their grid; at 700px and wider, their grids are shown across the top.

## Testing

- `cargo test --workspace`: unit tests, scripted games (`strato/tests/scripted.rs`), and seeded bot simulations (`strato/tests/simulation.rs`) that check card conservation, scoring and termination across about 2,000 matches.
- `pnpm test` in `web/`: plays whole games through the real WebAssembly build.
- `pnpm check` in `web/`: svelte-check and TypeScript.

CI (`.github/workflows/deploy.yml`) runs all of these, then deploys `web/build` to GitHub Pages from `main`.
