# Strato

A Skyjo-style card game: a Rust rules engine compiled to WebAssembly, played in a static SvelteKit app. See `docs/architecture.md` for how the pieces fit, and `docs/multiplayer-v2.md` for the bots and remote-play plan.

## Commands

- Engine tests: `cargo test --workspace`
- Lint: `cargo clippy --workspace --all-targets -- -D warnings` (CI fails on warnings)
- Rebuild the engine for the web after any Rust change: `cd web && pnpm wasm`
- Web dev server: `cd web && pnpm dev` (port 5173; `.claude/launch.json` has it as `web`)
- Web checks: `cd web && pnpm check && pnpm test`

## Conventions

- Game rules live only in `strato/`. The web app never re-implements a rule; it asks the engine (`legal_actions`, `apply`, `view`).
- New engine behaviour gets a scripted test in `strato/tests/scripted.rs` using `GameBuilder`. Rejected actions must leave the game unchanged; the `reject` helper checks this.
- Engine JSON shapes are mirrored by hand in `web/src/lib/engine/types.ts`; update both together.
- Layouts must fit the viewport with no scrolling on phones (360×640 and up), foldables and desktop.
- SvelteKit 3: config lives in `web/vite.config.ts` (there is no `svelte.config.js`). Imports are relative, not `$lib`.
