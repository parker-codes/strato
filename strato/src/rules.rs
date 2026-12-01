use serde::{Deserialize, Serialize};

use crate::card::Card;

pub const MIN_PLAYERS: usize = 2;
pub const MAX_PLAYERS: usize = 8;
pub const DECK_SIZE: usize = 150;

/// Which mix of card values the 150-card deck holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeckKind {
    /// 5× −2, 10× −1, 15× 0, and 10 of each 1 through 12.
    #[default]
    Classic,
    /// 10 of every value from −2 through 12.
    Uniform,
}

impl DeckKind {
    pub fn count_of(self, value: i8) -> usize {
        if !Card::is_valid_value(value) {
            return 0;
        }
        match self {
            DeckKind::Classic => match value {
                -2 => 5,
                -1 => 10,
                0 => 15,
                _ => 10,
            },
            DeckKind::Uniform => 10,
        }
    }

    /// Every card in the deck, face down, in value order.
    pub(crate) fn cards(self) -> Vec<Card> {
        (Card::MIN_VALUE..=Card::MAX_VALUE)
            .flat_map(|value| std::iter::repeat_n(Card::new(value), self.count_of(value)))
            .collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Rules {
    pub deck: DeckKind,
    /// Three matching face-up cards in a column are removed to the discard pile.
    pub clear_columns: bool,
    /// The player who goes out doubles a positive round score unless they had the strictly lowest.
    pub finisher_penalty: bool,
    /// The match ends after the round in which any total reaches this.
    pub target_score: i32,
    /// Every round opens with each player flipping two cards. When off, only round one does; later
    /// rounds start straight away with whoever went out. Saves from before this rule read as on.
    pub flip_every_round: bool,
}

impl Default for Rules {
    fn default() -> Self {
        Self {
            deck: DeckKind::Classic,
            clear_columns: true,
            finisher_penalty: true,
            target_score: 100,
            flip_every_round: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_decks_have_150_cards() {
        assert_eq!(DeckKind::Classic.cards().len(), DECK_SIZE);
        assert_eq!(DeckKind::Uniform.cards().len(), DECK_SIZE);
    }

    #[test]
    fn classic_deck_mix() {
        let cards = DeckKind::Classic.cards();
        let count = |v: i8| cards.iter().filter(|c| c.value() == v).count();
        assert_eq!(count(-2), 5);
        assert_eq!(count(-1), 10);
        assert_eq!(count(0), 15);
        assert_eq!(count(7), 10);
        assert_eq!(count(12), 10);
    }
}
