//! Computer players. Bots see only the public [`GameView`], so they can't peek at the deck.

use rand::seq::SliceRandom;
use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::card::Card;
use crate::game::{Action, PlayerId, Source};
use crate::rules::DeckKind;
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
            Difficulty::Novice => 0.35,
            Difficulty::Intermediate => 0.08,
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
    /// What a face-down card is worth on average.
    unknown: f64,
}

impl<'a> Brain<'a> {
    fn new(view: &'a GameView, me: PlayerId, difficulty: Difficulty) -> Self {
        let unknown = match difficulty {
            Difficulty::Master => counted_average(view),
            _ => deck_average(view.rules.deck),
        };
        Self {
            view,
            me,
            difficulty,
            unknown,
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
        // A drawn card is worth about this much on average: its best swap, or nothing if we'd discard it.
        let threshold = match self.difficulty {
            Difficulty::Novice => 4.0,
            Difficulty::Intermediate => 2.0,
            Difficulty::Master => 1.5,
        };
        if best >= threshold || (top <= 0 && best > 0.0) {
            Action::TakeDiscard
        } else {
            Action::DrawFromDeck
        }
    }

    fn place(&self, value: i8, from: Source, options: &[Action]) -> Action {
        let swap = self.best_swap(value);
        let flip = self.best_flip();
        let keep_threshold = match self.difficulty {
            Difficulty::Novice => 0.5,
            _ => 1.0,
        };
        match (swap, flip, from) {
            (Some(((row, col), _)), _, Source::Discard) => Action::Swap { row, col },
            // A risky flip (going out into a doubling) raises the bar a flip has to clear.
            (Some(((row, col), gain)), Some((_, risk)), Source::Deck)
                if gain >= keep_threshold - risk =>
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
                gain -= self.going_out_risk(row, col);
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
                // Prefer columns that already hold a matching pair: the flip might complete it.
                let mut score = -self.going_out_risk(row, col);
                if self.difficulty != Difficulty::Novice {
                    score += self.pair_in_column(row, col) * 0.5;
                }
                if best.is_none_or(|(_, s)| score > s) {
                    best = Some(((row, col), score));
                }
            }
        }
        best.map(|((row, col), _)| ((row, col), self.going_out_risk(row, col)))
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
            1 if self.difficulty == Difficulty::Master && value > 0 => f64::from(value) * 0.4,
            _ => 0.0,
        }
    }

    fn pair_in_column(&self, row: usize, col: usize) -> f64 {
        let values: Vec<i8> = (0..ROWS)
            .filter(|&r| r != row)
            .filter_map(|r| match self.grid()[r][col] {
                CellView::Revealed { value } => Some(value),
                _ => None,
            })
            .collect();
        if values.len() == 2 && values[0] == values[1] && values[0] > 0 {
            1.0
        } else {
            0.0
        }
    }

    /// A Master won't turn up its last card when it would probably be doubled for it.
    fn going_out_risk(&self, row: usize, col: usize) -> f64 {
        if self.difficulty != Difficulty::Master
            || !self.view.rules.finisher_penalty
            || self.view.finisher.is_some()
        {
            return 0.0;
        }
        let hidden: Vec<(usize, usize)> = (0..ROWS)
            .flat_map(|r| (0..COLS).map(move |c| (r, c)))
            .filter(|&(r, c)| self.grid()[r][c] == CellView::Hidden)
            .collect();
        let finishes = hidden.len() == 1 && hidden[0] == (row, col);
        if !finishes {
            return 0.0;
        }
        let mine: f64 = self.grid().iter().flatten().map(|c| self.worth(*c)).sum();
        let lowest_other = self
            .view
            .players
            .iter()
            .filter(|p| p.id != self.me)
            .map(|p| p.grid.iter().flatten().map(|c| self.worth(*c)).sum::<f64>())
            .fold(f64::INFINITY, f64::min);
        if mine > 0.0 && mine >= lowest_other - 2.0 {
            mine.max(5.0)
        } else {
            0.0
        }
    }
}

fn deck_average(deck: DeckKind) -> f64 {
    let (sum, count) = (Card::MIN_VALUE..=Card::MAX_VALUE).fold((0i64, 0usize), |(s, n), v| {
        let k = deck.count_of(v);
        (s + i64::from(v) * k as i64, n + k)
    });
    sum as f64 / count as f64
}

/// The average of cards not yet seen face up anywhere on the table.
fn counted_average(view: &GameView) -> f64 {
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
    let count: i64 = remaining.iter().map(|(_, n)| n).sum();
    if count == 0 {
        return deck_average(view.rules.deck);
    }
    remaining
        .iter()
        .map(|(v, n)| i64::from(*v) * n)
        .sum::<i64>() as f64
        / count as f64
}
