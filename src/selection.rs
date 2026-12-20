//! Track only left-button down edges in the foreground game during a reward round.
//! Keep candidate card indices until OCR resolves the number of cards.
use crate::{capture, now_ms, AUTO};
use std::{
    sync::{atomic::Ordering::Relaxed, Mutex},
    thread,
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::*,
    Graphics::Gdi::ScreenToClient,
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON},
        WindowsAndMessaging::*,
    },
};

struct Round {
    id: u64,
    until: Instant,
    picks: [Option<usize>; 4],
    closed: bool,
}
static ROUND: Mutex<Option<Round>> = Mutex::new(None);

fn card(w: i32, h: i32, x: i32, y: i32, count: usize) -> Option<usize> {
    if w < 640 || h < 360 || !(1..=4).contains(&count) {
        return None;
    }
    let scale = (w as f64 / 2560.).min(h as f64 / 1440.);
    let dx = (x as f64 - w as f64 / 2.) / scale;
    let dy = (y as f64 - h as f64 / 2.) / scale;
    if !(-423. ..=-106.).contains(&dy) {
        return None;
    }
    (0..count).find(|i| (dx - (*i as f64 - (count - 1) as f64 / 2.) * 324.).abs() < 158.)
}
pub fn ended(line: &[u8]) -> bool {
    [
        "Selection countdown done",
        "Relic reward screen shut down",
        "Relic timer closed",
    ]
    .iter()
    .any(|s| line.windows(s.len()).any(|b| b == s.as_bytes()))
}
pub fn close() {
    if let Some(r) = ROUND.lock().unwrap().as_mut() {
        r.closed = true;
    }
}
pub fn begin(id: u64) {
    if !AUTO.load(Relaxed) {
        return;
    }
    let mut state = ROUND.lock().unwrap();
    let now = Instant::now();
    if state.as_ref().is_some_and(|r| !r.closed && now < r.until) {
        return;
    }
    *state = Some(Round {
        id,
        until: now + Duration::from_millis(15000u64.saturating_sub(now_ms().saturating_sub(id))),
        picks: [None; 4],
        closed: false,
    });
    thread::spawn(move || watch(id));
}
fn watch(id: u64) {
    let mut was_down = None;
    let mut previous = HWND::default();
    let mut game = false;
    loop {
        thread::sleep(Duration::from_millis(10));
        let mut state = ROUND.lock().unwrap();
        let Some(r) = state.as_mut().filter(|r| r.id == id) else {
            return;
        };
        if r.closed || Instant::now() >= r.until || !AUTO.load(Relaxed) {
            r.closed = true;
            return;
        }
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd != previous {
                previous = hwnd;
                game = !hwnd.0.is_null() && capture::game(hwnd);
                was_down = None;
            }
            if !game {
                continue;
            }
            let down = GetAsyncKeyState(VK_LBUTTON.0 as i32) < 0;
            if was_down.replace(down) != Some(false) || !down {
                continue;
            }
            let mut p = POINT::default();
            let mut rect = RECT::default();
            if !capture::game(hwnd)
                || GetCursorPos(&mut p).is_err()
                || WindowFromPoint(p) != hwnd
                || GetForegroundWindow() != hwnd
                || !ScreenToClient(hwnd, &mut p).as_bool()
                || GetClientRect(hwnd, &mut rect).is_err()
            {
                continue;
            }
            for (i, pick) in r.picks.iter_mut().enumerate() {
                if let Some(slot) = card(rect.right, rect.bottom, p.x, p.y, i + 1) {
                    *pick = Some(slot)
                }
            }
        }
    }
}
#[tauri::command]
pub async fn selection(id: u64, count: usize) -> Option<usize> {
    if !(1..=4).contains(&count) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(move || loop {
        {
            let state = ROUND.lock().unwrap();
            let r = state.as_ref().filter(|r| r.id == id)?;
            if !AUTO.load(Relaxed) {
                return None;
            }
            if r.closed || Instant::now() >= r.until {
                return r.picks[count - 1];
            }
        }
        thread::sleep(Duration::from_millis(80));
    })
    .await
    .ok()
    .flatten()
}
#[test]
fn centered_layout() {
    assert_eq!(card(2560, 1440, 1118, 400, 2), Some(0));
    assert_eq!(card(2560, 1440, 1442, 600, 2), Some(1));
    assert_eq!(card(2560, 1440, 1280, 400, 2), None);
    assert_eq!(card(2560, 1440, 1118, 680, 2), None);
    assert_eq!(card(1920, 1080, 1203, 340, 3), Some(2));
    assert_eq!(card(3440, 1440, 2206, 400, 4), Some(3));
    assert_eq!(card(1920, 1080, 960, 360, 1), Some(0));
    assert!(ended(
        b"ProjectionRewardChoice.lua: Selection countdown done"
    ));
    assert!(!ended(b"ProjectionRewardChoice.lua: Got rewards"));
}
