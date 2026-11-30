use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Card {
    value: i8,
    face_up: bool,
}

impl Card {
    pub const MIN_VALUE: i8 = -2;
    pub const MAX_VALUE: i8 = 12;

    pub(crate) fn new(value: i8) -> Self {
        debug_assert!(Self::is_valid_value(value), "invalid card value {value}");
        Self {
            value,
            face_up: false,
        }
    }

    pub fn is_valid_value(value: i8) -> bool {
        (Self::MIN_VALUE..=Self::MAX_VALUE).contains(&value)
    }

    pub fn value(&self) -> i8 {
        self.value
    }

    pub fn is_face_up(&self) -> bool {
        self.face_up
    }

    /// The value, if the card is showing.
    pub fn face_value(&self) -> Option<i8> {
        self.face_up.then_some(self.value)
    }

    pub(crate) fn reveal(&mut self) {
        self.face_up = true;
    }

    pub(crate) fn conceal(&mut self) {
        self.face_up = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cards_start_face_down() {
        let mut card = Card::new(5);
        assert_eq!(card.face_value(), None);
        card.reveal();
        assert_eq!(card.face_value(), Some(5));
        card.conceal();
        assert!(!card.is_face_up());
    }

    #[test]
    fn value_range_is_minus_two_to_twelve() {
        assert!(Card::is_valid_value(-2));
        assert!(Card::is_valid_value(12));
        assert!(!Card::is_valid_value(-3));
        assert!(!Card::is_valid_value(13));
    }
}
