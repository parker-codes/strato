//! A thin JSON-in, JSON-out wrapper so the web app can drive [`strato::Game`].

use serde::{Deserialize, Serialize};
use strato::{Action, Difficulty, Game, PlayerId, Replay, Rules, Seat};
use wasm_bindgen::prelude::*;

#[derive(Serialize)]
struct ErrorJson {
    code: String,
    message: String,
}

fn error(code: &str, message: impl ToString) -> JsValue {
    let json = serde_json::to_string(&ErrorJson {
        code: code.to_string(),
        message: message.to_string(),
    })
    .expect("error serializes");
    JsValue::from_str(&json)
}

fn to_json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).expect("engine types serialize")
}

#[derive(Deserialize)]
struct NewGame {
    names: Vec<String>,
    /// Lines up with `names`; `null` (or a short list) means a human seat.
    #[serde(default)]
    bots: Vec<Option<Difficulty>>,
    #[serde(default)]
    rules: Rules,
    seed: u64,
    #[serde(default)]
    shuffle_seats: bool,
}

/// Deserializes and sanity-checks a save; kept free of `JsValue` so native tests can call it.
fn parse_save(saved: &str) -> Result<Game, String> {
    let game: Game = serde_json::from_str(saved).map_err(|e| e.to_string())?;
    game.validate().map_err(|e| e.to_string())?;
    Ok(game)
}

#[wasm_bindgen]
pub struct WasmGame {
    inner: Game,
}

#[wasm_bindgen]
impl WasmGame {
    /// `setup` is `{ names, rules?, seed, shuffle_seats? }`. Throws a JSON `{ code, message }` string.
    #[wasm_bindgen(constructor)]
    pub fn new(setup: &str) -> Result<WasmGame, JsValue> {
        let setup: NewGame = serde_json::from_str(setup).map_err(|e| error("bad_setup", e))?;
        let seats = setup
            .names
            .into_iter()
            .enumerate()
            .map(|(i, name)| Seat {
                name,
                bot: setup.bots.get(i).copied().flatten(),
            })
            .collect();
        let inner =
            Game::with_seats(seats, setup.rules, setup.seed, setup.shuffle_seats).map_err(|e| {
                let code = serde_json::to_value(&e)
                    .ok()
                    .and_then(|v| v.get("code").and_then(|c| c.as_str()).map(String::from))
                    .unwrap_or_else(|| "setup".into());
                error(&code, e)
            })?;
        Ok(WasmGame { inner })
    }

    /// Restores a game from [`WasmGame::save`].
    pub fn load(saved: &str) -> Result<WasmGame, JsValue> {
        let inner = parse_save(saved).map_err(|e| error("bad_save", e))?;
        Ok(WasmGame { inner })
    }

    pub fn save(&self) -> String {
        to_json(&self.inner)
    }

    /// Moves applied so far: the replay frame showing the table now.
    pub fn move_count(&self) -> usize {
        self.inner.move_count()
    }

    /// Returns the resulting events as a JSON array, or throws `{ code, message }`.
    pub fn apply(&mut self, player: usize, action: &str) -> Result<String, JsValue> {
        let action: Action = serde_json::from_str(action).map_err(|e| error("bad_action", e))?;
        self.inner
            .apply(PlayerId(player), action)
            .map(|events| to_json(&events))
            .map_err(|e| {
                let code = to_json(&e);
                let code = serde_json::from_str::<serde_json::Value>(&code)
                    .ok()
                    .and_then(|v| v.get("code").and_then(|c| c.as_str()).map(String::from))
                    .unwrap_or_else(|| "rule".into());
                error(&code, e)
            })
    }

    pub fn view(&self) -> String {
        to_json(&self.inner.view())
    }

    /// The action a bot seat would take now as JSON, or `undefined` for a human seat or no move.
    pub fn bot_action(&self, player: usize, seed: u32) -> Option<String> {
        self.inner
            .bot_action(PlayerId(player), u64::from(seed))
            .map(|a| to_json(&a))
    }

    /// Hands a seat to a bot (`"novice"`, `"intermediate"`, `"master"`) or back to a person (`"null"`).
    pub fn set_bot(&mut self, player: usize, bot: &str) -> Result<(), JsValue> {
        let bot: Option<Difficulty> = serde_json::from_str(bot).map_err(|e| error("bad_bot", e))?;
        self.inner
            .set_bot(PlayerId(player), bot)
            .map_err(|e| error("unknown_player", e))
    }

    /// `[[player, action], …]` for every action that would succeed now.
    pub fn legal_actions(&self) -> String {
        to_json(&self.inner.legal_actions())
    }
}

/// Builds a replay from a save; `Ok(None)` when the game kept no log.
fn parse_replay(saved: &str) -> Result<Option<Replay>, String> {
    let game = parse_save(saved)?;
    Replay::new(&game).transpose().map_err(|e| e.to_string())
}

/// A finished game, to be shown at any point. Frame `k` is the table after `k` moves.
#[wasm_bindgen]
pub struct WasmReplay {
    inner: Replay,
}

#[wasm_bindgen]
impl WasmReplay {
    /// Takes a [`WasmGame::save`]. Returns `undefined` when the game kept no move log;
    /// throws `{ code, message }` when the save or its log is damaged.
    pub fn load(saved: &str) -> Result<Option<WasmReplay>, JsValue> {
        let inner = parse_replay(saved).map_err(|e| error("bad_save", e))?;
        Ok(inner.map(|inner| WasmReplay { inner }))
    }

    /// The number of moves, which is also the last frame.
    pub fn len(&self) -> usize {
        self.inner.len()
    }

    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }

    pub fn view_at(&self, frame: usize) -> String {
        to_json(&self.inner.view_at(frame))
    }

    /// `{ player, action, events }` for the move from frame `index` to `index + 1`, or `undefined`.
    pub fn step(&self, index: usize) -> Option<String> {
        self.inner.step(index).map(to_json)
    }

    /// The frame each round's deal is on the table, as a JSON array.
    pub fn rounds(&self) -> String {
        to_json(&self.inner.rounds())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_through_json() {
        let game = WasmGame::new(r#"{"names":["A","B"],"seed":7,"shuffle_seats":true}"#)
            .unwrap_or_else(|_| panic!("setup failed"));
        let saved = game.save();
        let restored = WasmGame::load(&saved).unwrap_or_else(|_| panic!("load failed"));
        assert_eq!(restored.view(), game.view());
        let mut game = restored;
        let events = game
            .apply(0, r#"{"type":"flip_to_start","row":0,"col":0}"#)
            .unwrap_or_else(|_| panic!("flip failed"));
        assert!(events.contains("card_flipped"));
    }

    #[test]
    fn replays_a_saved_game() {
        let mut game = WasmGame::new(r#"{"names":["A","B"],"seed":7}"#)
            .unwrap_or_else(|_| panic!("setup failed"));
        game.apply(1, r#"{"type":"flip_to_start","row":2,"col":3}"#)
            .unwrap_or_else(|_| panic!("flip failed"));
        let replay = parse_replay(&game.save())
            .unwrap()
            .expect("new games keep a log");
        assert_eq!(replay.len(), 1);
        assert_eq!(to_json(&replay.view_at(1)), game.view());

        let mut old: serde_json::Value = serde_json::from_str(&game.save()).unwrap();
        old.as_object_mut().unwrap().remove("record");
        assert!(parse_replay(&old.to_string()).unwrap().is_none());
    }

    fn tampered(edit: impl FnOnce(&mut serde_json::Value)) -> bool {
        let game = WasmGame::new(r#"{"names":["A","B"],"seed":7}"#)
            .unwrap_or_else(|_| panic!("setup failed"));
        let mut save: serde_json::Value = serde_json::from_str(&game.save()).unwrap();
        edit(&mut save);
        parse_save(&save.to_string()).is_ok()
    }

    #[test]
    fn damaged_saves_are_refused_instead_of_panicking_later() {
        assert!(tampered(|_| {}), "an untouched save must load");
        assert!(!tampered(|s| s["players"] = serde_json::json!([])));
        assert!(!tampered(|s| {
            s["phase"] =
                serde_json::json!({"phase": "turn", "player": 9, "step": {"step": "awaiting_draw"}})
        }));
        assert!(!tampered(|s| {
            s["finisher"] = serde_json::json!(1);
            s["final_turns_left"] = serde_json::json!(0);
        }));
        assert!(!tampered(|s| s["previous_finisher"] = serde_json::json!(5)));
        assert!(!tampered(
            |s| s["rules"]["target_score"] = serde_json::json!(0)
        ));
        assert!(!tampered(|s| {
            s["deck"].as_array_mut().unwrap().pop();
        }));
        assert!(!tampered(
            |s| s["players"][0]["total"] = serde_json::json!(i32::MAX)
        ));
    }
}
