use serde::{Deserialize, Serialize};

use crate::card::Card;
use crate::error::RuleError;

pub const ROWS: usize = 3;
pub const COLS: usize = 4;
pub const SPREAD_SIZE: usize = ROWS * COLS;

/// One spot in a grid as everyone at the table sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CellView {
    /// The column was cleared.
    Empty,
    Hidden,
    Revealed {
        value: i8,
    },
}

/// A player's 3×4 grid. Spots become empty when a column is cleared.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Spread {
    cells: [[Option<Card>; COLS]; ROWS],
}

pub(crate) fn positions() -> impl Iterator<Item = (usize, usize)> {
    (0..ROWS).flat_map(|row| (0..COLS).map(move |col| (row, col)))
}

impl Spread {
    /// Fills the grid row by row.
    pub(crate) fn from_cards(cards: [Card; SPREAD_SIZE]) -> Self {
        let mut spread = Self::default();
        for ((row, col), card) in positions().zip(cards) {
            spread.cells[row][col] = Some(card);
        }
        spread
    }

    fn slot(&self, row: usize, col: usize) -> Result<&Option<Card>, RuleError> {
        self.cells
            .get(row)
            .and_then(|r| r.get(col))
            .ok_or(RuleError::OutOfBounds { row, col })
    }

    fn slot_mut(&mut self, row: usize, col: usize) -> Result<&mut Option<Card>, RuleError> {
        self.cells
            .get_mut(row)
            .and_then(|r| r.get_mut(col))
            .ok_or(RuleError::OutOfBounds { row, col })
    }

    pub(crate) fn card(&self, row: usize, col: usize) -> Result<Card, RuleError> {
        self.slot(row, col)?.ok_or(RuleError::EmptySlot)
    }

    pub(crate) fn card_mut(&mut self, row: usize, col: usize) -> Result<&mut Card, RuleError> {
        self.slot_mut(row, col)?
            .as_mut()
            .ok_or(RuleError::EmptySlot)
    }

    pub fn cell(&self, row: usize, col: usize) -> Result<CellView, RuleError> {
        Ok(match self.slot(row, col)? {
            None => CellView::Empty,
            Some(card) => match card.face_value() {
                Some(value) => CellView::Revealed { value },
                None => CellView::Hidden,
            },
        })
    }

    /// Turns a face-down card up and returns its value.
    pub(crate) fn flip(&mut self, row: usize, col: usize) -> Result<i8, RuleError> {
        let card = self.card_mut(row, col)?;
        if card.is_face_up() {
            return Err(RuleError::AlreadyFaceUp);
        }
        card.reveal();
        Ok(card.value())
    }

    /// Puts `card` face up in the spot and returns the card that was there.
    pub(crate) fn replace(
        &mut self,
        row: usize,
        col: usize,
        mut card: Card,
    ) -> Result<Card, RuleError> {
        let slot = self.slot_mut(row, col)?;
        let old = slot.take().ok_or(RuleError::EmptySlot)?;
        card.reveal();
        *slot = Some(card);
        Ok(old)
    }

    /// Removes the column if it holds three face-up cards of the same value.
    pub(crate) fn clear_column_if_matching(&mut self, col: usize) -> Option<[Card; ROWS]> {
        let column: [Card; ROWS] = [
            (*self.cells.first()?.get(col)?)?,
            (*self.cells.get(1)?.get(col)?)?,
            (*self.cells.get(2)?.get(col)?)?,
        ];
        let first = column[0].value();
        if column.iter().all(|c| c.is_face_up() && c.value() == first) {
            for row in self.cells.iter_mut() {
                row[col] = None;
            }
            Some(column)
        } else {
            None
        }
    }

    pub(crate) fn cards(&self) -> impl Iterator<Item = &Card> {
        self.cells.iter().flatten().flatten()
    }

    #[cfg(test)]
    pub(crate) fn card_count(&self) -> usize {
        self.cards().count()
    }

    pub fn face_up_count(&self) -> usize {
        self.cards().filter(|c| c.is_face_up()).count()
    }

    /// True when no face-down cards remain, including when every column was cleared.
    pub fn all_face_up(&self) -> bool {
        self.cards().all(|c| c.is_face_up())
    }

    pub(crate) fn reveal_all(&mut self) {
        self.cells
            .iter_mut()
            .flatten()
            .flatten()
            .for_each(Card::reveal);
    }

    /// Sum of the face-up cards.
    pub fn visible_score(&self) -> i32 {
        self.cards()
            .filter_map(Card::face_value)
            .map(i32::from)
            .sum()
    }

    /// Sum of every card, hidden or not. Only meaningful once the round is over.
    pub(crate) fn total_score(&self) -> i32 {
        self.cards().map(|c| i32::from(c.value())).sum()
    }

    pub fn view(&self) -> Vec<Vec<CellView>> {
        (0..ROWS)
            .map(|row| {
                (0..COLS)
                    .map(|col| self.cell(row, col).expect("in bounds"))
                    .collect()
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spread(values: [i8; SPREAD_SIZE]) -> Spread {
        Spread::from_cards(values.map(Card::new))
    }

    #[test]
    fn flip_reveals_once() {
        let mut s = spread([1; SPREAD_SIZE]);
        assert_eq!(s.flip(0, 0), Ok(1));
        assert_eq!(s.flip(0, 0), Err(RuleError::AlreadyFaceUp));
        assert_eq!(s.flip(3, 0), Err(RuleError::OutOfBounds { row: 3, col: 0 }));
        assert_eq!(s.flip(0, 4), Err(RuleError::OutOfBounds { row: 0, col: 4 }));
    }

    #[test]
    fn visible_score_ignores_hidden_cards() {
        let mut s = spread([-2, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12]);
        assert_eq!(s.visible_score(), 0);
        s.flip(0, 0).unwrap();
        s.flip(2, 3).unwrap();
        assert_eq!(s.visible_score(), 10);
        assert_eq!(s.total_score(), 15);
    }

    #[test]
    fn matching_column_clears_only_when_all_face_up() {
        let mut s = spread([7, 1, 2, 3, 7, 4, 5, 6, 7, 8, 9, 10]);
        s.flip(0, 0).unwrap();
        s.flip(1, 0).unwrap();
        assert_eq!(s.clear_column_if_matching(0), None);
        s.flip(2, 0).unwrap();
        let cleared = s.clear_column_if_matching(0).unwrap();
        assert!(cleared.iter().all(|c| c.value() == 7));
        assert_eq!(s.card_count(), 9);
        assert_eq!(s.cell(1, 0), Ok(CellView::Empty));
        assert_eq!(s.card(1, 0), Err(RuleError::EmptySlot));
        assert_eq!(s.clear_column_if_matching(0), None);
    }

    #[test]
    fn mismatched_column_stays() {
        let mut s = spread([7, 1, 2, 3, 7, 4, 5, 6, 8, 8, 9, 10]);
        s.reveal_all();
        assert_eq!(s.clear_column_if_matching(0), None);
        assert_eq!(s.card_count(), 12);
    }

    #[test]
    fn empty_spread_counts_as_all_face_up() {
        let mut s = spread([3; SPREAD_SIZE]);
        s.reveal_all();
        for col in 0..COLS {
            s.clear_column_if_matching(col).unwrap();
        }
        assert!(s.all_face_up());
        assert_eq!(s.total_score(), 0);
    }

    #[test]
    fn replace_needs_a_card_in_the_spot() {
        let mut s = spread([3; SPREAD_SIZE]);
        let old = s.replace(1, 1, Card::new(-2)).unwrap();
        assert_eq!(old.value(), 3);
        assert_eq!(s.cell(1, 1), Ok(CellView::Revealed { value: -2 }));
    }
}
