# Strato v2: remote play and bots

Status: bots and live online play are built. Online play is option B below (Trystero, with one phone hosting); see the Online play section of `docs/architecture.md`. Play by link (option A), for turns spread across a day, is not built yet.

## What v2 needs to do

1. **Play remotely without anyone hosting a server.** The static site stays on GitHub Pages.
2. **Turns can be spread across a day.** The usual case is one sitting, but someone should be able to take their turn hours later.
3. **Bots fill seats.** Novice, Intermediate and Master bots can sit alongside one or more humans and play their own turns. Their play, including their mistakes, is tested.

## The building block we already have

The engine is deterministic: a seed plus the list of actions replays the whole game exactly. Remote play doesn't need to send game state at all, only **actions**:

```
{ v: 1, setup: { names, rules, seed, shuffle_seats }, actions: [[seat, action], ...] }
```

Every device replays that log through the same WebAssembly engine and gets the same game. An action is a few bytes, so a whole match fits in a few kilobytes even before compression.

## Transport options

| Option | Async across a day? | Infrastructure | Notes |
| --- | --- | --- | --- |
| **A. Play by link** | Yes | None | After your turn, the app makes a link holding the compressed action log and opens the share sheet. The next player taps it in their messaging app, plays, and passes it on. The messaging app does the "your turn" notification. |
| **B. Live WebRTC (Trystero)** | Only while the host's tab is open | None we run (public relays help peers find each other) | Best for one sitting: instant moves and animations for everyone. The host's browser validates and re-broadcasts actions. About 10–15% of networks can't connect directly, and there's no reliable free relay for them. |
| **C. Tiny hosted store** | Yes, with push notifications | A free-tier database or Cloudflare Worker | The most polished experience, but it's "hosting something", with accounts, quotas and abuse to think about. |

**Recommendation: A first, then B, both speaking the same action-log format.**

- Play by link fits "a turn whenever you get to it" with zero infrastructure, and it degrades gracefully: if a live connection drops, the log can still be passed as a link.
- Live play (B) is an upgrade for when everyone is at the table at once. Peers exchange the same `[seat, action]` entries; whoever has the longest valid log wins a conflict.
- Keep C in reserve if push notifications become important.

**Trust.** Everyone who replays the log can, in principle, work out the deck order from the seed. That's fine among friends. If it ever matters, each player can commit a secret seed share up front and reveal it only as cards are drawn (commit-reveal). That's a real chunk of work, so it's deferred.

**Seat claiming.** Each link carries the seats' names. When opening a link, a device picks "I'm Mira" once and remembers it per game id, so it only acts for its own seat(s). Several humans can still share one device by claiming several seats.

## Bots

Bots live in the engine (`strato::bot`) so they're testable in Rust and run identically in the browser and on any host.

- **Input:** only the public `GameView` and their own seat. They never see the deck order, so they can't cheat.
- **Output:** one `Action`, chosen with a seeded random generator so games replay.
- **Seats:** setup gains a seat kind: `Human` or `Bot(Difficulty)`. In pass-and-play the app plays bot turns itself with a short delay so the animations read naturally. In remote play, the device that created the game runs the bots.

| Level | Strategy | Mistakes |
| --- | --- | --- |
| Novice | Mostly takes cards that look low, flips at random, doesn't plan columns | About 35% of decisions are a random legal move; sometimes takes a high discard |
| Intermediate | Greedy: counts a hidden card as the deck's average, swaps out the highest known card, takes discards that lower its total, finishes columns it sees | About 10% random moves |
| Master | Counts cards (the remaining distribution comes from everything face up), plans column clears, won't go out when it would be doubled, avoids discarding what the next player needs | None; it simply plays the expected-value best move |

**Tests:**

- **Tournaments in `strato/tests/bots.rs`** (seeded, a few thousand matches): Master beats Intermediate beats Novice beats random, each above a set win rate. The suite fails if a change makes a level weaker.
- **Mistake-rate bands:** Novice's random-move share stays in a set range, so it keeps feeling like a beginner.
- **Scenarios with `GameBuilder`:** Master doesn't go out into a doubling, Intermediate completes a column of 7s when the discard is a 7, nobody takes a 12 from the discard when they can draw.
- **Fair play:** bots only receive `GameView`, which the type system enforces, and every bot move must be in `legal_actions()`.

## Suggested order

1. ~~**Bots, locally** (v1.1)~~: done. Measured head-to-head over 1,000 matches: Novice beats random play 99.5%, Intermediate beats Novice 87%, Master beats Intermediate 84%.
2. **Play by link** (v2): action-log format, seat claiming, share sheet, opening and replaying a link, "waiting for Kai" state.
3. **Live play with Trystero** (v2.1): same log, password-protected rooms, play-by-link as the fallback.
