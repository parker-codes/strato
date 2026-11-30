//! A thin JSON-in, JSON-out wrapper so the web app can drive [`strato::Game`].

use serde::{Deserialize, Serialize};
use strato::{Action, Game, PlayerId, Rules};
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
    #[serde(default)]
    rules: Rules,
    seed: u64,
    #[serde(default)]
    shuffle_seats: bool,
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
        let make = if setup.shuffle_seats {
            Game::new_shuffled
        } else {
            Game::new
        };
        let inner = make(setup.names, setup.rules, setup.seed).map_err(|e| {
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
        let inner: Game = serde_json::from_str(saved).map_err(|e| error("bad_save", e))?;
        Ok(WasmGame { inner })
    }

    pub fn save(&self) -> String {
        to_json(&self.inner)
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

    /// `[[player, action], …]` for every action that would succeed now.
    pub fn legal_actions(&self) -> String {
        to_json(&self.inner.legal_actions())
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
}
