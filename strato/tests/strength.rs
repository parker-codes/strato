//! How strong each bot level is, on a fixed scale: points per round at a three-seat table against
//! two frozen v1 Masters (the bots as they shipped before the 2026-12 strength pass).
//!
//! `cargo test --release -p strato --test strength -- --ignored --nocapture` prints the full table.

#[path = "support/bot_v1.rs"]
mod bot_v1;

use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;
use strato::{decide, Action, Difficulty, Event, Game, PhaseView, PlayerId, Rules, Seat};

#[derive(Clone, Copy, Debug, PartialEq)]
enum Player {
    Now(Difficulty),
    V1(Difficulty),
}

#[derive(Default, Clone, Copy, Debug)]
struct Line {
    rounds: u32,
    points: i64,
    went_out: u32,
    doubled: u32,
    round_wins: f64,
    match_wins: f64,
}

impl Line {
    fn per_round(&self) -> f64 {
        self.points as f64 / f64::from(self.rounds)
    }

    fn add(&mut self, other: Line) {
        self.rounds += other.rounds;
        self.points += other.points;
        self.went_out += other.went_out;
        self.doubled += other.doubled;
        self.round_wins += other.round_wins;
        self.match_wins += other.match_wins;
    }
}

/// Plays one match to the end and returns each seat's line.
fn play(players: &[Player], seed: u64) -> Vec<Line> {
    let seats = (0..players.len())
        .map(|i| Seat::human(format!("P{i}")))
        .collect();
    let mut game = Game::with_seats(seats, Rules::default(), seed, false).unwrap();
    let mut rng = ChaCha8Rng::seed_from_u64(seed ^ 0x5742);
    let mut lines = vec![Line::default(); players.len()];
    for _ in 0..60_000 {
        let view = game.view();
        let (player, action) = match view.phase {
            PhaseView::MatchOver => {
                for w in &view.winners {
                    lines[w.0].match_wins += 1.0 / view.winners.len() as f64;
                }
                return lines;
            }
            PhaseView::RoundOver => (PlayerId(0), Action::StartNextRound),
            _ => {
                let me = game.legal_actions()[0].0;
                let action = match players[me.0] {
                    Player::Now(d) => decide(&view, me, d, &mut rng).map(|d| d.action),
                    Player::V1(d) => bot_v1::decide(&view, me, d, &mut rng),
                };
                (me, action.expect("a bot always has a move on its turn"))
            }
        };
        for event in game.apply(player, action).unwrap() {
            let Event::RoundEnded { result } = event else {
                continue;
            };
            let low = *result.scored.iter().min().unwrap();
            let lowest = result.scored.iter().filter(|&&s| s == low).count() as f64;
            for (i, line) in lines.iter_mut().enumerate() {
                line.rounds += 1;
                line.points += i64::from(result.scored[i]);
                if result.scored[i] == low {
                    line.round_wins += 1.0 / lowest;
                }
            }
            if let Some(f) = result.finisher {
                lines[f.0].went_out += 1;
                lines[f.0].doubled += result.doubled as u32;
            }
        }
    }
    panic!("match {seed} with {players:?} never ended");
}

/// `tested` at a table with two v1 Masters, rotating its seat. Returns its line and theirs.
fn against_yardstick(tested: Player, matches: u64) -> (Line, Line) {
    let mut mine = Line::default();
    let mut theirs = Line::default();
    for seed in 0..matches {
        let at = (seed % 3) as usize;
        let mut table = [Player::V1(Difficulty::Master); 3];
        table[at] = tested;
        for (i, line) in play(&table, seed).into_iter().enumerate() {
            if i == at {
                mine.add(line);
            } else {
                theirs.add(line);
            }
        }
    }
    (mine, theirs)
}

const LEVELS: [Difficulty; 3] = [
    Difficulty::Novice,
    Difficulty::Intermediate,
    Difficulty::Master,
];

#[test]
#[ignore = "prints the strength table; run with --release --ignored --nocapture"]
fn print_strength_table() {
    let matches = 3000;
    println!("vs two v1 Masters, {matches} matches each. A fair match-win share is 0.333.");
    println!(
        "{:<22} {:>9} {:>9} {:>9} {:>9} {:>9} {:>9}",
        "player", "pts/rnd", "yard/rnd", "ratio", "rnd wins", "match", "doubled"
    );
    for level in LEVELS {
        for player in [Player::V1(level), Player::Now(level)] {
            let (me, them) = against_yardstick(player, matches);
            println!(
                "{:<22} {:>9.2} {:>9.2} {:>9.3} {:>9.3} {:>9.3} {:>9.3}",
                format!("{player:?}"),
                me.per_round(),
                them.per_round(),
                me.per_round() / them.per_round(),
                me.round_wins / f64::from(me.rounds),
                me.match_wins / matches as f64,
                f64::from(me.doubled) / f64::from(me.went_out.max(1)),
            );
        }
    }
}

#[test]
fn each_level_scores_fewer_points_than_its_v1_self() {
    // Points per round against the yardstick's, over 3,000 matches: v1 1.955 / 1.436 / 0.996,
    // now 1.749 / 1.248 / 0.809. Bounds leave room for sampling noise at 300 matches.
    let ratio = |level| {
        let (me, them) = against_yardstick(Player::Now(level), 300);
        me.per_round() / them.per_round()
    };
    let [novice, intermediate, master] = LEVELS.map(ratio);
    assert!(master < 0.86, "Master ratio {master}");
    assert!(intermediate < 1.33, "Intermediate ratio {intermediate}");
    assert!(novice < 1.85, "Novice ratio {novice}");
    assert!(master + 0.2 < intermediate && intermediate + 0.2 < novice);
}
