//! Hand-scripted games with stacked decks, read turn by turn.

use rand_chacha::rand_core::SeedableRng;
use strato::{
    Action, CellView, Event, Game, GameBuilder, Grid, PhaseView, PlayerId, Replay, RuleError,
    Rules, SetupError, DECK_SIZE,
};

const A: PlayerId = PlayerId(0);
const B: PlayerId = PlayerId(1);

fn play(game: &mut Game, player: PlayerId, action: Action) -> Vec<Event> {
    game.apply(player, action)
        .unwrap_or_else(|e| panic!("{player} {action:?} failed: {e}"))
}

fn snapshot(game: &Game) -> String {
    serde_json::to_string(game).unwrap()
}

/// Applies an action that must fail and checks the game didn't change.
fn reject(game: &mut Game, player: PlayerId, action: Action, expected: RuleError) {
    let before = snapshot(game);
    assert_eq!(
        game.apply(player, action),
        Err(expected),
        "{player} {action:?}"
    );
    assert_eq!(
        snapshot(game),
        before,
        "rejected {action:?} changed the game"
    );
}

fn card_total(game: &Game) -> usize {
    let view = game.view();
    let in_grids: usize = view
        .players
        .iter()
        .flat_map(|p| p.grid.iter().flatten())
        .filter(|c| **c != CellView::Empty)
        .count();
    let held = matches!(view.phase, PhaseView::Turn { held: Some(_), .. }) as usize;
    view.deck_size + view.discard_size + in_grids + held
}

/// A's whole grid is face up except (2,3), which hides a 5. A's grid totals 25.
const A_ALMOST_DONE: Grid = [[1, 2, 3, 4], [1, 2, 3, 4], [0, 0, 0, 5]];

/// A draws a 6, discards it and turns up the last card, going out.
/// B then gets one last turn: draws a 12 and plays `b_last`. Returns B's events.
fn a_goes_out(builder: GameBuilder, b_last: Action) -> (Game, Vec<Event>) {
    let mut game = builder
        .grid(0, A_ALMOST_DONE)
        .face_up_except(0, &[(2, 3)])
        .discard_top(10)
        .draws(&[6, 12])
        .start_with(A)
        .build()
        .unwrap();

    play(&mut game, A, Action::DrawFromDeck);
    let events = play(&mut game, A, Action::DiscardAndFlip { row: 2, col: 3 });
    assert_eq!(
        events,
        vec![
            Event::DiscardedHeld {
                player: A,
                value: 6
            },
            Event::CardFlipped {
                player: A,
                row: 2,
                col: 3,
                value: 5
            },
            Event::LastRoundStarted { finisher: A },
            Event::TurnStarted { player: B },
        ]
    );
    assert_eq!(game.view().finisher, Some(A));
    reject(&mut game, A, Action::DrawFromDeck, RuleError::NotYourTurn);

    play(&mut game, B, Action::DrawFromDeck);
    let events = play(&mut game, B, b_last);
    assert_eq!(card_total(&game), DECK_SIZE);
    (game, events)
}

fn two_players() -> GameBuilder {
    GameBuilder::new(["Ada", "Ben"])
}

#[test]
fn a_full_round_ends_after_everyone_gets_one_last_turn() {
    let b_grid = [[5, 6, 7, 1], [5, 6, 8, 1], [9, 3, 4, 2]];
    let (mut game, events) = a_goes_out(
        two_players().grid(1, b_grid),
        Action::Swap { row: 0, col: 0 },
    );

    // B's 12 replaced a 5, so B ends at 12+6+7+1 + 5+6+8+1 + 9+3+4+2.
    let result = match events.last() {
        Some(Event::RoundEnded { result }) => result.clone(),
        other => panic!("expected RoundEnded, got {other:?}"),
    };
    assert_eq!(result.raw, vec![25, 64]);
    assert_eq!(result.scored, vec![25, 64]);
    assert!(!result.doubled);
    assert_eq!(result.finisher, Some(A));
    assert_eq!(result.totals, vec![25, 64]);
    assert!(events.contains(&Event::CardsRevealed { player: B }));

    let view = game.view();
    assert_eq!(view.phase, PhaseView::RoundOver);
    assert!(view.players.iter().all(|p| p
        .grid
        .iter()
        .flatten()
        .all(|c| matches!(c, CellView::Revealed { .. }))));
    assert_eq!(view.players[1].visible_score, 64);
    assert_eq!(view.discard_top, Some(5));

    // Next round: deal fresh, flip two each, and the player who went out starts regardless of flips.
    play(&mut game, B, Action::StartNextRound);
    assert_eq!(game.view().round, 2);
    assert_eq!(game.view().phase, PhaseView::FlipToStart);
    assert_eq!(card_total(&game), DECK_SIZE);
    for p in [A, B] {
        play(&mut game, p, Action::FlipToStart { row: 0, col: 0 });
        play(&mut game, p, Action::FlipToStart { row: 1, col: 1 });
    }
    assert_eq!(game.current_player(), Some(A));
    assert_eq!(game.view().players[0].total, 25);
}

#[test]
fn finisher_doubles_when_someone_scores_lower() {
    let b_grid = [[0, 0, 1, 1], [-1, -1, 1, 1], [2, 2, -2, -2]];
    let (game, _) = a_goes_out(
        two_players().grid(1, b_grid),
        Action::DiscardAndFlip { row: 0, col: 0 },
    );
    let result = game.view().last_round.unwrap();
    assert_eq!(result.raw, vec![25, 2]);
    assert!(result.doubled);
    assert_eq!(result.scored, vec![50, 2]);
}

#[test]
fn finisher_doubles_on_a_tie() {
    let b_grid = [[5, 6, 7, 1], [0, 0, 0, 1], [2, 3, 0, 0]];
    let (game, _) = a_goes_out(
        two_players().grid(1, b_grid),
        Action::DiscardAndFlip { row: 0, col: 0 },
    );
    let result = game.view().last_round.unwrap();
    assert_eq!(result.raw, vec![25, 25]);
    assert_eq!(result.scored, vec![50, 25]);
}

#[test]
fn finisher_with_a_negative_score_is_never_doubled() {
    let a_grid = [[-2, -1, 0, 0], [-2, -1, 0, 0], [-1, 1, 1, -2]];
    let b_grid = [[-2, -2, -1, -1], [-1, -1, -1, -1], [0, 0, 0, 1]];
    let mut game = two_players()
        .grid(0, a_grid)
        .grid(1, b_grid)
        .face_up_except(0, &[(2, 3)])
        .draws(&[6, 12])
        .start_with(A)
        .build()
        .unwrap();
    play(&mut game, A, Action::DrawFromDeck);
    play(&mut game, A, Action::DiscardAndFlip { row: 2, col: 3 });
    play(&mut game, B, Action::DrawFromDeck);
    play(&mut game, B, Action::DiscardAndFlip { row: 0, col: 0 });

    let result = game.view().last_round.unwrap();
    assert_eq!(result.raw, vec![-7, -9]);
    assert!(!result.doubled);
    assert_eq!(result.scored, vec![-7, -9]);
}

#[test]
fn penalty_can_be_turned_off() {
    let b_grid = [[0, 0, 1, 1], [-1, -1, 1, 1], [2, 2, -2, -2]];
    let rules = Rules {
        finisher_penalty: false,
        ..Rules::default()
    };
    let (game, _) = a_goes_out(
        two_players().rules(rules).grid(1, b_grid),
        Action::DiscardAndFlip { row: 0, col: 0 },
    );
    assert_eq!(game.view().last_round.unwrap().scored, vec![25, 2]);
}

#[test]
fn matching_column_clears_mid_round_into_the_discard() {
    let mut game = two_players()
        .grid(0, [[7, 1, 2, 3], [7, 4, 5, 6], [3, 8, 9, 10]])
        .face_up(0, &[(0, 0), (1, 0)])
        .discard_top(11)
        .draws(&[7])
        .start_with(A)
        .build()
        .unwrap();

    play(&mut game, A, Action::DrawFromDeck);
    let events = play(&mut game, A, Action::Swap { row: 2, col: 0 });
    assert_eq!(
        events,
        vec![
            Event::Swapped {
                player: A,
                row: 2,
                col: 0,
                placed: 7,
                discarded: 3
            },
            Event::ColumnCleared {
                player: A,
                col: 0,
                value: 7
            },
            Event::TurnStarted { player: B },
        ]
    );
    let view = game.view();
    assert!(view.players[0]
        .grid
        .iter()
        .all(|row| row[0] == CellView::Empty));
    assert_eq!(view.discard_top, Some(7));
    assert_eq!(view.discard_size, 5);
    assert_eq!(view.finisher, None);
    assert_eq!(card_total(&game), DECK_SIZE);
}

#[test]
fn columns_are_cleared_after_the_final_reveal() {
    let b_grid = [[4, 6, 7, 1], [4, 6, 8, 1], [4, 3, 9, 2]];
    let (game, events) = a_goes_out(
        two_players().grid(1, b_grid),
        Action::DiscardAndFlip { row: 0, col: 1 },
    );
    assert!(events.contains(&Event::ColumnCleared {
        player: B,
        col: 0,
        value: 4
    }));
    let view = game.view();
    assert!(view.players[1]
        .grid
        .iter()
        .all(|row| row[0] == CellView::Empty));
    assert_eq!(view.last_round.unwrap().raw[1], 43);
}

#[test]
fn clearing_can_be_turned_off() {
    let b_grid = [[4, 6, 7, 1], [4, 6, 8, 1], [4, 3, 9, 2]];
    let rules = Rules {
        clear_columns: false,
        ..Rules::default()
    };
    let (game, events) = a_goes_out(
        two_players().rules(rules).grid(1, b_grid),
        Action::DiscardAndFlip { row: 0, col: 1 },
    );
    assert!(!events
        .iter()
        .any(|e| matches!(e, Event::ColumnCleared { .. })));
    assert_eq!(game.view().last_round.unwrap().raw[1], 55);
}

#[test]
fn empty_deck_reshuffles_the_discard_under_its_top_card() {
    let mut game = two_players()
        .draws(&[5])
        .deck_exactly()
        .start_with(A)
        .build()
        .unwrap();
    assert_eq!(game.view().deck_size, 1);
    assert_eq!(card_total(&game), DECK_SIZE);

    play(&mut game, A, Action::DrawFromDeck);
    play(&mut game, A, Action::DiscardAndFlip { row: 0, col: 0 });
    let view = game.view();
    assert_eq!((view.deck_size, view.discard_top), (0, Some(5)));
    let discard_before = view.discard_size;

    let events = play(&mut game, B, Action::DrawFromDeck);
    assert_eq!(
        events[0],
        Event::DeckReshuffled {
            size: discard_before - 1
        }
    );
    let view = game.view();
    assert_eq!(view.discard_size, 1);
    assert_eq!(view.discard_top, Some(5));
    assert_eq!(view.deck_size, discard_before - 2);
    assert_eq!(card_total(&game), DECK_SIZE);
}

#[test]
fn a_card_taken_from_the_discard_must_be_swapped_in() {
    let mut game = two_players().discard_top(-2).start_with(A).build().unwrap();
    play(&mut game, A, Action::TakeDiscard);
    assert_eq!(game.view().discard_size, 0);
    reject(
        &mut game,
        A,
        Action::DiscardAndFlip { row: 0, col: 0 },
        RuleError::MustSwapDiscardTake,
    );

    let events = play(&mut game, A, Action::Swap { row: 1, col: 2 });
    let Event::Swapped {
        placed: -2,
        discarded,
        ..
    } = events[0]
    else {
        panic!("unexpected {events:?}");
    };
    // The face-down card that was swapped out lands face up on the discard.
    assert_eq!(game.view().discard_top, Some(discarded));
    assert_eq!(
        game.view().players[0].grid[1][2],
        CellView::Revealed { value: -2 }
    );
}

#[test]
fn rejected_actions_leave_the_game_untouched() {
    let mut game = two_players()
        .grid(0, [[7, 1, 2, 3], [7, 4, 5, 6], [3, 8, 9, 10]])
        .face_up(0, &[(0, 0), (1, 0), (0, 1)])
        .draws(&[7, 2])
        .start_with(A)
        .build()
        .unwrap();

    reject(&mut game, B, Action::DrawFromDeck, RuleError::NotYourTurn);
    reject(
        &mut game,
        A,
        Action::Swap { row: 0, col: 0 },
        RuleError::MustDrawFirst,
    );
    reject(&mut game, A, Action::StartNextRound, RuleError::WrongPhase);
    reject(
        &mut game,
        A,
        Action::FlipToStart { row: 2, col: 2 },
        RuleError::WrongPhase,
    );
    reject(
        &mut game,
        PlayerId(7),
        Action::DrawFromDeck,
        RuleError::UnknownPlayer {
            player: PlayerId(7),
        },
    );

    play(&mut game, A, Action::DrawFromDeck);
    reject(
        &mut game,
        A,
        Action::DrawFromDeck,
        RuleError::AlreadyHolding,
    );
    reject(&mut game, A, Action::TakeDiscard, RuleError::AlreadyHolding);
    reject(
        &mut game,
        A,
        Action::Swap { row: 3, col: 0 },
        RuleError::OutOfBounds { row: 3, col: 0 },
    );
    reject(
        &mut game,
        A,
        Action::DiscardAndFlip { row: 0, col: 1 },
        RuleError::AlreadyFaceUp,
    );

    play(&mut game, A, Action::Swap { row: 2, col: 0 });
    play(&mut game, B, Action::DrawFromDeck);
    play(&mut game, B, Action::DiscardAndFlip { row: 0, col: 0 });
    play(&mut game, A, Action::DrawFromDeck);
    reject(
        &mut game,
        A,
        Action::Swap { row: 1, col: 0 },
        RuleError::EmptySlot,
    );
    reject(
        &mut game,
        A,
        Action::DiscardAndFlip { row: 1, col: 0 },
        RuleError::EmptySlot,
    );
}

#[test]
fn match_ends_when_a_total_reaches_the_target_and_lowest_wins() {
    let b_grid = [[5, 6, 7, 1], [5, 6, 8, 1], [9, 3, 4, 2]];
    let (mut game, events) = a_goes_out(
        two_players().grid(1, b_grid).totals(&[80, 30]),
        Action::Swap { row: 0, col: 0 },
    );
    assert_eq!(events.last(), Some(&Event::MatchEnded { winners: vec![B] }));
    let view = game.view();
    assert_eq!(view.phase, PhaseView::MatchOver);
    assert_eq!(view.last_round.unwrap().totals, vec![105, 94]);
    assert_eq!(view.winners, vec![B]);
    assert!(game.is_over());
    assert!(game.legal_actions().is_empty());
    reject(&mut game, A, Action::StartNextRound, RuleError::WrongPhase);
}

#[test]
fn tied_lowest_totals_share_the_win() {
    let b_grid = [[5, 6, 7, 1], [5, 6, 8, 1], [9, 3, 4, 2]];
    let (game, _) = a_goes_out(
        two_players().grid(1, b_grid).totals(&[80, 41]),
        Action::Swap { row: 0, col: 0 },
    );
    assert_eq!(game.view().winners, vec![A, B]);
}

#[test]
fn round_one_starts_with_the_highest_two_cards_ties_to_the_lower_seat() {
    let build = |b_grid: Grid| {
        GameBuilder::new(["Ada", "Ben", "Cy"])
            .grid(0, [[5, 1, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]])
            .grid(1, b_grid)
            .grid(2, [[1, 1, 2, 2], [3, 3, 4, 4], [5, 5, 6, 6]])
            .build()
            .unwrap()
    };
    let flip_all = |game: &mut Game| {
        // Flipping two isn't turn-based: anyone can go in any order.
        for p in [PlayerId(2), B, A] {
            play(game, p, Action::FlipToStart { row: 0, col: 0 });
            if p == B {
                reject(game, A, Action::DrawFromDeck, RuleError::WrongPhase);
            }
            let events = play(game, p, Action::FlipToStart { row: 0, col: 1 });
            if p != A {
                assert_eq!(events.len(), 1);
            }
        }
    };

    let mut tie = build([[3, 3, 8, 8], [8, 8, 9, 9], [9, 9, 10, 10]]);
    flip_all(&mut tie);
    assert_eq!(tie.current_player(), Some(A));
    reject(
        &mut tie,
        A,
        Action::FlipToStart { row: 1, col: 1 },
        RuleError::WrongPhase,
    );

    let mut higher = build([[4, 3, 8, 8], [8, 8, 9, 9], [9, 9, 10, 10]]);
    flip_all(&mut higher);
    assert_eq!(higher.current_player(), Some(B));
}

#[test]
fn only_two_cards_can_be_flipped_to_start() {
    let mut game = Game::new(vec!["Ada".into(), "Ben".into()], Rules::default(), 7).unwrap();
    play(&mut game, A, Action::FlipToStart { row: 0, col: 0 });
    reject(
        &mut game,
        A,
        Action::FlipToStart { row: 0, col: 0 },
        RuleError::AlreadyFaceUp,
    );
    play(&mut game, A, Action::FlipToStart { row: 2, col: 3 });
    reject(
        &mut game,
        A,
        Action::FlipToStart { row: 1, col: 1 },
        RuleError::AlreadyFlippedTwo,
    );
    reject(&mut game, A, Action::DrawFromDeck, RuleError::WrongPhase);
}

#[test]
fn a_game_needs_two_to_eight_players_and_a_positive_target() {
    let names = |n: usize| (0..n).map(|i| format!("P{i}")).collect::<Vec<_>>();
    assert_eq!(
        Game::new(names(1), Rules::default(), 1).unwrap_err(),
        SetupError::PlayerCount { count: 1 }
    );
    assert_eq!(
        Game::new(names(9), Rules::default(), 1).unwrap_err(),
        SetupError::PlayerCount { count: 9 }
    );
    let full = Game::new(names(8), Rules::default(), 1).unwrap();
    assert_eq!(card_total(&full), DECK_SIZE);
    assert_eq!(full.view().deck_size, DECK_SIZE - 8 * 12 - 1);
    assert_eq!(
        Game::new(
            names(2),
            Rules {
                target_score: 0,
                ..Rules::default()
            },
            1
        )
        .unwrap_err(),
        SetupError::TargetScore
    );
}

#[test]
fn builder_refuses_cards_the_deck_does_not_have() {
    let err = two_players()
        .grid(0, [[-2, -2, -2, -2], [-2, -2, 0, 0], [0, 0, 0, 0]])
        .build()
        .unwrap_err();
    assert_eq!(err, SetupError::CardUnavailable { value: -2 });
}

#[test]
fn the_same_seed_and_actions_replay_the_same_game() {
    let run = |game: &mut Game, steps: usize| {
        for _ in 0..steps {
            let Some(&(player, action)) = game.legal_actions().last() else {
                break;
            };
            play(game, player, action);
        }
    };
    let new = || {
        Game::new(
            vec!["Ada".into(), "Ben".into(), "Cy".into()],
            Rules::default(),
            42,
        )
        .unwrap()
    };

    let mut first = new();
    let mut second = new();
    run(&mut first, 150);
    run(&mut second, 150);
    assert_eq!(snapshot(&first), snapshot(&second));

    // A saved game picks up exactly where it left off.
    let mut restored: Game = serde_json::from_str(&snapshot(&first)).unwrap();
    run(&mut first, 150);
    run(&mut restored, 150);
    assert_eq!(snapshot(&first), snapshot(&restored));

    let other = Game::new(
        vec!["Ada".into(), "Ben".into(), "Cy".into()],
        Rules::default(),
        43,
    )
    .unwrap();
    assert_ne!(snapshot(&new()), snapshot(&other));
}

#[test]
fn view_and_actions_serialize_for_the_frontend() {
    let game = two_players().discard_top(3).start_with(A).build().unwrap();
    let view = serde_json::to_value(game.view()).unwrap();
    assert_eq!(view["phase"]["phase"], "turn");
    assert_eq!(view["discard_top"], 3);
    assert_eq!(view["players"][0]["grid"][0][0]["kind"], "hidden");

    let action: Action = serde_json::from_str(r#"{"type":"swap","row":1,"col":2}"#).unwrap();
    assert_eq!(action, Action::Swap { row: 1, col: 2 });
    let err = serde_json::to_value(RuleError::OutOfBounds { row: 3, col: 0 }).unwrap();
    assert_eq!(err["code"], "out_of_bounds");
}

#[test]
fn ending_mid_turn_scores_the_round_without_penalty_and_keeps_every_card() {
    let mut game = two_players()
        .grid(0, A_ALMOST_DONE)
        .face_up_except(0, &[(2, 3)])
        .grid(1, [[12, 12, 11, 11], [10, 10, 9, 9], [8, 8, 7, 7]])
        .totals(&[40, 10])
        .draws(&[6])
        .start_with(A)
        .build()
        .unwrap();
    play(&mut game, A, Action::DrawFromDeck);

    // B may stop the match even though it's A's turn and A is holding a card.
    let events = play(&mut game, B, Action::EndMatch);
    assert_eq!(card_total(&game), DECK_SIZE, "the held card went missing");

    let view = game.view();
    assert_eq!(view.phase, PhaseView::MatchOver);
    assert!(view.ended_early && game.ended_early());
    let result = view.last_round.expect("the round in progress is scored");
    assert_eq!(result.finisher, None);
    assert!(!result.doubled);
    assert_eq!(result.raw, vec![25, 114]);
    assert_eq!(result.totals, vec![65, 124]);
    assert_eq!(view.winners, vec![A]);
    assert!(matches!(events.last(), Some(Event::MatchEnded { winners }) if winners == &vec![A]));
}

#[test]
fn ending_between_rounds_does_not_score_anything_new() {
    let (mut game, _) = a_goes_out(two_players(), Action::Swap { row: 0, col: 0 });
    let totals = game.view().last_round.unwrap().totals;
    let events = play(&mut game, A, Action::EndMatch);
    assert!(!events.iter().any(|e| matches!(e, Event::RoundEnded { .. })));
    let view = game.view();
    assert_eq!(
        view.players.iter().map(|p| p.total).collect::<Vec<_>>(),
        totals
    );
    let lowest = *totals.iter().min().unwrap();
    assert!(view.winners.iter().all(|w| totals[w.0] == lowest));
}

#[test]
fn ending_before_anyone_flips_skips_the_unplayed_round() {
    let mut game = Game::new(vec!["A".into(), "B".into()], Rules::default(), 9).unwrap();
    let events = play(&mut game, A, Action::EndMatch);
    assert!(!events.iter().any(|e| matches!(e, Event::RoundEnded { .. })));
    assert_eq!(game.view().winners, vec![A, B]);
    reject(&mut game, A, Action::EndMatch, RuleError::WrongPhase);
}

#[test]
fn end_match_is_never_offered_to_bots() {
    let game = Game::new(vec!["A".into(), "B".into()], Rules::default(), 3).unwrap();
    assert!(game
        .legal_actions()
        .iter()
        .all(|(_, a)| *a != Action::EndMatch));
}

#[test]
fn shuffled_seating_is_a_seeded_permutation() {
    let names: Vec<String> = ["Ana", "Ben", "Cy", "Dee", "Eli", "Flo"]
        .map(String::from)
        .to_vec();
    let order = |seed| {
        Game::new_shuffled(names.clone(), Rules::default(), seed)
            .unwrap()
            .view()
            .players
            .into_iter()
            .map(|p| p.name)
            .collect::<Vec<_>>()
    };
    assert_eq!(order(1), order(1));
    let mut sorted = order(1);
    sorted.sort();
    assert_eq!(sorted, names);
    assert!(
        (0..20).any(|seed| order(seed) != names),
        "seating never changed"
    );
    let plain = Game::new(names.clone(), Rules::default(), 1).unwrap();
    assert_eq!(
        plain
            .view()
            .players
            .into_iter()
            .map(|p| p.name)
            .collect::<Vec<_>>(),
        names
    );
}

#[test]
fn builder_reports_bad_arguments_instead_of_panicking() {
    assert_eq!(
        two_players().face_up(0, &[(5, 5)]).build().unwrap_err(),
        SetupError::OutOfBounds { row: 5, col: 5 }
    );
    assert_eq!(
        two_players().grid(4, A_ALMOST_DONE).build().unwrap_err(),
        SetupError::UnknownPlayer {
            player: PlayerId(4)
        }
    );
}

#[test]
fn every_game_the_engine_makes_passes_validation() {
    let mut game = Game::new_shuffled(
        vec!["A".into(), "B".into(), "C".into()],
        Rules::default(),
        5,
    )
    .unwrap();
    for step in 0..400 {
        game.validate()
            .unwrap_or_else(|e| panic!("step {step}: {e}"));
        let Some(&(p, a)) = game.legal_actions().first() else {
            break;
        };
        play(&mut game, p, a);
    }
}

#[test]
fn partial_rules_fill_in_defaults() {
    let rules: Rules = serde_json::from_str(r#"{"target_score": 50}"#).unwrap();
    assert_eq!(
        rules,
        Rules {
            target_score: 50,
            ..Rules::default()
        }
    );
}

#[test]
fn round_one_still_opens_with_flips_when_later_rounds_skip_them() {
    let rules = Rules {
        flip_every_round: false,
        ..Rules::default()
    };
    let game = Game::new(vec!["Ada".into(), "Ben".into()], rules, 3).unwrap();
    assert_eq!(game.view().round, 1);
    assert_eq!(game.view().phase, PhaseView::FlipToStart);
    assert_eq!(game.current_player(), None);
}

#[test]
fn later_rounds_can_skip_the_opening_flips() {
    let rules = Rules {
        flip_every_round: false,
        ..Rules::default()
    };
    let b_grid = [[5, 6, 7, 1], [5, 6, 8, 1], [9, 3, 4, 2]];
    let (mut game, _) = a_goes_out(
        two_players().rules(rules).grid(1, b_grid),
        Action::Swap { row: 0, col: 0 },
    );

    // A went out, so A starts round two at once, with every card still face down.
    let events = play(&mut game, B, Action::StartNextRound);
    assert_eq!(
        events,
        vec![
            Event::RoundStarted { round: 2 },
            Event::FirstPlayerChosen { player: A },
            Event::TurnStarted { player: A },
        ]
    );
    assert_eq!(game.current_player(), Some(A));
    assert!(game.view().players.iter().all(|p| p
        .grid
        .iter()
        .flatten()
        .all(|c| *c == CellView::Hidden)));
    reject(
        &mut game,
        B,
        Action::FlipToStart { row: 0, col: 0 },
        RuleError::NotYourTurn,
    );
    reject(
        &mut game,
        A,
        Action::FlipToStart { row: 0, col: 0 },
        RuleError::WrongPhase,
    );
    play(&mut game, A, Action::DrawFromDeck);
    assert_eq!(card_total(&game), DECK_SIZE);
}

// ---- the move log and replays ----

#[test]
fn a_replay_walks_through_every_move_and_its_events() {
    let b_grid = [[5, 6, 7, 1], [5, 6, 8, 1], [9, 3, 4, 2]];
    let (mut game, b_events) = a_goes_out(
        two_players().grid(1, b_grid),
        Action::Swap { row: 0, col: 0 },
    );
    let replay = Replay::new(&game).expect("built games keep a log").unwrap();

    // A drew, discarded and flipped; B drew and swapped, ending the round.
    assert_eq!(replay.len(), 4);
    let last = replay.step(3).unwrap();
    assert_eq!(
        (last.player, last.action),
        (B, Action::Swap { row: 0, col: 0 })
    );
    assert_eq!(last.events, b_events);
    assert_eq!(replay.view_at(4), game.view());
    assert!(replay.step(4).is_none());
    assert_eq!(
        replay.view_at(99),
        game.view(),
        "frames past the end show the end"
    );

    play(&mut game, A, Action::StartNextRound);
    let replay = Replay::new(&game).unwrap().unwrap();
    assert_eq!(replay.rounds(), &[0, 5], "round two's deal is frame 5");
    assert_eq!(replay.view_at(5), game.view());
    assert_eq!(replay.view_at(5).round, 2);
}

#[test]
fn rejected_actions_stay_out_of_the_log() {
    let mut game = two_players().build().unwrap();
    play(&mut game, A, Action::FlipToStart { row: 0, col: 0 });
    reject(&mut game, A, Action::DrawFromDeck, RuleError::WrongPhase);
    let replay = Replay::new(&game).unwrap().unwrap();
    assert_eq!(replay.len(), 1);
    assert_eq!(game.move_count(), 1, "the frame now showing");
}

#[test]
fn a_seeded_match_replays_every_frame_exactly() {
    let names = vec!["Ada".to_string(), "Ben".to_string(), "Cy".to_string()];
    let mut game = Game::new(names, Rules::default(), 41).unwrap();
    let mut frames = vec![game.view()];
    let mut seed = 0;
    while !game.is_over() {
        let (player, action) = match game.current_player() {
            Some(p) => (p, game_bot(&game, p, &mut seed)),
            None => game.legal_actions()[0],
        };
        play(&mut game, player, action);
        frames.push(game.view());
        assert!(frames.len() < 20_000, "the match never ended");
    }

    // Through a save, as the app stores finished games.
    let saved: Game = serde_json::from_str(&snapshot(&game)).unwrap();
    saved.validate().unwrap();
    let replay = Replay::new(&saved).unwrap().unwrap();
    assert_eq!(replay.len() + 1, frames.len());
    for (frame, view) in frames.iter().enumerate() {
        assert_eq!(&replay.view_at(frame), view, "frame {frame}");
    }
    let rounds: Vec<u32> = replay
        .rounds()
        .iter()
        .map(|&f| replay.view_at(f).round)
        .collect();
    assert_eq!(rounds, (1..=game.view().round).collect::<Vec<_>>());
}

#[test]
fn a_game_ended_early_replays_to_its_end_from_any_point() {
    let ended_at = |setup: &dyn Fn(&mut Game)| {
        let mut game = two_players().build().unwrap();
        setup(&mut game);
        play(&mut game, A, Action::EndMatch);
        assert!(game.view().ended_early);
        // Through a save, as the app stores finished games.
        let saved: Game = serde_json::from_str(&snapshot(&game)).unwrap();
        let replay = Replay::new(&saved).unwrap().unwrap();
        let last = replay.step(replay.len() - 1).unwrap();
        assert_eq!(last.action, Action::EndMatch);
        assert_eq!(replay.view_at(replay.len()), game.view());
    };
    // Before anyone has flipped.
    ended_at(&|_| {});
    // Mid-turn, holding a drawn card.
    ended_at(&|game| {
        for p in [A, B] {
            play(game, p, Action::FlipToStart { row: 0, col: 0 });
            play(game, p, Action::FlipToStart { row: 1, col: 0 });
        }
        let first = game.current_player().unwrap();
        play(game, first, Action::DrawFromDeck);
    });
    // Between rounds.
    ended_at(&|game| {
        let b_grid = [[5, 6, 7, 1], [5, 6, 8, 1], [9, 3, 4, 2]];
        let (done, _) = a_goes_out(
            two_players().grid(1, b_grid),
            Action::Swap { row: 0, col: 0 },
        );
        *game = done;
    });
}

/// An Intermediate bot's move for `player`, with a fresh seed each time so the match is varied.
fn game_bot(game: &Game, player: PlayerId, seed: &mut u64) -> Action {
    *seed += 1;
    let mut rng = rand_chacha::ChaCha8Rng::seed_from_u64(*seed);
    strato::decide(
        &game.view(),
        player,
        strato::Difficulty::Intermediate,
        &mut rng,
    )
    .expect("a bot always has a move on its turn")
    .action
}

fn saved_json(game: &Game) -> serde_json::Value {
    serde_json::from_str(&snapshot(game)).unwrap()
}

#[test]
fn games_saved_before_logs_existed_still_load_without_a_replay() {
    let game = two_players().build().unwrap();
    let mut json = saved_json(&game);
    json.as_object_mut().unwrap().remove("record");
    let old: Game = serde_json::from_value(json).unwrap();
    old.validate().unwrap();
    assert!(Replay::new(&old).is_none());
}

#[test]
fn a_damaged_log_is_refused() {
    let mut game = two_players().build().unwrap();
    play(&mut game, A, Action::FlipToStart { row: 0, col: 0 });

    // A move that can't have happened: B swapping during the opening flips.
    let mut json = saved_json(&game);
    json["record"]["moves"][0] = serde_json::json!("1s00");
    let tampered: Game = serde_json::from_value(json).unwrap();
    assert!(matches!(
        Replay::new(&tampered),
        Some(Err(SetupError::CorruptSave { .. }))
    ));

    // Garbage in the log doesn't even parse.
    let mut json = saved_json(&game);
    json["record"]["moves"][0] = serde_json::json!("swap!");
    assert!(serde_json::from_value::<Game>(json).is_err());

    // A log for a different table size is refused on load.
    let mut json = saved_json(&game);
    json["record"]["start"]["players"]
        .as_array_mut()
        .unwrap()
        .pop();
    let tampered: Game = serde_json::from_value(json).unwrap();
    assert!(tampered.validate().is_err());
}
