//! Bots: every move legal, stronger levels beat weaker ones, mistakes at the advertised rate,
//! and the strategy handles hand-built situations sensibly.

use rand::seq::SliceRandom;
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;
use strato::{
    best_move, decide, Action, Difficulty, Game, GameBuilder, Grid, PhaseView, PlayerId, Rules,
    Seat,
};

#[derive(Clone, Copy, Debug)]
enum Brain {
    /// Any legal move, uniformly: the floor every bot must beat.
    Random,
    Bot(Difficulty),
}

#[derive(Default, Clone, Copy)]
struct Tally {
    decisions: usize,
    blunders: usize,
}

/// Plays one match to the end and returns it, recording each bot's decisions.
fn play(brains: &[Brain], rules: Rules, seed: u64, tally: &mut [Tally]) -> Game {
    let seats = (0..brains.len())
        .map(|i| Seat::human(format!("P{i}")))
        .collect();
    let mut game = Game::with_seats(seats, rules, seed, false).unwrap();
    let mut rng = ChaCha8Rng::seed_from_u64(seed ^ 0xB07);
    for _ in 0..60_000 {
        if game.is_over() {
            return game;
        }
        let view = game.view();
        let (player, action) = if view.phase == PhaseView::RoundOver {
            (PlayerId(0), Action::StartNextRound)
        } else {
            let legal = game.legal_actions();
            let me = legal[0].0;
            match brains[me.0] {
                Brain::Random => {
                    let mine: Vec<_> = legal.iter().filter(|(p, _)| *p == me).collect();
                    **mine.choose(&mut rng).unwrap()
                }
                Brain::Bot(difficulty) => {
                    let d = decide(&view, me, difficulty, &mut rng).unwrap_or_else(|| {
                        panic!("{difficulty:?} had no move in {:?}", view.phase)
                    });
                    assert!(
                        legal.contains(&(me, d.action)),
                        "{difficulty:?} chose illegal {:?} in {:?}",
                        d.action,
                        view.phase
                    );
                    tally[me.0].decisions += 1;
                    tally[me.0].blunders += d.blunder as usize;
                    (me, d.action)
                }
            }
        };
        game.apply(player, action).unwrap();
    }
    panic!("match {seed} with {brains:?} never ended");
}

/// Share of `a`'s wins over `matches` two-player games, alternating who sits first. Ties count half.
fn win_share(a: Brain, b: Brain, matches: u64) -> f64 {
    let mut points = 0.0;
    for seed in 0..matches {
        let (brains, a_seat) = if seed % 2 == 0 {
            ([a, b], 0)
        } else {
            ([b, a], 1)
        };
        let game = play(&brains, Rules::default(), seed, &mut [Tally::default(); 2]);
        let winners = game.view().winners;
        if winners.contains(&PlayerId(a_seat)) {
            points += 1.0 / winners.len() as f64;
        }
    }
    points / matches as f64
}

const NOVICE: Brain = Brain::Bot(Difficulty::Novice);
const INTERMEDIATE: Brain = Brain::Bot(Difficulty::Intermediate);
const MASTER: Brain = Brain::Bot(Difficulty::Master);

#[test]
fn every_bot_move_is_legal_in_mixed_games_of_every_size() {
    let levels = [NOVICE, INTERMEDIATE, MASTER, Brain::Random];
    for seed in 0..210u64 {
        let seats = 2 + (seed % 7) as usize;
        let brains: Vec<Brain> = (0..seats)
            .map(|i| levels[(seed as usize + i) % levels.len()])
            .collect();
        let rules = Rules {
            clear_columns: seed % 5 != 0,
            finisher_penalty: seed % 3 != 0,
            ..Rules::default()
        };
        play(&brains, rules, seed, &mut vec![Tally::default(); seats]);
    }
}

#[test]
#[ignore = "prints win rates; run with --ignored to re-measure thresholds"]
fn print_tournament() {
    for (a, b) in [
        (NOVICE, Brain::Random),
        (INTERMEDIATE, NOVICE),
        (MASTER, INTERMEDIATE),
        (MASTER, NOVICE),
    ] {
        println!("{a:?} vs {b:?}: {:.3}", win_share(a, b, 1000));
    }
}

#[test]
fn each_level_beats_the_one_below() {
    // Measured over 1,000 matches: 0.999, 0.943, 0.928. Thresholds leave room for strategy tweaks.
    assert!(
        win_share(NOVICE, Brain::Random, 300) > 0.9,
        "Novice vs random"
    );
    assert!(
        win_share(INTERMEDIATE, NOVICE, 300) > 0.75,
        "Intermediate vs Novice"
    );
    assert!(
        win_share(MASTER, INTERMEDIATE, 300) > 0.6,
        "Master vs Intermediate"
    );
}

#[test]
fn mistakes_happen_at_each_levels_rate() {
    let levels = [NOVICE, INTERMEDIATE, MASTER];
    let mut totals = [Tally::default(); 3];
    for seed in 0..120u64 {
        let mut tally = [Tally::default(); 3];
        play(&levels, Rules::default(), seed, &mut tally);
        for (total, t) in totals.iter_mut().zip(tally) {
            total.decisions += t.decisions;
            total.blunders += t.blunders;
        }
    }
    let rate = |t: Tally| t.blunders as f64 / t.decisions as f64;
    let novice = rate(totals[0]);
    let intermediate = rate(totals[1]);
    assert!(
        (0.21..0.29).contains(&novice),
        "Novice blunder rate {novice}"
    );
    assert!(
        (0.04..0.10).contains(&intermediate),
        "Intermediate blunder rate {intermediate}"
    );
    assert_eq!(totals[2].blunders, 0, "Master never blunders");
}

const A: PlayerId = PlayerId(0);

fn strategy(game: &Game, difficulty: Difficulty) -> Action {
    let mut rng = ChaCha8Rng::seed_from_u64(1);
    best_move(&game.view(), A, difficulty, &mut rng).expect("A has a move")
}

#[test]
fn bots_take_the_card_that_completes_a_column() {
    let grid: Grid = [[7, 1, 2, 3], [7, 1, 2, 3], [5, 1, 2, 3]];
    let mut game = GameBuilder::new(["A", "B"])
        .grid(0, grid)
        .face_up(0, &[(0, 0), (1, 0)])
        .discard_top(7)
        .start_with(A)
        .build()
        .unwrap();
    for level in [Difficulty::Intermediate, Difficulty::Master] {
        assert_eq!(strategy(&game, level), Action::TakeDiscard, "{level:?}");
    }
    game.apply(A, Action::TakeDiscard).unwrap();
    for level in [Difficulty::Intermediate, Difficulty::Master] {
        assert_eq!(
            strategy(&game, level),
            Action::Swap { row: 2, col: 0 },
            "{level:?}"
        );
    }
}

#[test]
fn bots_leave_a_high_discard_alone_and_grab_a_low_one() {
    let grid: Grid = [[1, 2, 3, 0], [1, 2, 3, 0], [1, 2, 3, 0]];
    let builder = || {
        GameBuilder::new(["A", "B"])
            .grid(0, grid)
            .face_up(0, &[(0, 0), (0, 1)])
            .start_with(A)
    };
    let high = builder().discard_top(12).build().unwrap();
    let low = builder().discard_top(-2).build().unwrap();
    for level in [
        Difficulty::Novice,
        Difficulty::Intermediate,
        Difficulty::Master,
    ] {
        assert_eq!(
            strategy(&high, level),
            Action::DrawFromDeck,
            "{level:?} took a 12"
        );
    }
    for level in [Difficulty::Intermediate, Difficulty::Master] {
        assert_eq!(
            strategy(&low, level),
            Action::TakeDiscard,
            "{level:?} passed on a -2"
        );
    }
}

#[test]
fn stronger_bots_will_not_go_out_into_a_doubled_score() {
    // A shows 45 with one card hidden; B shows 2 with two hidden, so going out now would likely double A.
    let mut game = GameBuilder::new(["A", "B"])
        .grid(0, [[4, 4, 4, 4], [5, 5, 5, 5], [3, 3, 3, 9]])
        .face_up_except(0, &[(2, 3)])
        .grid(1, [[0, 0, 0, 0], [0, 0, 0, 0], [1, 1, 2, 2]])
        .face_up_except(1, &[(2, 2), (2, 3)])
        .discard_top(10)
        .draws(&[-2])
        .start_with(A)
        .build()
        .unwrap();
    game.apply(A, Action::DrawFromDeck).unwrap();

    let goes_out = |a: Action| {
        matches!(
            a,
            Action::Swap { row: 2, col: 3 } | Action::DiscardAndFlip { row: 2, col: 3 }
        )
    };
    assert!(
        goes_out(strategy(&game, Difficulty::Novice)),
        "Novice is expected to fall for it"
    );
    for level in [Difficulty::Intermediate, Difficulty::Master] {
        let action = strategy(&game, level);
        assert!(!goes_out(action), "{level:?} went out with {action:?}");
        assert!(
            matches!(action, Action::Swap { .. }),
            "{level:?} should still use the -2"
        );
    }
}

#[test]
fn bot_seats_play_through_the_game_and_humans_are_left_alone() {
    let seats = vec![
        Seat::human("Ana"),
        Seat::bot("Robo", Difficulty::Master),
        Seat::bot("Tin", Difficulty::Novice),
    ];
    let mut game = Game::with_seats(seats, Rules::default(), 11, true).unwrap();
    let view = game.view();
    let robo = view.players.iter().find(|p| p.name == "Robo").unwrap();
    assert_eq!(
        robo.bot,
        Some(Difficulty::Master),
        "shuffling keeps a seat's bot"
    );
    let ana = view.players.iter().find(|p| p.name == "Ana").unwrap().id;
    assert_eq!(game.bot_action(ana, 1), None);

    // Bots flip their two cards; the human's flips are left to the human.
    for _ in 0..10 {
        let Some(bot) = game
            .view()
            .players
            .iter()
            .find_map(|p| game.bot_action(p.id, 3).map(|a| (p.id, a)))
        else {
            break;
        };
        game.apply(bot.0, bot.1).unwrap();
    }
    let view = game.view();
    for p in &view.players {
        let up = p
            .grid
            .iter()
            .flatten()
            .filter(|c| matches!(c, strato::CellView::Revealed { .. }))
            .count();
        assert_eq!(up, if p.bot.is_some() { 2 } else { 0 }, "{}", p.name);
    }
}

#[test]
fn stronger_bots_will_not_throw_away_a_bad_draw_to_go_out_into_a_doubled_score() {
    // Same table as above, but A draws a 12: discarding it and flipping the last card would end the round.
    let mut game = GameBuilder::new(["A", "B"])
        .grid(0, [[4, 4, 4, 4], [5, 5, 5, 5], [3, 3, 3, 9]])
        .face_up_except(0, &[(2, 3)])
        .grid(1, [[0, 0, 0, 0], [0, 0, 0, 0], [1, 1, 2, 2]])
        .face_up_except(1, &[(2, 2), (2, 3)])
        .discard_top(10)
        .draws(&[12])
        .start_with(A)
        .build()
        .unwrap();
    game.apply(A, Action::DrawFromDeck).unwrap();

    assert_eq!(
        strategy(&game, Difficulty::Novice),
        Action::DiscardAndFlip { row: 2, col: 3 },
        "Novice is expected to fall for it"
    );
    for level in [Difficulty::Intermediate, Difficulty::Master] {
        match strategy(&game, level) {
            Action::Swap { row, col } => assert_ne!((row, col), (2, 3), "{level:?} went out"),
            other => panic!("{level:?} should swap into a face-up card, not {other:?}"),
        }
    }
}

#[test]
fn a_seat_can_be_handed_to_a_bot_mid_turn_and_back() {
    let mut game = Game::with_seats(
        vec![Seat::human("Ana"), Seat::human("Ben")],
        Rules::default(),
        21,
        false,
    )
    .unwrap();
    // Ben leaves mid-game while holding a card; a bot finishes his turn without losing anything.
    for _ in 0..40 {
        if matches!(
            game.view().phase,
            PhaseView::Turn {
                player: PlayerId(1),
                held: Some(_)
            }
        ) {
            break;
        }
        let (p, a) = game.legal_actions()[0];
        game.apply(p, a).unwrap();
    }
    assert!(matches!(
        game.view().phase,
        PhaseView::Turn {
            player: PlayerId(1),
            held: Some(_)
        }
    ));
    let total = game.view().players[1].total;
    game.set_bot(PlayerId(1), Some(Difficulty::Intermediate))
        .unwrap();
    let action = game
        .bot_action(PlayerId(1), 5)
        .expect("the stand-in bot can move");
    game.apply(PlayerId(1), action).unwrap();
    assert_eq!(game.view().players[1].total, total);

    // Ben comes back: the seat is his again, and bots no longer move for it.
    game.set_bot(PlayerId(1), None).unwrap();
    assert_eq!(game.view().players[1].bot, None);
    assert_eq!(game.bot_action(PlayerId(1), 5), None);
    assert!(game.set_bot(PlayerId(9), None).is_err());
}
