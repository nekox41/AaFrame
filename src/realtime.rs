//! Listen only while automatic reward recognition is enabled. Never attach a debugger.
use crate::{capture, now_ms, trace, AUTO, LAST_HIT};
use std::{sync::atomic::Ordering::Relaxed, time::Duration};
use tauri::Emitter;
use windows::{
    core::{w, Error, Result},
    Win32::{
        Foundation::*,
        System::{Memory::*, Threading::*},
    },
};

struct Owned(HANDLE);
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}
struct View(MEMORY_MAPPED_VIEW_ADDRESS);
impl Drop for View {
    fn drop(&mut self) {
        unsafe {
            let _ = UnmapViewOfFile(self.0);
        }
    }
}
unsafe fn exclusive(h: HANDLE) -> Result<Owned> {
    let status = GetLastError();
    let handle = Owned(h);
    if status == ERROR_ALREADY_EXISTS {
        return Err(Error::from(status));
    }
    Ok(handle)
}
fn marker(line: &[u8]) -> bool {
    [b"Got rewards".as_slice(), b"Pause countdown done"]
        .iter()
        .any(|m| line.windows(m.len()).any(|s| s == *m))
}
unsafe fn listen(app: &tauri::AppHandle) -> Result<()> {
    let ready = exclusive(CreateEventW(None, false, false, w!("DBWIN_BUFFER_READY"))?)?;
    let data = exclusive(CreateEventW(None, false, false, w!("DBWIN_DATA_READY"))?)?;
    let file = exclusive(CreateFileMappingW(
        INVALID_HANDLE_VALUE,
        None,
        PAGE_READWRITE,
        0,
        4096,
        w!("DBWIN_BUFFER"),
    )?)?;
    let addr = MapViewOfFile(file.0, FILE_MAP_READ, 0, 0, 4096);
    if addr.Value.is_null() {
        return Err(Error::from_thread());
    }
    let view = View(addr);
    trace("dbwin_ready");
    SetEvent(ready.0)?;
    let mut last = 0;
    while AUTO.load(Relaxed) {
        match WaitForSingleObject(data.0, 500) {
            WAIT_TIMEOUT => continue,
            WAIT_OBJECT_0 => {}
            _ => return Err(Error::from_thread()),
        }
        let ptr = view.0.Value as *const u8;
        let pid = std::ptr::read_volatile(ptr.cast::<u32>());
        let hit = if capture::game_pid(pid) {
            let bytes = std::slice::from_raw_parts(ptr.add(4), 4092);
            let line = &bytes[..bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len())];
            if crate::selection::ended(line) {
                crate::selection::close();
                false
            } else {
                marker(line)
            }
        } else {
            false
        };
        SetEvent(ready.0)?;
        if hit {
            let t = now_ms();
            if t.saturating_sub(last) > 1500 && t.saturating_sub(LAST_HIT.load(Relaxed)) >= 18000 {
                last = t;
                trace("dbwin_reward");
                crate::selection::begin(t);
                let _ = app.emit("reward", t);
            }
        }
    }
    Ok(())
}
pub fn run(app: tauri::AppHandle) {
    loop {
        if AUTO.load(Relaxed) {
            if let Err(e) = unsafe { listen(&app) } {
                trace(&format!("dbwin_unavailable 0x{:08x}", e.code().0));
                std::thread::sleep(Duration::from_secs(60));
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}
#[test]
fn triggers() {
    assert!(marker(b"ProjectionRewardChoice.lua: Got rewards"));
    assert!(marker(b"Pause countdown done"));
    assert!(!marker(b"Selection countdown done"))
}
