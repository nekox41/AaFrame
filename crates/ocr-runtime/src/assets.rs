use crate::{Error, Result};
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path};

fn verify(dir: &Path, name: &str, length: usize, hash: &str) -> Result<Vec<u8>> {
    let f = File::open(dir.join(name)).map_err(|_| Error::asset(name))?;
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
    use libloading::os::windows::{
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32, Library,
    };
    verify(
        dir,
        "onnxruntime.dll",
        22668600,
        "bf0927ca8efb68ad67f6cad3851641dc78e21a687a3fd959ae262d3252e9fa0a",
    )?;
    let dll = dir.join("onnxruntime.dll");
    // SAFETY: only the validated release DLL at this absolute path; dependency
    // lookup restricted to its own directory and System32, never CWD/PATH.
    // Keep the scoped loader reference alive until ort owns its process-wide copy.
    let preload = unsafe {
        Library::load_with_flags(
            &dll,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        )
    }
    .map_err(|_| Error::unavailable("无法加载 ORT CPU 动态库，请安装官方 Microsoft Visual C++ x64 运行库：https://aka.ms/vc14/vc_redist.x64.exe"))?;
    let env = ort::init_from(&dll)
        .map_err(|_| Error::unavailable("ORT 初始化失败"))?
        .with_telemetry(false)
        .build()
        .map_err(|_| Error::unavailable("ORT 环境创建失败"))?;
    drop(preload);
    Ok(env)
}
#[cfg(not(windows))]
fn init(dir: &Path) -> Result<ort::environment::Environment> {
    // Linux development replay only, not a shipped runtime.
    let name = "libonnxruntime.so.1.32.0";
    verify(
        dir,
        name,
        34824680,
        "6c1585d1bbf45b0712ea4a21b705c5fcb4ba04ff2e30f1fbf81a49faf658638f",
    )?;
    ort::init_from(dir.join(name))
        .map_err(|_| Error::unavailable("ORT 初始化失败"))?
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
