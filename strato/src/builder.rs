use rand::seq::SliceRandom;

use crate::card::Card;
use crate::error::SetupError;
use crate::game::{Game, PlayerId};
use crate::rules::Rules;
use crate::spread::{positions, COLS, ROWS, SPREAD_SIZE};

pub type Grid = [[i8; COLS]; ROWS];

/// Sets up a game mid-story: stacked grids, a chosen discard and draw order, preset totals.
/// Unstacked cards are dealt from a seeded shuffle of what's left, so the deck still holds exactly 150 cards.
#[derive(Debug, Clone)]
pub struct GameBuilder {
    names: Vec<String>,
    rules: Rules,
    seed: u64,
    grids: Vec<Option<Grid>>,
    face_up: Vec<(usize, usize, usize)>,
    discard_top: Option<i8>,
    draws: Vec<i8>,
    deck_exactly: bool,
    totals: Option<Vec<i32>>,
    start_with: Option<PlayerId>,
    bad_seat: Option<usize>,
}

impl GameBuilder {
    pub fn new<S: Into<String>>(names: impl IntoIterator<Item = S>) -> Self {
        let names: Vec<String> = names.into_iter().map(Into::into).collect();
        let seats = names.len();
        Self {
            names,
            rules: Rules::default(),
            seed: 0,
            grids: vec![None; seats],
            face_up: Vec::new(),
            discard_top: None,
            draws: Vec::new(),
            deck_exactly: false,
            totals: None,
            start_with: None,
            bad_seat: None,
        }
    }

    pub fn rules(mut self, rules: Rules) -> Self {
        self.rules = rules;
        self
    }

    pub fn seed(mut self, seed: u64) -> Self {
        self.seed = seed;
        self
    }

    /// The player's grid, row by row. Cards start face down unless listed in [`Self::face_up`].
    pub fn grid(mut self, player: usize, grid: Grid) -> Self {
        match self.grids.get_mut(player) {
            Some(slot) => *slot = Some(grid),
            None => self.bad_seat = Some(player),
        }
        self
    }

    pub fn face_up(mut self, player: usize, spots: &[(usize, usize)]) -> Self {
        self.face_up
            .extend(spots.iter().map(|&(row, col)| (player, row, col)));
        self
    }

    /// Turns up every spot in the player's grid except the ones listed.
    pub fn face_up_except(self, player: usize, hidden: &[(usize, usize)]) -> Self {
        let spots: Vec<_> = positions().filter(|spot| !hidden.contains(spot)).collect();
        self.face_up(player, &spots)
    }

    pub fn discard_top(mut self, value: i8) -> Self {
        self.discard_top = Some(value);
        self
    }

    /// The next cards drawn from the deck, first draw first.
    pub fn draws(mut self, values: &[i8]) -> Self {
        self.draws = values.to_vec();
        self
    }

    /// Leaves only the [`Self::draws`] cards in the deck; every other card sits face up under the discard top.
    pub fn deck_exactly(mut self) -> Self {
        self.deck_exactly = true;
        self
    }

    pub fn totals(mut self, totals: &[i32]) -> Self {
        self.totals = Some(totals.to_vec());
        self
    }

    /// Skips flip-to-start and begins with this player's turn.
    pub fn start_with(mut self, player: PlayerId) -> Self {
        self.start_with = Some(player);
        self
    }

    pub fn build(self) -> Result<Game, SetupError> {
        if let Some(player) = self.bad_seat {
            return Err(SetupError::UnknownPlayer {
                player: PlayerId(player),
            });
        }
        let mut game = Game::empty(self.names, self.rules, self.seed)?;
        let seats = game.players.len();
        let mut pool = self.rules.deck.cards();

        let mut grids: Vec<Option<[Card; SPREAD_SIZE]>> = Vec::with_capacity(seats);
        for grid in &self.grids {
            grids.push(match grid {
                Some(grid) => {
                    let mut cards = [Card::new(0); SPREAD_SIZE];
                    for (slot, &value) in cards.iter_mut().zip(grid.iter().flatten()) {
                        *slot = take(&mut pool, value)?;
                    }
                    Some(cards)
                }
                None => None,
            });
        }
        let discard_top = self.discard_top.map(|v| take(&mut pool, v)).transpose()?;
        let draws = self
            .draws
            .iter()
            .map(|&v| take(&mut pool, v))
            .collect::<Result<Vec<_>, _>>()?;
        pool.shuffle(&mut game.rng);

        let mut order: Vec<Card> = Vec::with_capacity(crate::rules::DECK_SIZE);
        for grid in grids {
            match grid {
                Some(cards) => order.extend(cards),
                None => {
                    if pool.len() < SPREAD_SIZE {
                        return Err(SetupError::NotEnoughCards);
                    }
                    order.extend(pool.drain(..SPREAD_SIZE));
                }
            }
        }
        order.push(match discard_top {
            Some(card) => card,
            None => pool.pop().ok_or(SetupError::NotEnoughCards)?,
        });
        let below_top = if self.deck_exactly {
            std::mem::take(&mut pool)
        } else {
            Vec::new()
        };
        order.extend(draws);
        order.extend(pool);
        order.reverse();

        game.round = 1;
        game.deal(order);
        if !below_top.is_empty() {
            let top = game.discard.pop().expect("deal turned up a discard");
            game.discard = below_top;
            game.discard.iter_mut().for_each(Card::reveal);
            game.discard.push(top);
        }

        for (player, row, col) in self.face_up {
            game.players
                .get_mut(player)
                .ok_or(SetupError::UnknownPlayer {
                    player: PlayerId(player),
                })?
                .spread
                .card_mut(row, col)
                .map_err(|_| SetupError::OutOfBounds { row, col })?
                .reveal();
        }
        if let Some(totals) = self.totals {
            if totals.len() != seats {
                return Err(SetupError::TotalsLength {
                    expected: seats,
                    got: totals.len(),
                });
            }
            for (player, total) in game.players.iter_mut().zip(totals) {
                player.total = total;
            }
        }
        if let Some(first) = self.start_with {
            if first.0 >= seats {
                return Err(SetupError::UnknownPlayer { player: first });
            }
            game.begin_turn_silently(first);
        }
        game.start_record();
        Ok(game)
    }
}

fn take(pool: &mut Vec<Card>, value: i8) -> Result<Card, SetupError> {
    if !Card::is_valid_value(value) {
        return Err(SetupError::InvalidCardValue { value });
    }
    let idx = pool
        .iter()
        .position(|c| c.value() == value)
        .ok_or(SetupError::CardUnavailable { value })?;
    Ok(pool.swap_remove(idx))
}
