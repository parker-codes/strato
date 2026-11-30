# Strato

A Skyjo-style card game for the browser. Players try to keep the lowest total in a 3×4 grid of cards over several rounds; the match ends when someone reaches 100.

## Layout

- `strato/`: the rules engine, a pure Rust library. A `Game` takes `Action`s through `Game::apply`, returns `Event`s, and exposes a public `GameView` that hides only the deck order. Games are seeded, so the same seed and actions always replay the same game, and the whole state serializes with serde.
- `strato-wasm/`: a JSON-in, JSON-out WebAssembly wrapper around the engine.
- `web/`: the SvelteKit app (static, no server). Pass-and-play on one device; the game saves to the browser after every move so it can be resumed. It's an installable PWA that plays offline once loaded, with vibration feedback on Android, per-player stats and streaks, and a daily deal (the same cards for everyone each day, one round against a Master and an Intermediate bot). Online play connects phones directly: one phone hosts, friends join with a four-letter code or an invite link.
- `docs/architecture.md`: how the engine, the WebAssembly bridge and the app fit together.
- `docs/multiplayer-v2.md`: the plan for remote play and bots.

## Rules the engine plays by

- 150 cards: 5× −2, 10× −1, 15× 0, and 10 each of 1–12 (a uniform deck is available).
- Everyone flips two cards; in round one the highest pair starts (ties go to the lower seat), after that whoever went out last round starts.
- On your turn draw from the deck or take the discard, then swap it into your grid. A card drawn from the deck may instead be discarded so you can flip one of your face-down cards.
- Three matching face-up cards in a column are removed to the discard pile, including after the final reveal.
- Once a player's grid is all face up, everyone else gets one more turn. If the player who went out doesn't have the strictly lowest round score and scored above zero, their score doubles.
- The empty deck is refilled by shuffling the discard pile under its top card.
- Seating can be shuffled at the start (`Game::new_shuffled`).
- Any player can end the match early (`Action::EndMatch`): a round in progress is revealed and scored without the finisher penalty, and the lowest total wins.
- Any seat can be a Novice, Intermediate or Master bot (`Game::with_seats`, `Game::bot_action`); at least one seat in the app stays human.

## Development

Engine:

```bash
cargo test --workspace
```

```bash
cargo clippy --workspace --all-targets
```

Web app (needs [wasm-pack](https://github.com/drager/wasm-pack) and pnpm):

```bash
cd web && pnpm install && pnpm wasm && pnpm dev
```

```bash
cd web && pnpm check && pnpm test
```

`pnpm wasm` rebuilds the engine into `web/src/lib/engine/pkg` (git-ignored); rerun it after changing Rust code.

## Deploying

`.github/workflows/deploy.yml` tests everything and publishes `web/build` to GitHub Pages on every push to `main`, served at https://strato.parker-codes.dev (a Cloudflare CNAME to `parker-codes.github.io`, DNS only). In the repository settings, Pages → Source is "GitHub Actions" and the custom domain is set there.

`strato/tests/scripted.rs` holds hand-written games built with `GameBuilder` (stacked grids, draws, and totals). `strato/tests/simulation.rs` has random and greedy bots play about 2,000 seeded matches for 2–8 players, checking card conservation, scoring, and that rejected moves never change the game.
