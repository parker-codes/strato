use serde::{Deserialize, Serialize};

use crate::bot::Difficulty;
use crate::game::{Game, Phase, PlayerId, RoundResult, Source, TurnStep};
use crate::rules::Rules;
use crate::spread::CellView;

/// Everything players are allowed to see. Safe to send to every device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameView {
    pub round: u32,
    pub phase: PhaseView,
    pub players: Vec<PlayerView>,
    pub deck_size: usize,
    pub discard_top: Option<i8>,
    pub discard_size: usize,
    /// Set once someone has turned up their whole grid and the last round is under way.
    pub finisher: Option<PlayerId>,
    pub last_round: Option<RoundResult>,
    pub winners: Vec<PlayerId>,
    /// The match was stopped early instead of reaching the target score.
    pub ended_early: bool,
    pub rules: Rules,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum PhaseView {
    FlipToStart,
    Turn {
        player: PlayerId,
        held: Option<Held>,
    },
    RoundOver,
    MatchOver,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Held {
    pub value: i8,
    pub from: Source,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerView {
    pub id: PlayerId,
    pub name: String,
    pub grid: Vec<Vec<CellView>>,
    pub visible_score: i32,
    pub total: i32,
    /// Set when a computer plays this seat.
    #[serde(default)]
    pub bot: Option<Difficulty>,
}

impl Game {
    pub fn view(&self) -> GameView {
        GameView {
            round: self.round,
            phase: match self.phase {
                Phase::FlipToStart => PhaseView::FlipToStart,
                Phase::Turn { player, step } => PhaseView::Turn {
                    player,
                    held: match step {
                        TurnStep::AwaitingDraw => None,
                        TurnStep::Holding { card, from } => Some(Held {
                            value: card.value(),
                            from,
                        }),
                    },
                },
                Phase::RoundOver => PhaseView::RoundOver,
                Phase::MatchOver => PhaseView::MatchOver,
            },
            players: self
                .players
                .iter()
                .enumerate()
                .map(|(idx, p)| PlayerView {
                    id: PlayerId(idx),
                    name: p.name.clone(),
                    grid: p.spread.view(),
                    visible_score: p.spread.visible_score(),
                    total: p.total,
                    bot: p.bot,
                })
                .collect(),
            deck_size: self.deck.len(),
            discard_top: self.discard.last().map(|c| c.value()),
            discard_size: self.discard.len(),
            finisher: self.finisher,
            last_round: self.last_round.clone(),
            winners: self.winners.clone(),
            ended_early: self.ended_early,
            rules: self.rules,
        }
    }
}
