use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::game::PlayerId;
use crate::rules::{MAX_PLAYERS, MIN_PLAYERS};

/// Why an action was rejected. A rejected action never changes the game.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error, Serialize, Deserialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum RuleError {
    #[error("There is no player {player}.")]
    UnknownPlayer { player: PlayerId },
    #[error("That action isn't possible right now.")]
    WrongPhase,
    #[error("It is not your turn.")]
    NotYourTurn,
    #[error("You have already flipped two cards.")]
    AlreadyFlippedTwo,
    #[error("There is no spot at row {row}, column {col}.")]
    OutOfBounds { row: usize, col: usize },
    #[error("That spot is empty.")]
    EmptySlot,
    #[error("That card is already face up.")]
    AlreadyFaceUp,
    #[error("Draw a card or take the discard first.")]
    MustDrawFirst,
    #[error("You are already holding a card.")]
    AlreadyHolding,
    #[error("A card taken from the discard pile must be swapped into your grid.")]
    MustSwapDiscardTake,
    #[error("The discard pile is empty.")]
    DiscardEmpty,
    #[error("There are no cards left to draw.")]
    NoCardsLeft,
}

#[derive(Debug, Clone, PartialEq, Eq, Error, Serialize, Deserialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum SetupError {
    #[error("Strato needs {MIN_PLAYERS} to {MAX_PLAYERS} players, not {count}.")]
    PlayerCount { count: usize },
    #[error("The target score must be positive.")]
    TargetScore,
    #[error("{value} is not a card value.")]
    InvalidCardValue { value: i8 },
    #[error("The deck has no more {value}s to place.")]
    CardUnavailable { value: i8 },
    #[error("There is no player {player}.")]
    UnknownPlayer { player: PlayerId },
    #[error("Expected {expected} totals, got {got}.")]
    TotalsLength { expected: usize, got: usize },
    #[error("There is no spot at row {row}, column {col}.")]
    OutOfBounds { row: usize, col: usize },
    #[error("The stacked cards leave too few to deal everyone a grid.")]
    NotEnoughCards,
    #[error("This saved game is damaged: {detail}.")]
    CorruptSave { detail: String },
}
