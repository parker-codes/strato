//! Computer players. Bots see only the public [`GameView`], so they can't peek at the deck.

use rand::seq::SliceRandom;
use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::card::Card;
use crate::game::{Action, PlayerId, Source};
use crate::spread::{CellView, COLS, ROWS};
use crate::view::{GameView, PhaseView};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Difficulty {
    Novice,
    Intermediate,
    Master,
}

impl Difficulty {
    /// Share of decisions made at random instead of by the strategy.
    pub fn blunder_rate(self) -> f64 {
        match self {
            Difficulty::Novice => 0.25,
            Difficulty::Intermediate => 0.07,
            Difficulty::Master => 0.0,
        }
    }
}

/// A bot's chosen action, and whether it was a deliberate mistake.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Decision {
    pub action: Action,
    pub blunder: bool,
}

/// What `me` should do now, or `None` when it isn't their move.
pub fn decide(
    view: &GameView,
    me: PlayerId,
    difficulty: Difficulty,
    rng: &mut impl Rng,
) -> Option<Decision> {
    let options = options(view, me);
    if options.is_empty() {
        return None;
    }
    if rng.gen_bool(difficulty.blunder_rate()) {
        let action = *options.choose(rng).expect("not empty");
        return Some(Decision {
            action,
            blunder: true,
        });
    }
    let action = Brain::new(view, me, difficulty).choose(&options, rng);
    Some(Decision {
        action,
        blunder: false,
    })
}

/// The move `difficulty`'s strategy picks, with no deliberate mistakes. Flips to start are still random.
pub fn best_move(
    view: &GameView,
    me: PlayerId,
    difficulty: Difficulty,
    rng: &mut impl Rng,
) -> Option<Action> {
    let options = options(view, me);
    if options.is_empty() {
        return None;
    }
    Some(Brain::new(view, me, difficulty).choose(&options, rng))
}

/// Every move `me` may make, worked out from the public view alone.
fn options(view: &GameView, me: PlayerId) -> Vec<Action> {
    let Some(player) = view.players.get(me.0) else {
        return Vec::new();
    };
    let cells = || (0..ROWS).flat_map(move |r| (0..COLS).map(move |c| (r, c, player.grid[r][c])));
    match view.phase {
        PhaseView::FlipToStart => {
            let up = cells()
                .filter(|(_, _, c)| matches!(c, CellView::Revealed { .. }))
                .count();
            if up >= 2 {
                return Vec::new();
            }
            cells()
                .filter(|(_, _, c)| *c == CellView::Hidden)
                .map(|(row, col, _)| Action::FlipToStart { row, col })
                .collect()
        }
        PhaseView::Turn { player: turn, held } if turn == me => match held {
            None => {
                let mut v = Vec::new();
                if view.deck_size > 0 || view.discard_size >= 2 {
                    v.push(Action::DrawFromDeck);
                }
                if view.discard_top.is_some() {
                    v.push(Action::TakeDiscard);
                }
                v
            }
            Some(h) => {
                let mut v: Vec<Action> = cells()
                    .filter(|(_, _, c)| *c != CellView::Empty)
                    .map(|(row, col, _)| Action::Swap { row, col })
                    .collect();
                if h.from == Source::Deck {
                    v.extend(
                        cells()
                            .filter(|(_, _, c)| *c == CellView::Hidden)
                            .map(|(row, col, _)| Action::DiscardAndFlip { row, col }),
                    );
                }
                v
            }
        },
        _ => Vec::new(),
    }
}

struct Brain<'a> {
    view: &'a GameView,
    me: PlayerId,
    difficulty: Difficulty,
    /// What a face-down card is worth on average, and how much that varies.
    unknown: f64,
    spread: f64,
    /// Values a deck draw might turn up, with their counts.
    draws: Vec<(i8, i64)>,
}

impl<'a> Brain<'a> {
    fn new(view: &'a GameView, me: PlayerId, difficulty: Difficulty) -> Self {
        let draws = match difficulty {
            Difficulty::Master => unseen(view),
            _ => (Card::MIN_VALUE..=Card::MAX_VALUE)
                .map(|v| (v, view.rules.deck.count_of(v) as i64))
                .collect(),
        };
        let (unknown, spread) = moments(&draws);
        Self {
            view,
            me,
            difficulty,
            unknown,
            spread,
            draws,
        }
    }

    fn grid(&self) -> &Vec<Vec<CellView>> {
        &self.view.players[self.me.0].grid
    }

    fn choose(&self, options: &[Action], rng: &mut impl Rng) -> Action {
        match self.view.phase {
            PhaseView::FlipToStart => *options.choose(rng).expect("not empty"),
            PhaseView::Turn { held: None, .. } => self.draw_or_take(options),
            PhaseView::Turn { held: Some(h), .. } => self.place(h.value, h.from, options),
            _ => options[0],
        }
    }

    fn draw_or_take(&self, options: &[Action]) -> Action {
        let can_draw = options.contains(&Action::DrawFromDeck);
        let Some(top) = self
            .view
            .discard_top
            .filter(|_| options.contains(&Action::TakeDiscard))
        else {
            return Action::DrawFromDeck;
        };
        if !can_draw {
            return Action::TakeDiscard;
        }
        let best = self
            .best_swap(top)
            .map(|(_, gain)| gain)
            .unwrap_or(f64::MIN);
        let take = match self.difficulty {
            // Weigh the sure card against what a draw is worth on average, card by card. Drawing
            // also turns up a card when we throw it away, so the sure card must clearly beat it.
            Difficulty::Master => best >= self.draw_value() + 1.5,
            // A drawn card is worth about this much on average: its best swap, or nothing if we'd discard it.
            Difficulty::Intermediate => best >= 2.0 || (top <= 0 && best > 0.0),
            Difficulty::Novice => best >= 4.0 || (top <= 0 && best > 0.0),
        };
        if take {
            Action::TakeDiscard
        } else {
            Action::DrawFromDeck
        }
    }

    /// What drawing from the deck is expected to gain, playing each possible card as `place` would.
    fn draw_value(&self) -> f64 {
        let flip = self.best_flip().map(|(_, risk)| -risk);
        let total = self.draws.iter().map(|(_, n)| *n).sum::<i64>() as f64;
        self.draws
            .iter()
            .filter(|(_, n)| *n > 0)
            .map(|&(v, n)| {
                let swap = self.best_swap(v).map(|(_, g)| g);
                let gain = match (swap, flip) {
                    (Some(g), Some(f)) if g >= self.keep_threshold() + f => g,
                    (_, Some(f)) => f,
                    (Some(g), None) => g,
                    (None, None) => 0.0,
                };
                gain * n as f64 / total
            })
            .sum()
    }

    fn keep_threshold(&self) -> f64 {
        match self.difficulty {
            Difficulty::Novice => 0.5,
            Difficulty::Intermediate => 1.0,
            Difficulty::Master => 2.0,
        }
    }

    fn place(&self, value: i8, from: Source, options: &[Action]) -> Action {
        let swap = self.best_swap(value);
        let flip = self.best_flip();
        match (swap, flip, from) {
            (Some(((row, col), _)), _, Source::Discard) => Action::Swap { row, col },
            // A risky flip (going out into a doubling) raises the bar a flip has to clear.
            (Some(((row, col), gain)), Some((_, risk)), Source::Deck)
                if gain >= self.keep_threshold() - risk =>
            {
                Action::Swap { row, col }
            }
            (_, Some(((row, col), _)), Source::Deck) => Action::DiscardAndFlip { row, col },
            (Some(((row, col), _)), None, _) => Action::Swap { row, col },
            (None, _, _) => options[0],
        }
    }

    fn worth(&self, cell: CellView) -> f64 {
        match cell {
            CellView::Revealed { value } => f64::from(value),
            CellView::Hidden => self.unknown,
            CellView::Empty => 0.0,
        }
    }

    /// The swap that lowers our expected total the most, and by how much.
    fn best_swap(&self, value: i8) -> Option<((usize, usize), f64)> {
        let mut best: Option<((usize, usize), f64)> = None;
        for row in 0..ROWS {
            for col in 0..COLS {
                let cell = self.grid()[row][col];
                if cell == CellView::Empty {
                    continue;
                }
                let mut gain = self.worth(cell) - f64::from(value);
                gain += self.column_bonus(row, col, value);
                gain -= self.going_out_risk(row, col, Some(value));
                if best.is_none_or(|(_, g)| gain > g) {
                    best = Some(((row, col), gain));
                }
            }
        }
        best
    }

    /// Which face-down card to turn up when throwing a drawn card away, and that flip's going-out risk.
    fn best_flip(&self) -> Option<((usize, usize), f64)> {
        let mut best: Option<((usize, usize), f64)> = None;
        for row in 0..ROWS {
            for col in 0..COLS {
                if self.grid()[row][col] != CellView::Hidden {
                    continue;
                }
                let score = -self.going_out_risk(row, col, None);
                if best.is_none_or(|(_, s)| score > s) {
                    best = Some(((row, col), score));
                }
            }
        }
        best.map(|((row, col), _)| ((row, col), self.going_out_risk(row, col, None)))
    }

    /// Extra value from completing (or setting up) a column of matching cards.
    fn column_bonus(&self, row: usize, col: usize, value: i8) -> f64 {
        if !self.view.rules.clear_columns || self.difficulty == Difficulty::Novice {
            return 0.0;
        }
        let others: Vec<CellView> = (0..ROWS)
            .filter(|&r| r != row)
            .map(|r| self.grid()[r][col])
            .collect();
        let matching = others
            .iter()
            .filter(|c| **c == CellView::Revealed { value })
            .count();
        match matching {
            // The column clears: we also shed the two cards already there.
            2 => f64::from(value) * 2.0 + f64::from(value),
            1 if self.difficulty == Difficulty::Master && value > 0 => f64::from(value) * 0.6,
            _ => 0.0,
        }
    }

    /// The expected cost of turning up our last card at (row, col), as `placed` or as an unknown flip.
    /// Only Master and Intermediate look ahead to the doubling.
    fn going_out_risk(&self, row: usize, col: usize, placed: Option<i8>) -> f64 {
        // Intermediate half-heeds the risk; Novice ignores it.
        let weight = match self.difficulty {
            Difficulty::Master => 1.0,
            Difficulty::Intermediate => 0.5,
            Difficulty::Novice => 0.0,
        };
        if weight == 0.0 || !self.view.rules.finisher_penalty || self.view.finisher.is_some() {
            return 0.0;
        }
        let hidden: Vec<(usize, usize)> = (0..ROWS)
            .flat_map(|r| (0..COLS).map(move |c| (r, c)))
            .filter(|&(r, c)| self.grid()[r][c] == CellView::Hidden)
            .collect();
        if hidden.len() != 1 || hidden[0] != (row, col) {
            return 0.0;
        }
        let rest: f64 = (0..ROWS)
            .flat_map(|r| (0..COLS).map(move |c| (r, c)))
            .filter(|&rc| rc != (row, col))
            .map(|(r, c)| self.worth(self.grid()[r][c]))
            .sum();
        let (mine, my_spread) = match placed {
            Some(v) => (rest + f64::from(v), 0.0),
            None => (rest + self.unknown, self.spread),
        };
        // Each rival gets one more turn, which usually swaps out their worst card.
        let mut safe = 1.0;
        for p in self.view.players.iter().filter(|p| p.id != self.me) {
            let cells = p.grid.iter().flatten().filter(|c| **c != CellView::Empty);
            let hidden = cells.clone().filter(|c| **c == CellView::Hidden).count() as f64;
            let total: f64 = cells.clone().map(|c| self.worth(*c)).sum();
            let worst = cells.map(|c| self.worth(*c)).fold(f64::MIN, f64::max);
            let expected = total - (worst - LAST_TURN_CARD).max(0.0);
            let spread = (hidden * self.spread + my_spread + LAST_TURN_SPREAD).sqrt();
            // Ties double us too.
            safe *= 1.0 - below((mine + 0.5 - expected) / spread);
        }
        let doubled = 1.0 - safe;
        doubled * mine.max(0.0) * weight
    }
}

/// What a rival's last turn tends to put in place of their worst card.
const LAST_TURN_CARD: f64 = 1.0;
const LAST_TURN_SPREAD: f64 = 9.0;

/// How many of each value haven't been seen face up anywhere on the table.
fn unseen(view: &GameView) -> Vec<(i8, i64)> {
    let mut remaining: Vec<(i8, i64)> = (Card::MIN_VALUE..=Card::MAX_VALUE)
        .map(|v| (v, view.rules.deck.count_of(v) as i64))
        .collect();
    let mut seen = |v: i8| {
        if let Some(slot) = remaining.iter_mut().find(|(value, _)| *value == v) {
            slot.1 = (slot.1 - 1).max(0);
        }
    };
    for p in &view.players {
        for cell in p.grid.iter().flatten() {
            if let CellView::Revealed { value } = cell {
                seen(*value);
            }
        }
    }
    if let Some(top) = view.discard_top {
        seen(top);
    }
    if let PhaseView::Turn { held: Some(h), .. } = view.phase {
        seen(h.value);
    }
    if remaining.iter().all(|(_, n)| *n == 0) {
        return (Card::MIN_VALUE..=Card::MAX_VALUE)
            .map(|v| (v, view.rules.deck.count_of(v) as i64))
            .collect();
    }
    remaining
}

/// Mean and variance of a face-down card's value.
fn moments(dist: &[(i8, i64)]) -> (f64, f64) {
    let count = dist.iter().map(|(_, n)| *n).sum::<i64>() as f64;
    let mean = dist
        .iter()
        .map(|(v, n)| f64::from(*v) * *n as f64)
        .sum::<f64>()
        / count;
    let var = dist
        .iter()
        .map(|(v, n)| (f64::from(*v) - mean).powi(2) * *n as f64)
        .sum::<f64>()
        / count;
    (mean, var)
}

/// Chance a normal variable falls below `x` standard deviations, by the logistic approximation.
fn below(x: f64) -> f64 {
    1.0 / (1.0 + (-1.702 * x).exp())
}
