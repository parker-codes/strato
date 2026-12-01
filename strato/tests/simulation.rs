//! Bots play thousands of seeded matches while every invariant is checked after every action.

use rand::seq::SliceRandom;
use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;
use strato::{
    Action, CellView, Event, Game, GameView, PhaseView, PlayerId, RoundResult, Rules, Source, COLS,
    DECK_SIZE, ROWS,
};

const MAX_ACTIONS_PER_MATCH: usize = 50_000;
const MATCHES_PER_SEAT_COUNT: u64 = 143;

#[derive(Default, Debug)]
struct Coverage {
    rounds: usize,
    reshuffles: usize,
    clears: usize,
    doubled: usize,
    shared_wins: usize,
}

#[derive(Clone, Copy, Debug)]
enum Bot {
    Random,
    Greedy,
}

fn cards_in_play(view: &GameView) -> usize {
    let in_grids = view
        .players
        .iter()
        .flat_map(|p| p.grid.iter().flatten())
        .filter(|c| **c != CellView::Empty)
        .count();
    let held = matches!(view.phase, PhaseView::Turn { held: Some(_), .. }) as usize;
    view.deck_size + view.discard_size + in_grids + held
}

fn check_invariants(game: &Game, legal: &[(PlayerId, Action)]) {
    let view = game.view();
    assert_eq!(
        cards_in_play(&view),
        DECK_SIZE,
        "cards leaked or duplicated"
    );
    match view.phase {
        PhaseView::Turn { player, .. } => {
            assert_eq!(game.current_player(), Some(player));
            assert!(!legal.is_empty(), "a turn with no legal move");
            assert!(
                legal.iter().all(|(p, _)| *p == player),
                "someone else could act on {player}'s turn"
            );
        }
        PhaseView::FlipToStart => {
            assert_eq!(game.current_player(), None);
            for (p, _) in legal {
                let flipped = view.players[p.0]
                    .grid
                    .iter()
                    .flatten()
                    .filter(|c| matches!(c, CellView::Revealed { .. }))
                    .count();
                assert!(flipped < 2);
            }
        }
        PhaseView::RoundOver => assert_eq!(game.current_player(), None),
        PhaseView::MatchOver => assert!(legal.is_empty()),
    }
}

fn check_round(view: &GameView, result: &RoundResult, totals_before: &[i32]) {
    let rules = view.rules;
    for (idx, player) in view.players.iter().enumerate() {
        let mut sum = 0;
        for cell in player.grid.iter().flatten() {
            match cell {
                CellView::Revealed { value } => sum += i32::from(*value),
                CellView::Empty => {}
                CellView::Hidden => panic!("hidden card after the round ended"),
            }
        }
        assert_eq!(sum, result.raw[idx], "score doesn't match the grid");
        if rules.clear_columns {
            let survived = (0..COLS).any(|col| {
                let first = player.grid[0][col];
                first != CellView::Empty && player.grid.iter().all(|row| row[col] == first)
            });
            assert!(!survived, "a matching column survived the round");
        }
    }
    let f = result.finisher.expect("matches here end by going out").0;
    let should_double = rules.finisher_penalty
        && result.raw[f] > 0
        && result
            .raw
            .iter()
            .enumerate()
            .any(|(i, &s)| i != f && s <= result.raw[f]);
    assert_eq!(result.doubled, should_double);
    for idx in 0..result.raw.len() {
        let expected = if idx == f && should_double {
            result.raw[idx] * 2
        } else {
            result.raw[idx]
        };
        assert_eq!(result.scored[idx], expected);
        assert_eq!(result.totals[idx], totals_before[idx] + expected);
    }
}

fn greedy(view: &GameView, legal: &[(PlayerId, Action)]) -> (PlayerId, Action) {
    let PhaseView::Turn { player, held } = view.phase else {
        return legal[0];
    };
    let grid = &view.players[player.0].grid;
    let spots = || (0..ROWS).flat_map(|r| (0..COLS).map(move |c| (r, c)));
    let highest_up = spots()
        .filter_map(|(r, c)| match grid[r][c] {
            CellView::Revealed { value } => Some((value, r, c)),
            _ => None,
        })
        .max();
    let first_hidden = spots().find(|&(r, c)| grid[r][c] == CellView::Hidden);

    let action = match held {
        None => match view.discard_top {
            Some(top) if top <= 3 => Action::TakeDiscard,
            _ => Action::DrawFromDeck,
        },
        Some(held) => match (highest_up, first_hidden) {
            (Some((value, row, col)), _) if value > held.value => Action::Swap { row, col },
            (_, Some((row, col))) if held.value <= 4 => Action::Swap { row, col },
            (_, Some((row, col))) if held.from == Source::Deck => {
                Action::DiscardAndFlip { row, col }
            }
            (_, Some((row, col))) => Action::Swap { row, col },
            (Some((_, row, col)), None) => Action::Swap { row, col },
            (None, None) => unreachable!("an empty grid already ended the round"),
        },
    };
    if legal.contains(&(player, action)) {
        (player, action)
    } else {
        legal[0]
    }
}

/// Picks a move the engine must reject: wrong player, wrong phase, or a bad spot.
fn illegal_move(
    rng: &mut ChaCha8Rng,
    game: &Game,
    legal: &[(PlayerId, Action)],
) -> Option<(PlayerId, Action)> {
    let seats = game.player_count();
    for _ in 0..8 {
        let player = PlayerId(rng.gen_range(0..seats + 1));
        let row = rng.gen_range(0..ROWS + 1);
        let col = rng.gen_range(0..COLS + 1);
        let action = *[
            Action::FlipToStart { row, col },
            Action::DrawFromDeck,
            Action::TakeDiscard,
            Action::Swap { row, col },
            Action::DiscardAndFlip { row, col },
            Action::StartNextRound,
        ]
        .choose(rng)
        .unwrap();
        if !legal.contains(&(player, action)) {
            return Some((player, action));
        }
    }
    None
}

fn play_match(seats: usize, seed: u64, bot: Bot, probe_illegal: bool, cov: &mut Coverage) {
    let names = (0..seats).map(|i| format!("Bot {i}")).collect();
    let rules = Rules {
        clear_columns: !seed.is_multiple_of(7),
        finisher_penalty: !seed.is_multiple_of(5),
        deck: if seed.is_multiple_of(3) {
            strato::DeckKind::Uniform
        } else {
            strato::DeckKind::Classic
        },
        ..Rules::default()
    };
    let mut game = Game::new(names, rules, seed).unwrap();
    let mut rng = ChaCha8Rng::seed_from_u64(seed.wrapping_mul(31).wrapping_add(seats as u64));
    let mut totals = vec![0; seats];
    let mut rounds = 0;

    for _ in 0..MAX_ACTIONS_PER_MATCH {
        let legal = game.legal_actions();
        check_invariants(&game, &legal);
        if game.is_over() {
            let view = game.view();
            assert!(view.players.iter().any(|p| p.total >= rules.target_score));
            let lowest = view.players.iter().map(|p| p.total).min().unwrap();
            let expected: Vec<_> = view
                .players
                .iter()
                .filter(|p| p.total == lowest)
                .map(|p| p.id)
                .collect();
            assert_eq!(view.winners, expected);
            assert!(rounds >= 1);
            cov.shared_wins += (view.winners.len() > 1) as usize;
            return;
        }

        if probe_illegal {
            if let Some((player, action)) = illegal_move(&mut rng, &game, &legal) {
                let before = serde_json::to_string(&game).unwrap();
                assert!(
                    game.apply(player, action).is_err(),
                    "{player} {action:?} should be illegal"
                );
                assert_eq!(serde_json::to_string(&game).unwrap(), before);
            }
        }

        let (player, action) = match bot {
            Bot::Random => *legal.choose(&mut rng).unwrap(),
            Bot::Greedy => greedy(&game.view(), &legal),
        };
        let events = game
            .apply(player, action)
            .unwrap_or_else(|e| panic!("legal {player} {action:?} rejected: {e}"));

        for event in &events {
            match event {
                Event::RoundEnded { result } => {
                    check_round(&game.view(), result, &totals);
                    totals = result.totals.clone();
                    rounds += 1;
                    cov.rounds += 1;
                    cov.doubled += result.doubled as usize;
                }
                Event::DeckReshuffled { .. } => cov.reshuffles += 1,
                Event::ColumnCleared { .. } => cov.clears += 1,
                _ => {}
            }
        }
    }
    panic!("{seats}-player {bot:?} match {seed} didn't finish in {MAX_ACTIONS_PER_MATCH} actions");
}

fn play_many(bot: Bot, seed_base: u64) -> Coverage {
    let mut cov = Coverage::default();
    for seats in 2..=8 {
        for seed in 0..MATCHES_PER_SEAT_COUNT {
            play_match(seats, seed_base + seed, bot, seed < 10, &mut cov);
        }
    }
    // Guards against the bots quietly never reaching the interesting rules.
    assert!(
        cov.rounds > 0 && cov.reshuffles > 0 && cov.clears > 0 && cov.doubled > 0,
        "{cov:?}"
    );
    cov
}

#[test]
fn random_bots_finish_every_match_cleanly() {
    let cov = play_many(Bot::Random, 0);
    eprintln!("random: {cov:?}");
}

#[test]
fn greedy_bots_finish_every_match_cleanly() {
    let cov = play_many(Bot::Greedy, 10_000);
    eprintln!("greedy: {cov:?}");
}

/// Every seat is dealt from the same shuffled deck, so no seat should get better cards on average.
#[test]
fn deals_favour_no_seat() {
    const GAMES: u64 = 20_000;
    let names = ["A", "B", "C", "D"];
    let mut sums = [0i64; 4];
    let mut low = [0u64; 4]; // cards at 0 or below
    for seed in 0..GAMES {
        let game = Game::new(
            names.iter().map(|s| s.to_string()).collect(),
            Rules::default(),
            seed,
        )
        .unwrap();
        // Face-down values aren't in the public view, so read them from the save.
        let save: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&game).unwrap()).unwrap();
        for (seat, player) in save["players"].as_array().unwrap().iter().enumerate() {
            let mut values = Vec::new();
            card_values(&player["spread"], &mut values);
            assert_eq!(values.len(), 12);
            for value in values {
                sums[seat] += value;
                low[seat] += (value <= 0) as u64;
            }
        }
    }
    // Classic deck: 760 points over 150 cards, 30 of them at 0 or below.
    let expected_sum = 12.0 * 760.0 / 150.0;
    let expected_low = 12.0 * 30.0 / 150.0;
    for seat in 0..4 {
        let mean_sum = sums[seat] as f64 / GAMES as f64;
        let mean_low = low[seat] as f64 / GAMES as f64;
        assert!(
            (mean_sum - expected_sum).abs() < 0.5,
            "seat {seat}: mean grid {mean_sum:.2}, expected {expected_sum:.2}"
        );
        assert!(
            (mean_low - expected_low).abs() < 0.05,
            "seat {seat}: {mean_low:.3} low cards, expected {expected_low:.3}"
        );
    }
}

fn card_values(node: &serde_json::Value, out: &mut Vec<i64>) {
    match node {
        serde_json::Value::Object(map) => {
            if let Some(v) = map.get("value").and_then(|v| v.as_i64()) {
                out.push(v);
            } else {
                map.values().for_each(|v| card_values(v, out));
            }
        }
        serde_json::Value::Array(items) => items.iter().for_each(|v| card_values(v, out)),
        _ => {}
    }
}
