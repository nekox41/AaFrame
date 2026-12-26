use super::{Error, Secret};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;
const LIMIT: usize = 1024 * 1024;

pub(super) trait Protect {
    fn protect(&self, b: &[u8]) -> Result<Vec<u8>, Error>;
    fn unprotect(&self, b: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error>;
}
pub(super) trait Store: Send {
    fn load(&self) -> Result<Option<Secret>, Error>;
    fn save(&self, s: &Secret) -> Result<(), Error>;
    fn clear(&self) -> Result<(), Error>;
}
pub(super) struct Vault<P> {
    file: PathBuf,
    dpapi: P,
}
impl<P: Protect + Send> Vault<P> {
    pub(super) fn new(dir: &Path, dpapi: P) -> Self {
        Self {
            file: dir.join("wm-session.bin"),
            dpapi,
        }
    }
    fn temp(&self) -> PathBuf {
        self.file.with_file_name("wm-session.bin.tmp")
    }
}
impl<P: Protect + Send> Store for Vault<P> {
    fn load(&self) -> Result<Option<Secret>, Error> {
        let f = match fs::File::open(&self.file) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Error::Vault),
        };
        let mut encrypted = Vec::new();
        f.take((LIMIT + 1) as u64)
            .read_to_end(&mut encrypted)
            .map_err(|_| Error::Vault)?;
        if encrypted.len() > LIMIT {
            return Err(Error::Vault);
        }
        let plain = self.dpapi.unprotect(&encrypted)?;
        let mut doc: serde_json::Value =
            serde_json::from_slice(&plain).map_err(|_| Error::Vault)?;
        let token = match doc["token"].take() {
            serde_json::Value::String(s) => Zeroizing::new(s),
            _ => return Err(Error::Vault),
        };
        Secret::new(
            token.to_string(),
            doc["user"].as_str().ok_or(Error::Vault)?.into(),
            doc["platform"].as_str().ok_or(Error::Vault)?.into(),
        )
        .map(Some)
    }
    fn save(&self, s: &Secret) -> Result<(), Error> {
        let token =
            Zeroizing::new(serde_json::to_string(s.token.as_str()).map_err(|_| Error::Vault)?);
        let user = serde_json::to_string(&s.user).map_err(|_| Error::Vault)?;
        let platform = serde_json::to_string(&s.platform).map_err(|_| Error::Vault)?;
        let plain = Zeroizing::new(format!(
            "{{\"token\":{},\"user\":{user},\"platform\":{platform}}}",
            token.as_str()
        ));
        let encrypted = self.dpapi.protect(plain.as_bytes())?;
        if encrypted.len() > LIMIT {
            return Err(Error::Vault);
        }
        fs::create_dir_all(self.file.parent().ok_or(Error::Vault)?).map_err(|_| Error::Vault)?;
        let tmp = self.temp();
        let result = (|| {
            let mut f = fs::File::create(&tmp).map_err(|_| Error::Vault)?;
            f.write_all(&encrypted)
                .and_then(|_| f.sync_all())
                .map_err(|_| Error::Vault)?;
            drop(f);
            fs::rename(&tmp, &self.file).map_err(|_| Error::Vault)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result
    }
    fn clear(&self) -> Result<(), Error> {
        let mut failed = false;
        for p in [&self.file, &self.temp()] {
            if let Err(e) = fs::remove_file(p) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    failed = true;
                }
            }
        }
        if failed {
            Err(Error::Vault)
        } else {
            Ok(())
        }
    }
}
#[cfg(windows)]
pub(super) struct Dpapi;
#[cfg(windows)]
impl Protect for Dpapi {
    fn protect(&self, b: &[u8]) -> Result<Vec<u8>, Error> {
        dpapi(b, true).map(|v| v.to_vec())
    }
    fn unprotect(&self, b: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error> {
        dpapi(b, false)
    }
}
#[cfg(windows)]
fn dpapi(input: &[u8], encrypt: bool) -> Result<Zeroizing<Vec<u8>>, Error> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    use zeroize::Zeroize;
    if input.len() > LIMIT {
        return Err(Error::Vault);
    }
    let mut input = Zeroizing::new(input.to_vec());
    let data = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_mut_ptr(),
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    let ok = unsafe {
        if encrypt {
            CryptProtectData(
                &data,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &data,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        }
    };
    if ok == 0 || out.pbData.is_null() {
        return Err(Error::Vault);
    }
    unsafe {
        let bytes = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let value = if bytes.len() <= LIMIT {
            Ok(Zeroizing::new(bytes.to_vec()))
        } else {
            Err(Error::Vault)
        };
        bytes.zeroize();
        LocalFree(out.pbData.cast());
        value
    }
}
