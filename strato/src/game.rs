use rand::seq::SliceRandom;
use rand_chacha::rand_core::SeedableRng;
use rand_chacha::ChaCha8Rng;
use serde::{Deserialize, Serialize};

use crate::bot::Difficulty;
use crate::card::Card;
use crate::error::{RuleError, SetupError};
use crate::replay::{Move, Record};
use crate::rules::{Rules, MAX_PLAYERS, MIN_PLAYERS};
use crate::spread::{positions, Spread, SPREAD_SIZE};

/// A player's seat at the table, starting at 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct PlayerId(pub usize);

impl std::fmt::Display for PlayerId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

/// Everything a player can do. Rows and columns are 0-based.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Action {
    /// Before a round's first turn, everyone turns up two of their own cards.
    FlipToStart {
        row: usize,
        col: usize,
    },
    DrawFromDeck,
    TakeDiscard,
    /// Put the held card into the grid; the card that was there goes to the discard pile.
    Swap {
        row: usize,
        col: usize,
    },
    /// Discard the card drawn from the deck and turn up a face-down card instead.
    DiscardAndFlip {
        row: usize,
        col: usize,
    },
    StartNextRound,
    /// Stop the match now, e.g. when real-world time runs out. Any seated player may do it, in any phase.
    /// A round in progress is revealed and scored without the finisher penalty; the lowest total wins.
    /// Never listed by [`Game::legal_actions`], so bots don't end matches.
    EndMatch,
}

/// Where the held card came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Deck,
    Discard,
}

/// What happened, in order, so a UI can animate it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    RoundStarted {
        round: u32,
    },
    CardFlipped {
        player: PlayerId,
        row: usize,
        col: usize,
        value: i8,
    },
    FirstPlayerChosen {
        player: PlayerId,
    },
    TurnStarted {
        player: PlayerId,
    },
    DrewFromDeck {
        player: PlayerId,
        value: i8,
    },
    TookDiscard {
        player: PlayerId,
        value: i8,
    },
    Swapped {
        player: PlayerId,
        row: usize,
        col: usize,
        placed: i8,
        discarded: i8,
    },
    DiscardedHeld {
        player: PlayerId,
        value: i8,
    },
    ColumnCleared {
        player: PlayerId,
        col: usize,
        value: i8,
    },
    DeckReshuffled {
        size: usize,
    },
    LastRoundStarted {
        finisher: PlayerId,
    },
    CardsRevealed {
        player: PlayerId,
    },
    RoundEnded {
        result: RoundResult,
    },
    MatchEnded {
        winners: Vec<PlayerId>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoundResult {
    pub round: u32,
    /// Each player's grid total, by seat.
    pub raw: Vec<i32>,
    /// What each player scored after the finisher penalty.
    pub scored: Vec<i32>,
    /// `None` when the match was ended early mid-round.
    pub finisher: Option<PlayerId>,
    pub doubled: bool,
    /// Match totals after this round.
    pub totals: Vec<i32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "step", rename_all = "snake_case")]
pub(crate) enum TurnStep {
    AwaitingDraw,
    Holding { card: Card, from: Source },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub(crate) enum Phase {
    FlipToStart,
    Turn { player: PlayerId, step: TurnStep },
    RoundOver,
    MatchOver,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Player {
    pub(crate) name: String,
    pub(crate) spread: Spread,
    pub(crate) total: i32,
    /// Set when a computer plays this seat.
    #[serde(default)]
    pub(crate) bot: Option<Difficulty>,
}

/// Who sits in a seat when a game is set up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seat {
    pub name: String,
    #[serde(default)]
    pub bot: Option<Difficulty>,
}

impl Seat {
    pub fn human(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            bot: None,
        }
    }

    pub fn bot(name: impl Into<String>, difficulty: Difficulty) -> Self {
        Self {
            name: name.into(),
            bot: Some(difficulty),
        }
    }
}

/// The full game state. It holds the deck order, so only the device running the game should see it;
/// share [`Game::view`] with everyone else.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Game {
    pub(crate) rules: Rules,
    pub(crate) players: Vec<Player>,
    /// Top of the deck is the last element.
    pub(crate) deck: Vec<Card>,
    /// Top of the discard pile is the last element.
    pub(crate) discard: Vec<Card>,
    pub(crate) phase: Phase,
    pub(crate) round: u32,
    pub(crate) finisher: Option<PlayerId>,
    pub(crate) final_turns_left: usize,
    pub(crate) previous_finisher: Option<PlayerId>,
    pub(crate) last_round: Option<RoundResult>,
    pub(crate) winners: Vec<PlayerId>,
    #[serde(default)]
    pub(crate) ended_early: bool,
    pub(crate) rng: ChaCha8Rng,
    /// The first deal and every move since, for replays. Games saved before logs existed have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) record: Option<Box<Record>>,
}

impl Game {
    /// Shuffles with `seed` and deals the first round. The same seed and actions replay the same game.
    pub fn new(names: Vec<String>, rules: Rules, seed: u64) -> Result<Self, SetupError> {
        let mut game = Self::empty(names, rules, seed)?;
        game.start_round(&mut Vec::new());
        game.start_record();
        Ok(game)
    }

    /// Like [`Game::new`], but seats players in a random order drawn from `seed`.
    pub fn new_shuffled(names: Vec<String>, rules: Rules, seed: u64) -> Result<Self, SetupError> {
        Self::with_seats(
            names.into_iter().map(Seat::human).collect(),
            rules,
            seed,
            true,
        )
    }

    /// Seats humans and bots, optionally in a random order drawn from `seed`, and deals the first round.
    pub fn with_seats(
        seats: Vec<Seat>,
        rules: Rules,
        seed: u64,
        shuffle: bool,
    ) -> Result<Self, SetupError> {
        let bots: Vec<Option<Difficulty>> = seats.iter().map(|s| s.bot).collect();
        let mut game = Self::empty(seats.into_iter().map(|s| s.name).collect(), rules, seed)?;
        for (player, bot) in game.players.iter_mut().zip(bots) {
            player.bot = bot;
        }
        if shuffle {
            game.players.shuffle(&mut game.rng);
        }
        game.start_round(&mut Vec::new());
        game.start_record();
        Ok(game)
    }

    /// Hands a seat to a bot (`Some`) or back to its person (`None`), keeping its cards and total.
    /// Used when someone leaves an online game partway through and when they come back.
    pub fn set_bot(&mut self, player: PlayerId, bot: Option<Difficulty>) -> Result<(), RuleError> {
        self.players
            .get_mut(player.0)
            .ok_or(RuleError::UnknownPlayer { player })?
            .bot = bot;
        Ok(())
    }

    /// The move a bot seat would make now, or `None` if `player` is human or has nothing to do.
    /// The bot sees only [`Game::view`]; `seed` makes its choice repeatable.
    pub fn bot_action(&self, player: PlayerId, seed: u64) -> Option<Action> {
        let difficulty = self.players.get(player.0)?.bot?;
        let mut rng = ChaCha8Rng::seed_from_u64(seed);
        crate::bot::decide(&self.view(), player, difficulty, &mut rng).map(|d| d.action)
    }

    /// Checks a deserialized game for impossible state, so a damaged or edited save can't panic later.
    pub fn validate(&self) -> Result<(), SetupError> {
        let corrupt = |detail: &str| {
            Err(SetupError::CorruptSave {
                detail: detail.to_string(),
            })
        };
        let n = self.players.len();
        if !(MIN_PLAYERS..=MAX_PLAYERS).contains(&n) {
            return Err(SetupError::PlayerCount { count: n });
        }
        if self.rules.target_score <= 0 {
            return Err(SetupError::TargetScore);
        }
        let seated = |p: PlayerId| p.0 < n;
        if let Phase::Turn { player, .. } = self.phase {
            if !seated(player) {
                return corrupt("the current player isn't seated");
            }
        }
        if let Some(f) = self.finisher {
            if !seated(f) || self.final_turns_left == 0 || self.final_turns_left >= n {
                return corrupt("the last round is inconsistent");
            }
        }
        if self.previous_finisher.is_some_and(|p| !seated(p))
            || !self.winners.iter().all(|&p| seated(p))
        {
            return corrupt("a player reference is out of range");
        }
        // Keeps scoring arithmetic far from overflow.
        if self.players.iter().any(|p| p.total.abs() > 1_000_000) {
            return corrupt("a total is out of range");
        }
        if let Some(record) = &self.record {
            record.validate()?;
            if record.start.players.len() != n {
                return corrupt("the move log is for another table");
            }
        }
        let held = matches!(
            self.phase,
            Phase::Turn {
                step: TurnStep::Holding { .. },
                ..
            }
        ) as usize;
        let in_grids: usize = self.players.iter().map(|p| p.spread.card_count()).sum();
        if self.deck.len() + self.discard.len() + in_grids + held != crate::rules::DECK_SIZE {
            return corrupt("cards are missing or duplicated");
        }
        Ok(())
    }

    /// Starts the move log from the game as it stands; any earlier log is dropped.
    pub(crate) fn start_record(&mut self) {
        self.record = None;
        self.record = Some(Box::new(Record {
            start: self.clone(),
            moves: Vec::new(),
        }));
    }

    /// True when the match was stopped with [`Action::EndMatch`] rather than reaching the target score.
    pub fn ended_early(&self) -> bool {
        self.ended_early
    }

    pub(crate) fn empty(names: Vec<String>, rules: Rules, seed: u64) -> Result<Self, SetupError> {
        if !(MIN_PLAYERS..=MAX_PLAYERS).contains(&names.len()) {
            return Err(SetupError::PlayerCount { count: names.len() });
        }
        if rules.target_score <= 0 {
            return Err(SetupError::TargetScore);
        }
        Ok(Self {
            rules,
            players: names
                .into_iter()
                .map(|name| Player {
                    bot: None,
                    name,
                    spread: Spread::default(),
                    total: 0,
                })
                .collect(),
            deck: Vec::new(),
            discard: Vec::new(),
            phase: Phase::FlipToStart,
            round: 0,
            finisher: None,
            final_turns_left: 0,
            previous_finisher: None,
            last_round: None,
            winners: Vec::new(),
            ended_early: false,
            rng: ChaCha8Rng::seed_from_u64(seed),
            record: None,
        })
    }

    pub fn rules(&self) -> &Rules {
        &self.rules
    }

    pub fn player_count(&self) -> usize {
        self.players.len()
    }

    /// Whose turn it is, outside the flip-to-start and between-round phases.
    pub fn current_player(&self) -> Option<PlayerId> {
        match self.phase {
            Phase::Turn { player, .. } => Some(player),
            _ => None,
        }
    }

    pub fn is_over(&self) -> bool {
        self.phase == Phase::MatchOver
    }

    /// Moves applied so far, which is the replay frame showing the table now (0 for games without a log).
    pub fn move_count(&self) -> usize {
        self.record.as_ref().map_or(0, |r| r.moves.len())
    }

    /// Applies one action. On error the game is exactly as it was.
    pub fn apply(&mut self, player: PlayerId, action: Action) -> Result<Vec<Event>, RuleError> {
        if player.0 >= self.players.len() {
            return Err(RuleError::UnknownPlayer { player });
        }
        let mut next = self.clone();
        let mut events = Vec::new();
        next.run(player, action, &mut events)?;
        if let Some(record) = next.record.as_mut() {
            record.moves.push(Move { player, action });
        }
        *self = next;
        Ok(events)
    }

    /// Every action that would succeed right now, with who may take it.
    pub fn legal_actions(&self) -> Vec<(PlayerId, Action)> {
        let mut actions = Vec::new();
        match self.phase {
            Phase::FlipToStart => {
                for (idx, p) in self.players.iter().enumerate() {
                    if p.spread.face_up_count() >= 2 {
                        continue;
                    }
                    for (row, col) in positions() {
                        if p.spread.card(row, col).is_ok_and(|c| !c.is_face_up()) {
                            actions.push((PlayerId(idx), Action::FlipToStart { row, col }));
                        }
                    }
                }
            }
            Phase::Turn { player, step } => {
                let spread = &self.players[player.0].spread;
                match step {
                    TurnStep::AwaitingDraw => {
                        if !self.deck.is_empty() || self.discard.len() >= 2 {
                            actions.push((player, Action::DrawFromDeck));
                        }
                        if !self.discard.is_empty() {
                            actions.push((player, Action::TakeDiscard));
                        }
                    }
                    TurnStep::Holding { from, .. } => {
                        for (row, col) in positions() {
                            let Ok(card) = spread.card(row, col) else {
                                continue;
                            };
                            actions.push((player, Action::Swap { row, col }));
                            if from == Source::Deck && !card.is_face_up() {
                                actions.push((player, Action::DiscardAndFlip { row, col }));
                            }
                        }
                    }
                }
            }
            Phase::RoundOver => {
                for idx in 0..self.players.len() {
                    actions.push((PlayerId(idx), Action::StartNextRound));
                }
            }
            Phase::MatchOver => {}
        }
        actions
    }

    fn run(&mut self, id: PlayerId, action: Action, ev: &mut Vec<Event>) -> Result<(), RuleError> {
        if action == Action::EndMatch {
            if self.phase == Phase::MatchOver {
                return Err(RuleError::WrongPhase);
            }
            self.end_match_now(ev);
            return Ok(());
        }
        match self.phase {
            Phase::FlipToStart => match action {
                Action::FlipToStart { row, col } => self.flip_to_start(id, row, col, ev),
                _ => Err(RuleError::WrongPhase),
            },
            Phase::Turn { player, step } => {
                if player != id {
                    return Err(RuleError::NotYourTurn);
                }
                self.take_turn(id, step, action, ev)
            }
            Phase::RoundOver => match action {
                Action::StartNextRound => {
                    self.start_round(ev);
                    Ok(())
                }
                _ => Err(RuleError::WrongPhase),
            },
            Phase::MatchOver => Err(RuleError::WrongPhase),
        }
    }

    fn flip_to_start(
        &mut self,
        id: PlayerId,
        row: usize,
        col: usize,
        ev: &mut Vec<Event>,
    ) -> Result<(), RuleError> {
        let spread = &mut self.players[id.0].spread;
        if spread.face_up_count() >= 2 {
            return Err(RuleError::AlreadyFlippedTwo);
        }
        let value = spread.flip(row, col)?;
        ev.push(Event::CardFlipped {
            player: id,
            row,
            col,
            value,
        });

        if self.players.iter().all(|p| p.spread.face_up_count() >= 2) {
            let first = self.choose_first_player();
            ev.push(Event::FirstPlayerChosen { player: first });
            self.begin_turn(first, ev);
        }
        Ok(())
    }

    /// The previous round's finisher starts; in round one the highest two-card total starts, ties to the lowest seat.
    fn choose_first_player(&self) -> PlayerId {
        if let Some(previous) = self.previous_finisher {
            return previous;
        }
        let best = self
            .players
            .iter()
            .map(|p| p.spread.visible_score())
            .max()
            .expect("at least two players");
        let idx = self
            .players
            .iter()
            .position(|p| p.spread.visible_score() == best)
            .expect("max came from this list");
        PlayerId(idx)
    }

    fn take_turn(
        &mut self,
        id: PlayerId,
        step: TurnStep,
        action: Action,
        ev: &mut Vec<Event>,
    ) -> Result<(), RuleError> {
        match (step, action) {
            (TurnStep::AwaitingDraw, Action::DrawFromDeck) => {
                let mut card = self.draw_from_deck(ev)?;
                card.reveal();
                ev.push(Event::DrewFromDeck {
                    player: id,
                    value: card.value(),
                });
                self.hold(id, card, Source::Deck);
                Ok(())
            }
            (TurnStep::AwaitingDraw, Action::TakeDiscard) => {
                let card = self.discard.pop().ok_or(RuleError::DiscardEmpty)?;
                ev.push(Event::TookDiscard {
                    player: id,
                    value: card.value(),
                });
                self.hold(id, card, Source::Discard);
                Ok(())
            }
            (TurnStep::AwaitingDraw, Action::Swap { .. } | Action::DiscardAndFlip { .. }) => {
                Err(RuleError::MustDrawFirst)
            }
            (TurnStep::Holding { .. }, Action::DrawFromDeck | Action::TakeDiscard) => {
                Err(RuleError::AlreadyHolding)
            }
            (TurnStep::Holding { card, .. }, Action::Swap { row, col }) => {
                let mut old = self.players[id.0].spread.replace(row, col, card)?;
                old.reveal();
                self.discard.push(old);
                ev.push(Event::Swapped {
                    player: id,
                    row,
                    col,
                    placed: card.value(),
                    discarded: old.value(),
                });
                self.finish_turn(id, col, ev);
                Ok(())
            }
            (
                TurnStep::Holding {
                    from: Source::Discard,
                    ..
                },
                Action::DiscardAndFlip { .. },
            ) => Err(RuleError::MustSwapDiscardTake),
            (
                TurnStep::Holding {
                    card,
                    from: Source::Deck,
                },
                Action::DiscardAndFlip { row, col },
            ) => {
                let value = self.players[id.0].spread.flip(row, col)?;
                self.discard.push(card);
                ev.push(Event::DiscardedHeld {
                    player: id,
                    value: card.value(),
                });
                ev.push(Event::CardFlipped {
                    player: id,
                    row,
                    col,
                    value,
                });
                self.finish_turn(id, col, ev);
                Ok(())
            }
            (_, Action::FlipToStart { .. } | Action::StartNextRound | Action::EndMatch) => {
                Err(RuleError::WrongPhase)
            }
        }
    }

    fn hold(&mut self, player: PlayerId, card: Card, from: Source) {
        self.phase = Phase::Turn {
            player,
            step: TurnStep::Holding { card, from },
        };
    }

    /// Draws the top card, first reshuffling the discard pile (minus its top card) into the deck if it ran out.
    fn draw_from_deck(&mut self, ev: &mut Vec<Event>) -> Result<Card, RuleError> {
        if self.deck.is_empty() {
            if self.discard.len() < 2 {
                return Err(RuleError::NoCardsLeft);
            }
            let top = self.discard.pop().expect("checked length");
            let mut rest = std::mem::take(&mut self.discard);
            rest.iter_mut().for_each(Card::conceal);
            rest.shuffle(&mut self.rng);
            self.deck = rest;
            self.discard.push(top);
            ev.push(Event::DeckReshuffled {
                size: self.deck.len(),
            });
        }
        Ok(self.deck.pop().expect("deck is not empty"))
    }

    fn finish_turn(&mut self, id: PlayerId, col: usize, ev: &mut Vec<Event>) {
        if self.rules.clear_columns {
            if let Some(cards) = self.players[id.0].spread.clear_column_if_matching(col) {
                ev.push(Event::ColumnCleared {
                    player: id,
                    col,
                    value: cards[0].value(),
                });
                self.discard.extend(cards);
            }
        }

        if self.finisher.is_some() {
            self.final_turns_left -= 1;
            if self.final_turns_left == 0 {
                self.end_round(ev);
                return;
            }
        } else if self.players[id.0].spread.all_face_up() {
            self.finisher = Some(id);
            self.final_turns_left = self.players.len() - 1;
            ev.push(Event::LastRoundStarted { finisher: id });
        }

        self.begin_turn(PlayerId((id.0 + 1) % self.players.len()), ev);
    }

    fn begin_turn(&mut self, player: PlayerId, ev: &mut Vec<Event>) {
        self.phase = Phase::Turn {
            player,
            step: TurnStep::AwaitingDraw,
        };
        ev.push(Event::TurnStarted { player });
    }

    fn end_round(&mut self, ev: &mut Vec<Event>) {
        let finisher = self
            .finisher
            .take()
            .expect("a round only ends after someone goes out");
        let totals = self.score_round(Some(finisher), ev);
        if totals.iter().any(|&t| t >= self.rules.target_score) {
            self.decide_winners(ev);
        } else {
            self.phase = Phase::RoundOver;
        }
    }

    fn end_match_now(&mut self, ev: &mut Vec<Event>) {
        if let Phase::Turn { step, .. } = self.phase {
            if let TurnStep::Holding { mut card, .. } = step {
                card.reveal();
                self.discard.push(card);
            }
            self.finisher = None;
            self.score_round(None, ev);
        }
        self.ended_early = true;
        self.decide_winners(ev);
    }

    /// Reveals every grid, clears matching columns, and adds the round to each total.
    fn score_round(&mut self, finisher: Option<PlayerId>, ev: &mut Vec<Event>) -> Vec<i32> {
        for idx in 0..self.players.len() {
            let id = PlayerId(idx);
            self.players[idx].spread.reveal_all();
            ev.push(Event::CardsRevealed { player: id });
            if self.rules.clear_columns {
                for col in 0..crate::spread::COLS {
                    if let Some(cards) = self.players[idx].spread.clear_column_if_matching(col) {
                        ev.push(Event::ColumnCleared {
                            player: id,
                            col,
                            value: cards[0].value(),
                        });
                        self.discard.extend(cards);
                    }
                }
            }
        }

        let raw: Vec<i32> = self
            .players
            .iter()
            .map(|p| p.spread.total_score())
            .collect();
        let doubled = finisher.is_some_and(|f| {
            self.rules.finisher_penalty
                && raw[f.0] > 0
                && raw
                    .iter()
                    .enumerate()
                    .any(|(idx, &score)| idx != f.0 && score <= raw[f.0])
        });
        let mut scored = raw.clone();
        if let (true, Some(f)) = (doubled, finisher) {
            scored[f.0] *= 2;
        }
        for (player, score) in self.players.iter_mut().zip(&scored) {
            player.total += score;
        }
        let totals: Vec<i32> = self.players.iter().map(|p| p.total).collect();

        let result = RoundResult {
            round: self.round,
            raw,
            scored,
            finisher,
            doubled,
            totals: totals.clone(),
        };
        ev.push(Event::RoundEnded {
            result: result.clone(),
        });
        self.last_round = Some(result);
        if finisher.is_some() {
            self.previous_finisher = finisher;
        }
        totals
    }

    fn decide_winners(&mut self, ev: &mut Vec<Event>) {
        let lowest = self
            .players
            .iter()
            .map(|p| p.total)
            .min()
            .expect("at least two players");
        self.winners = (0..self.players.len())
            .filter(|&idx| self.players[idx].total == lowest)
            .map(PlayerId)
            .collect();
        ev.push(Event::MatchEnded {
            winners: self.winners.clone(),
        });
        self.phase = Phase::MatchOver;
    }

    fn start_round(&mut self, ev: &mut Vec<Event>) {
        self.round += 1;
        let mut deck = self.rules.deck.cards();
        deck.shuffle(&mut self.rng);
        self.deal(deck);
        ev.push(Event::RoundStarted { round: self.round });
        // Round one always opens with flips; the skip applies once a previous finisher can start.
        if let (false, Some(first)) = (self.rules.flip_every_round, self.previous_finisher) {
            ev.push(Event::FirstPlayerChosen { player: first });
            self.begin_turn(first, ev);
        }
    }

    /// Deals 12 cards to each seat in turn from the top of `deck`, then turns up the discard.
    pub(crate) fn deal(&mut self, mut deck: Vec<Card>) {
        for player in self.players.iter_mut() {
            let cards: [Card; SPREAD_SIZE] =
                std::array::from_fn(|_| deck.pop().expect("150 cards cover 8 grids"));
            player.spread = Spread::from_cards(cards);
        }
        let mut top = deck.pop().expect("150 cards cover 8 grids and a discard");
        top.reveal();
        self.discard = vec![top];
        self.deck = deck;
        self.phase = Phase::FlipToStart;
        self.finisher = None;
        self.final_turns_left = 0;
    }

    pub(crate) fn begin_turn_silently(&mut self, player: PlayerId) {
        self.begin_turn(player, &mut Vec::new());
    }
}
