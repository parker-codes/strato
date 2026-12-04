//! A game's move log, and replaying it step by step after the match.

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::error::SetupError;
use crate::game::{Action, Event, Game, PlayerId};
use crate::rules::MAX_PLAYERS;
use crate::spread::{COLS, ROWS};
use crate::view::GameView;

/// Longer than any real match; refuses a damaged save rather than replaying it for ever.
const MAX_MOVES: usize = 100_000;
/// A snapshot every this many moves keeps any seek to at most this many re-applied moves.
const CHECKPOINT_EVERY: usize = 32;

/// One accepted action and who took it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Move {
    pub player: PlayerId,
    pub action: Action,
}

impl Move {
    /// Seat digit, a letter for the action, then row and column digits: `2s13`. Keeps saves small,
    /// since every online update carries the whole log.
    fn encode(&self) -> String {
        let p = self.player.0;
        match self.action {
            Action::FlipToStart { row, col } => format!("{p}f{row}{col}"),
            Action::DrawFromDeck => format!("{p}d"),
            Action::TakeDiscard => format!("{p}t"),
            Action::Swap { row, col } => format!("{p}s{row}{col}"),
            Action::DiscardAndFlip { row, col } => format!("{p}x{row}{col}"),
            Action::StartNextRound => format!("{p}n"),
            Action::EndMatch => format!("{p}e"),
        }
    }

    fn decode(text: &str) -> Option<Move> {
        let b = text.as_bytes();
        let digit = |i: usize, max: usize| {
            b.get(i)
                .filter(|c| c.is_ascii_digit())
                .map(|c| (c - b'0') as usize)
                .filter(|&d| d < max)
        };
        let player = PlayerId(digit(0, MAX_PLAYERS)?);
        let cell = || Some((digit(2, ROWS)?, digit(3, COLS)?));
        let (action, len) = match *b.get(1)? {
            b'f' => cell().map(|(row, col)| (Action::FlipToStart { row, col }, 4))?,
            b'd' => (Action::DrawFromDeck, 2),
            b't' => (Action::TakeDiscard, 2),
            b's' => cell().map(|(row, col)| (Action::Swap { row, col }, 4))?,
            b'x' => cell().map(|(row, col)| (Action::DiscardAndFlip { row, col }, 4))?,
            b'n' => (Action::StartNextRound, 2),
            b'e' => (Action::EndMatch, 2),
            _ => return None,
        };
        (b.len() == len).then_some(Move { player, action })
    }
}

impl Serialize for Move {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.encode())
    }
}

impl<'de> Deserialize<'de> for Move {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = String::deserialize(d)?;
        Move::decode(&text).ok_or_else(|| serde::de::Error::custom(format!("bad move {text:?}")))
    }
}

/// The game as first dealt, plus every accepted move since, in order.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Record {
    pub(crate) start: Game,
    pub(crate) moves: Vec<Move>,
}

impl Record {
    pub(crate) fn validate(&self) -> Result<(), SetupError> {
        if self.start.record.is_some() || self.moves.len() > MAX_MOVES {
            return Err(SetupError::CorruptSave {
                detail: "the move log is malformed".into(),
            });
        }
        self.start.validate()
    }
}

/// What one step of a replay did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Step {
    pub player: PlayerId,
    pub action: Action,
    pub events: Vec<Event>,
}

/// A finished (or unfinished) game, ready to be shown at any point from the deal onwards.
/// Frame `k` is the table after `k` moves: frame 0 is the first deal, frame [`Replay::len`] the end.
#[derive(Debug, Clone)]
pub struct Replay {
    steps: Vec<Step>,
    /// Frame `i * CHECKPOINT_EVERY`, without its own record.
    checkpoints: Vec<Game>,
    /// The frames where each round's deal is on the table, first round first.
    rounds: Vec<usize>,
}

impl Replay {
    /// `None` when the game kept no log, such as one saved before logs existed.
    /// Fails when a logged move no longer applies, which only a damaged save can cause.
    pub fn new(game: &Game) -> Option<Result<Replay, SetupError>> {
        let record = game.record.as_ref()?;
        Some(Self::from_record(record))
    }

    fn from_record(record: &Record) -> Result<Replay, SetupError> {
        record.validate()?;
        let mut game = record.start.clone();
        let mut steps = Vec::with_capacity(record.moves.len());
        let mut checkpoints = vec![game.clone()];
        let mut rounds = vec![0];
        for (i, m) in record.moves.iter().enumerate() {
            let events = game
                .apply(m.player, m.action)
                .map_err(|e| SetupError::CorruptSave {
                    detail: format!("move {} no longer applies ({e})", i + 1),
                })?;
            if events
                .iter()
                .any(|e| matches!(e, Event::RoundStarted { .. }))
            {
                rounds.push(i + 1);
            }
            steps.push(Step {
                player: m.player,
                action: m.action,
                events,
            });
            if (i + 1) % CHECKPOINT_EVERY == 0 {
                checkpoints.push(game.clone());
            }
        }
        Ok(Replay {
            steps,
            checkpoints,
            rounds,
        })
    }

    /// How many moves were made; also the last frame.
    pub fn len(&self) -> usize {
        self.steps.len()
    }

    pub fn is_empty(&self) -> bool {
        self.steps.is_empty()
    }

    /// The table at `frame`, clamped to the last frame.
    pub fn game_at(&self, frame: usize) -> Game {
        let frame = frame.min(self.len());
        let base = frame / CHECKPOINT_EVERY;
        let mut game = self.checkpoints[base].clone();
        for step in &self.steps[base * CHECKPOINT_EVERY..frame] {
            game.apply(step.player, step.action)
                .expect("moves replayed once already in Replay::new");
        }
        game.record = None;
        game
    }

    pub fn view_at(&self, frame: usize) -> GameView {
        self.game_at(frame).view()
    }

    /// The move that leads from frame `index` to frame `index + 1`.
    pub fn step(&self, index: usize) -> Option<&Step> {
        self.steps.get(index)
    }

    pub fn rounds(&self) -> &[usize] {
        &self.rounds
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_round_trip_through_their_short_form() {
        let all = [
            Action::FlipToStart { row: 2, col: 3 },
            Action::DrawFromDeck,
            Action::TakeDiscard,
            Action::Swap { row: 0, col: 1 },
            Action::DiscardAndFlip { row: 1, col: 0 },
            Action::StartNextRound,
            Action::EndMatch,
        ];
        for action in all {
            let m = Move {
                player: PlayerId(7),
                action,
            };
            let json = serde_json::to_string(&m).unwrap();
            assert_eq!(serde_json::from_str::<Move>(&json).unwrap(), m, "{json}");
        }
    }

    #[test]
    fn malformed_moves_are_refused() {
        for bad in [
            "", "0", "8d", "0s3", "0s04", "0s39", "0z", "0dd", "xs12", "0f1",
        ] {
            assert!(Move::decode(bad).is_none(), "{bad:?} decoded");
        }
    }
}
