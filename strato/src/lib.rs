//! Rules engine for Strato, a Golf-style card game.
//!
//! [`Game`] is a pure state machine: feed it [`Action`]s with [`Game::apply`], get back [`Event`]s,
//! and show players [`Game::view`]. All randomness comes from the seed, so games replay exactly.

mod bot;
mod builder;
mod card;
mod error;
mod game;
mod replay;
mod rules;
mod spread;
mod view;

pub use bot::{best_move, decide, Decision, Difficulty};
pub use builder::{GameBuilder, Grid};
pub use card::Card;
pub use error::{RuleError, SetupError};
pub use game::{Action, Event, Game, PlayerId, RoundResult, Seat, Source};
pub use replay::{Move, Replay, Step};
pub use rules::{DeckKind, Rules, DECK_SIZE, MAX_PLAYERS, MIN_PLAYERS};
pub use spread::{CellView, COLS, ROWS};
pub use view::{GameView, Held, PhaseView, PlayerView};
