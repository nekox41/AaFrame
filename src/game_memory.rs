use std::{
    collections::HashMap,
    ffi::c_void,
    mem::{size_of, zeroed},
    sync::Mutex,
};

use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::{
            Debug::ReadProcessMemory,
            ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
        },
        Memory::{
            VirtualQueryEx, MEMORY_BASIC_INFORMATION, MEM_COMMIT, MEM_PRIVATE, PAGE_EXECUTE_READ,
            PAGE_EXECUTE_READWRITE, PAGE_EXECUTE_WRITECOPY, PAGE_GUARD, PAGE_READONLY,
            PAGE_READWRITE, PAGE_WRITECOPY,
        },
        Threading::{OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ},
    },
};

const PROCESS_NAME: &str = "Warframe.x64.exe";
const CHUNK_SIZE: usize = 4 * 1024 * 1024;
// The whole auth string is below 100 bytes; leave room so a match split across
// two chunks is still parsed and only counted once.
const OVERLAP: usize = 256;

struct CachedSession {
    pid: u32,
    authz: String,
}

static SESSION: Mutex<Option<CachedSession>> = Mutex::new(None);

pub fn invalidate() {
    if let Ok(mut cached) = SESSION.lock() {
        *cached = None;
    }
}

/// Return `?accountId=...&nonce=...` for the running game. The auth string is
/// cached for the lifetime of that process, as recommended by
/// hex-call/warframe-api-helper's README, and never written to disk.
pub fn session(force_rescan: bool) -> Result<String, String> {
    let pids = warframe_pids();
    if pids.is_empty() {
        invalidate();
        return Err("未找到正在运行的 Warframe.x64.exe，请先启动游戏并登录要同步的账号".into());
    }
    if !force_rescan {
        if let Ok(cached) = SESSION.lock() {
            if let Some(item) = cached.as_ref() {
                if pids.contains(&item.pid) {
                    return Ok(item.authz.clone());
                }
            }
        }
    }
    invalidate();
    let mut last_error = None;
    for pid in pids {
        match scan_process(pid) {
            Ok(authz) => {
                if let Ok(mut cached) = SESSION.lock() {
                    *cached = Some(CachedSession {
                        pid,
                        authz: authz.clone(),
                    });
                }
                return Ok(authz);
            }
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| "无法读取 Warframe 进程内存".into()))
}

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

fn warframe_pids() -> Vec<u32> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot.is_null() || snapshot == INVALID_HANDLE_VALUE {
        return Vec::new();
    }
    let _snapshot = OwnedHandle(snapshot);
    let mut entry: PROCESSENTRY32W = unsafe { zeroed() };
    entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
    let mut pids = Vec::new();
    let mut ok = unsafe { Process32FirstW(snapshot, &mut entry) };
    while ok != 0 {
        let end = entry
            .szExeFile
            .iter()
            .position(|ch| *ch == 0)
            .unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..end]);
        if name.eq_ignore_ascii_case(PROCESS_NAME) {
            pids.push(entry.th32ProcessID);
        }
        ok = unsafe { Process32NextW(snapshot, &mut entry) };
    }
    pids
}

fn scan_process(pid: u32) -> Result<String, String> {
    let handle = unsafe {
        OpenProcess(
            PROCESS_QUERY_INFORMATION | PROCESS_VM_READ,
            0,
            pid,
        )
    };
    if handle.is_null() {
        return Err("无法读取游戏内存（权限不足）。请确认游戏与工具在同一用户下运行，必要时以管理员身份运行".into());
    }
    let _handle = OwnedHandle(handle);
    let mut outcome = ScanOutcome::default();
    let mut buffer = vec![0u8; CHUNK_SIZE];
    // Most session JSON lives in private read-write heap. Scanning only those
    // regions first avoids paging large image/read-only mappings back into RAM.
    scan_address_space(handle, true, &mut buffer, &mut outcome);
    if let Some(authz) = outcome.best_session()? {
        return Ok(authz);
    }
    scan_address_space(handle, false, &mut buffer, &mut outcome);
    outcome.best_session()?.ok_or_else(|| {
        format!(
            "未在游戏内存中找到当前登录会话的库存凭据（已扫描约 {} MB）。请确认角色已登录并进入游戏内仓库后重试",
            outcome.scanned_bytes / (1024 * 1024)
        )
    })
}

#[derive(Default)]
struct ScanOutcome {
    direct: HashMap<String, u64>,
    legacy: HashMap<usize, LegacyState>,
    scanned_bytes: u64,
}

#[derive(Default)]
struct LegacyState {
    account: Option<String>,
    nonce: Option<String>,
}

impl ScanOutcome {
    fn best_session(&self) -> Result<Option<String>, String> {
        let mut direct_ambiguous = false;
        match pick_best(&self.direct) {
            Pick::One(value) => return Ok(Some(value)),
            Pick::Ambiguous => direct_ambiguous = true,
            Pick::None => {}
        }
        let mut legacy_counts = HashMap::<String, u64>::new();
        for state in self.legacy.values() {
            if let (Some(account), Some(nonce)) = (&state.account, &state.nonce) {
                *legacy_counts
                    .entry(format!("?accountId={account}&nonce={nonce}"))
                    .or_default() += 1;
            }
        }
        match pick_best(&legacy_counts) {
            Pick::One(value) => Ok(Some(value)),
            Pick::Ambiguous => Err(ambiguous_message()),
            Pick::None if direct_ambiguous => Err(ambiguous_message()),
            Pick::None => Ok(None),
        }
    }
}

fn ambiguous_message() -> String {
    "游戏内存中出现多个不同的会话凭据，无法确定当前账号。请完全退出游戏后重新登录当前账号再试".into()
}

enum Pick {
    None,
    One(String),
    Ambiguous,
}

fn pick_best(counts: &HashMap<String, u64>) -> Pick {
    let mut best = None;
    let mut highest = 0u64;
    let mut tied = false;
    for (value, count) in counts {
        if *count > highest {
            highest = *count;
            best = Some(value.clone());
            tied = false;
        } else if *count == highest && highest > 0 {
            tied = true;
        }
    }
    if highest == 0 {
        Pick::None
    } else if tied {
        Pick::Ambiguous
    } else {
        Pick::One(best.unwrap_or_default())
    }
}

fn is_private_rw(info: &MEMORY_BASIC_INFORMATION) -> bool {
    info.State == MEM_COMMIT
        && info.Type == MEM_PRIVATE
        && (info.Protect & 0xff) == PAGE_READWRITE
        && (info.Protect & PAGE_GUARD) == 0
}

fn is_readable(info: &MEMORY_BASIC_INFORMATION) -> bool {
    if info.State != MEM_COMMIT || (info.Protect & PAGE_GUARD) != 0 {
        return false;
    }
    matches!(
        info.Protect & 0xff,
        PAGE_READONLY
            | PAGE_READWRITE
            | PAGE_WRITECOPY
            | PAGE_EXECUTE_READ
            | PAGE_EXECUTE_READWRITE
            | PAGE_EXECUTE_WRITECOPY
    )
}

fn scan_address_space(
    handle: HANDLE,
    private_rw_only: bool,
    buffer: &mut [u8],
    outcome: &mut ScanOutcome,
) {
    let mut address = 0usize;
    loop {
        let mut info: MEMORY_BASIC_INFORMATION = unsafe { zeroed() };
        let written = unsafe {
            VirtualQueryEx(
                handle,
                address as *const c_void,
                &mut info,
                size_of::<MEMORY_BASIC_INFORMATION>(),
            )
        };
        if written == 0 {
            break;
        }
        let base = info.BaseAddress as usize;
        let region_size = info.RegionSize;
        if region_size == 0 {
            break;
        }
        let Some(next) = base.checked_add(region_size) else {
            break;
        };
        if next <= address {
            break;
        }
        let include = if private_rw_only {
            is_private_rw(&info)
        } else {
            is_readable(&info) && !is_private_rw(&info)
        };
        if include {
            let allocation = if info.AllocationBase.is_null() {
                base
            } else {
                info.AllocationBase as usize
            };
            scan_region(handle, base, region_size, allocation, buffer, outcome);
        }
        address = next;
    }
}

fn scan_region(
    handle: HANDLE,
    base: usize,
    size: usize,
    allocation: usize,
    buffer: &mut [u8],
    outcome: &mut ScanOutcome,
) {
    let mut offset = 0usize;
    while offset < size {
        let len = (size - offset).min(buffer.len());
        let mut read = 0usize;
        let _ok = unsafe {
            ReadProcessMemory(
                handle,
                base.wrapping_add(offset) as *const c_void,
                buffer.as_mut_ptr() as *mut c_void,
                len,
                &mut read,
            )
        };
        let readable = read.min(len);
        if readable > 0 {
            let view = &buffer[..readable];
            let has_more = offset + len < size;
            let scan_limit = if has_more {
                readable.saturating_sub(OVERLAP)
            } else {
                readable
            };
            if scan_limit > 0 {
                scan_view(view, scan_limit, allocation, outcome);
            }
            outcome.scanned_bytes += readable as u64;
        }
        if len <= OVERLAP {
            break;
        }
        offset += len - OVERLAP;
    }
}

fn scan_view(view: &[u8], scan_limit: usize, allocation: usize, outcome: &mut ScanOutcome) {
    let limit = scan_limit.min(view.len());
    for at in 0..limit {
        match view[at] {
            b'?' if view[at..].starts_with(b"?accountId=") => {
                if let Some(authz) = parse_direct_auth(view, at, 11) {
                    *outcome.direct.entry(authz).or_default() += 1;
                }
            }
            b'&' if view[at..].starts_with(b"&accountId=") => {
                if let Some(authz) = parse_direct_auth(view, at, 11) {
                    *outcome.direct.entry(authz).or_default() += 1;
                }
            }
            b'"' if view[at..].starts_with(b"\"Nonce\":") => {
                if let Some(nonce) = parse_legacy_nonce(view, at) {
                    outcome
                        .legacy
                        .entry(allocation)
                        .or_default()
                        .nonce
                        .get_or_insert(nonce);
                }
            }
            b'"' if view[at..].starts_with(b"\"id\":\"") => {
                if let Some(account) = parse_legacy_id(view, at) {
                    outcome
                        .legacy
                        .entry(allocation)
                        .or_default()
                        .account
                        .get_or_insert(account);
                }
            }
            _ => {}
        }
    }
}

fn parse_direct_auth(view: &[u8], at: usize, marker_len: usize) -> Option<String> {
    let id_start = at.checked_add(marker_len)?;
    let id_end = id_start.checked_add(24)?;
    let nonce_marker_end = id_end.checked_add(7)?;
    if nonce_marker_end > view.len() {
        return None;
    }
    let id = &view[id_start..id_end];
    if !id.iter().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    if &view[id_end..nonce_marker_end] != b"&nonce=" {
        return None;
    }
    let mut end = nonce_marker_end;
    while end < view.len() && end - nonce_marker_end < 24 && view[end].is_ascii_digit() {
        end += 1;
    }
    if end == nonce_marker_end {
        return None;
    }
    if end < view.len() && view[end].is_ascii_digit() {
        return None;
    }
    let nonce = std::str::from_utf8(&view[nonce_marker_end..end]).ok()?;
    let account = std::str::from_utf8(id).ok()?.to_ascii_lowercase();
    Some(format!("?accountId={account}&nonce={nonce}"))
}

fn parse_legacy_nonce(view: &[u8], at: usize) -> Option<String> {
    let mut pos = at.checked_add(8)?;
    if pos >= view.len() {
        return None;
    }
    if view[pos] == b'"' {
        pos += 1;
    }
    let start = pos;
    while pos < view.len() && pos - start < 24 && view[pos].is_ascii_digit() {
        pos += 1;
    }
    if pos == start || pos >= view.len() || view[pos].is_ascii_digit() {
        return None;
    }
    if !matches!(
        view[pos],
        b',' | b'}' | b'"' | b' ' | b'\n' | b'\r' | b'\t'
    ) {
        return None;
    }
    std::str::from_utf8(&view[start..pos]).ok().map(str::to_owned)
}

fn parse_legacy_id(view: &[u8], at: usize) -> Option<String> {
    let start = at.checked_add(6)?;
    let end = start.checked_add(24)?;
    if end >= view.len() || view[end] != b'"' {
        return None;
    }
    let id = &view[start..end];
    if !id.iter().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    std::str::from_utf8(id).ok().map(|value| value.to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACCOUNT: &str = "0123456789abcdef01234567";

    fn scan(bytes: &[u8], allocation: usize) -> ScanOutcome {
        let mut outcome = ScanOutcome::default();
        scan_view(bytes, bytes.len(), allocation, &mut outcome);
        outcome
    }

    #[test]
    fn extracts_direct_auth_and_lowercases_account() {
        let upper = ACCOUNT.to_ascii_uppercase();
        let text = format!("prefix?accountId={upper}&nonce=1712345678901&platform=pc");
        let outcome = scan(text.as_bytes(), 1);
        assert_eq!(
            outcome.best_session().unwrap().as_deref(),
            Some("?accountId=0123456789abcdef01234567&nonce=1712345678901")
        );
    }

    #[test]
    fn accepts_ampersand_marker_and_rejects_bad_nonce() {
        let text = format!("x&accountId={ACCOUNT}&nonce=42&tail=1");
        assert!(scan(text.as_bytes(), 1).best_session().unwrap().is_some());
        for bad in [
            format!("?accountId={ACCOUNT}&nonce=x"),
            format!("?accountId={ACCOUNT}&nonce=1234567890123456789012345"),
            "?accountId=not-a-mongo-id&nonce=42".to_string(),
            format!("?accountId={ACCOUNT}?nonce=42"),
        ] {
            assert!(scan(bad.as_bytes(), 1).best_session().unwrap().is_none());
        }
    }

    #[test]
    fn pairs_legacy_json_patterns_inside_one_allocation() {
        let text = format!("{{\"id\":\"{ACCOUNT}\",\"Nonce\":1712345678901}}");
        let outcome = scan(text.as_bytes(), 7);
        assert_eq!(
            outcome.best_session().unwrap().as_deref(),
            Some("?accountId=0123456789abcdef01234567&nonce=1712345678901")
        );
        assert!(scan(&text.as_bytes()[..32], 7)
            .best_session()
            .unwrap()
            .is_none());
    }

    #[test]
    fn refuses_ambiguous_leaders() {
        let a = format!("?accountId={ACCOUNT}&nonce=1");
        let b = format!("?accountId={ACCOUNT}&nonce=2");
        let text = format!("{a} {b}");
        assert!(scan(text.as_bytes(), 1).best_session().is_err());
        let text = format!("{a} {a} {b}");
        assert_eq!(
            scan(text.as_bytes(), 1).best_session().unwrap().as_deref(),
            Some(a.as_str())
        );
    }
}
