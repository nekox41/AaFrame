use crate::{Error, Result};
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path};

fn verify(dir: &Path, name: &str, length: usize, hash: &str) -> Result<Vec<u8>> {
    let f = File::open(dir.join(name)).map_err(|_| Error::asset(name))?;
    verify_reader(f, name, length, hash)
}
fn verify_reader(f: impl Read, name: &str, length: usize, hash: &str) -> Result<Vec<u8>> {
    let mut buf = Vec::with_capacity(length);
    f.take(length as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|_| Error::asset(name))?;
    if buf.len() != length
        || Sha256::digest(&buf)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
            != hash
    {
        return Err(Error::asset(name));
    }
    Ok(buf)
}
pub(crate) fn verify_models(dir: &Path) -> Result<Vec<u8>> {
    verify(
        dir,
        "manifest.json",
        1112,
        "c92bdfe8c299f37c1cb0ca11fac6af92f4e57d1e81bc4212385672021a109ac5",
    )?;
    // RecognitionSession independently validates rec.onnx and keys.txt before ORT reads them.
    verify(
        dir,
        "det.onnx",
        1793184,
        "7104c7f5ba36f51d73e3a2bb1e19d22bb8b8fe8756e7f9db17618e64d85a0494",
    )
}
#[cfg(windows)]
fn init(dir: &Path) -> Result<ort::environment::Environment> {
    use libloading::os::windows::{LOAD_LIBRARY_SEARCH_SYSTEM32, Library};
    use std::{fs::OpenOptions, os::windows::fs::OpenOptionsExt};
    let name = "onnxruntime.dll";
    // Canonicalize once, then keep the same file open without FILE_SHARE_WRITE
    // or FILE_SHARE_DELETE until the verified module is loaded. Both loaders
    // receive the identical canonical absolute pathname.
    let dll = dir
        .join(name)
        .canonicalize()
        .map_err(|_| Error::asset(name))?;
    const FILE_SHARE_READ: u32 = 0x1;
    let verified = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&dll)
        .map_err(|_| Error::asset(name))?;
    verify_reader(
        &verified,
        name,
        22668600,
        "bf0927ca8efb68ad67f6cad3851641dc78e21a687a3fd959ae262d3252e9fa0a",
    )?;
    // SAFETY: exact official pinned DLL at this canonical path, held read-only
    // against modification/replacement during loading. Its dependent modules
    // may load only from System32 (no sibling/working/PATH directory search).
    let library=unsafe{Library::load_with_flags(&dll,LOAD_LIBRARY_SEARCH_SYSTEM32)}
        .map_err(|_| Error::unavailable("无法加载 ORT CPU 动态库，请安装官方 Microsoft Visual C++ x64 运行库：https://aka.ms/vc14/vc_redist.x64.exe"))?;
    let env = bind_api(library.into())?;
    drop(verified);
    Ok(env)
}
#[cfg(not(windows))]
fn init(dir: &Path) -> Result<ort::environment::Environment> {
    // Linux development replay only, not a shipped runtime.
    let name = "libonnxruntime.so.1.32.0";
    let path = dir
        .join(name)
        .canonicalize()
        .map_err(|_| Error::asset(name))?;
    let verified = File::open(&path).map_err(|_| Error::asset(name))?;
    verify_reader(
        &verified,
        name,
        34824680,
        "6c1585d1bbf45b0712ea4a21b705c5fcb4ba04ff2e30f1fbf81a49faf658638f",
    )?;
    // SAFETY: only the exact pinned official development library.
    let library = unsafe { libloading::Library::new(&path) }
        .map_err(|_| Error::unavailable("ORT 初始化失败"))?;
    bind_api(library)
}
/// Bind ort to the already-loaded module. The crate's documented custom-loading
/// API takes a function table, so there is no second DLL search or reopen.
fn bind_api(library: libloading::Library) -> Result<ort::environment::Environment> {
    use std::{ffi::CStr, sync::OnceLock};
    static LIBRARY: OnceLock<libloading::Library> = OnceLock::new();
    let api = {
        // SAFETY: loaded verified official ORT; the symbol and API functions
        // have the signatures in the matching generated ort-sys declarations.
        let getter = unsafe {
            library.get::<unsafe extern "system" fn() -> *const ort::sys::OrtApiBase>(
                b"OrtGetApiBase\0",
            )
        }
        .map_err(|_| Error::unavailable("ORT 缺少 API 入口"))?;
        let base =
            unsafe { getter().as_ref() }.ok_or_else(|| Error::unavailable("ORT API 基础表为空"))?;
        let version = unsafe { (base.GetVersionString)() };
        if version.is_null() || unsafe { CStr::from_ptr(version) }.to_bytes() != b"1.32.0" {
            return Err(Error::unavailable("ORT 运行时版本不匹配"));
        }
        let table = unsafe { (base.GetApi)(ort::sys::ORT_API_VERSION).as_ref() }
            .ok_or_else(|| Error::unavailable("ORT API 版本不匹配"))?;
        table.clone()
    };
    // Keep the module alive for every API pointer through all sessions. If some
    // other code already bound an API, fail closed; never swap providers.
    LIBRARY
        .set(library)
        .map_err(|_| Error::unavailable("ORT 已加载，请重启应用"))?;
    if !ort::set_api(api) {
        return Err(Error::unavailable("ORT API 已初始化，请重启应用"));
    }
    ort::init()
        .with_telemetry(false)
        .build()
        .map_err(|_| Error::unavailable("ORT 环境创建失败"))
}

/// A model reload must keep the already-initialized environment alive: ort
/// permits only one process-wide environment. Different runtime locations are
/// never swapped into an already-running process.
pub(crate) fn environment(dir: &Path) -> Result<ort::environment::Environment> {
    use std::{path::PathBuf, sync::Mutex};
    static ENV: Mutex<Option<(PathBuf, ort::environment::Environment)>> = Mutex::new(None);
    let mut guard = ENV
        .lock()
        .map_err(|_| Error::unavailable("ORT 环境锁异常"))?;
    if let Some((root, env)) = &*guard {
        if root != dir {
            return Err(Error::unavailable("更改 ORT 资源目录需要重启应用"));
        }
        return Ok(env.clone());
    }
    let env = init(dir)?;
    *guard = Some((dir.into(), env.clone()));
    Ok(env)
}
