use std::time::{Duration, Instant};
use windows::{
    core::{Error, Interface, Result, BOOL, PWSTR},
    Graphics::{
        Capture::*,
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
    },
    Win32::{
        Foundation::*,
        Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice},
        System::{
            Threading::*,
            WinRT::{Direct3D11::*, Graphics::Capture::IGraphicsCaptureItemInterop, *},
        },
        UI::WindowsAndMessaging::*,
    },
};

pub struct Frame {
    pub rgb: Vec<u8>,
    pub width: usize,
    pub height: usize,
}
#[cfg(all(feature = "legacy-ocr-dev", debug_assertions))]
pub struct Shot(pub std::path::PathBuf);
#[cfg(all(feature = "legacy-ocr-dev", debug_assertions))]
impl Drop for Shot {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub unsafe fn game(hwnd: HWND) -> bool {
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    game_pid(pid)
}
pub unsafe fn game_pid(pid: u32) -> bool {
    let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
        return false;
    };
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    let ok = QueryFullProcessImageNameW(
        handle,
        PROCESS_NAME_WIN32,
        PWSTR(buf.as_mut_ptr()),
        &mut len,
    )
    .is_ok();
    let _ = CloseHandle(handle);
    ok && String::from_utf16_lossy(&buf[..len as usize])
        .rsplit('\\')
        .next()
        .is_some_and(|n| n.eq_ignore_ascii_case("Warframe.x64.exe"))
}
unsafe extern "system" fn visit(hwnd: HWND, p: LPARAM) -> BOOL {
    let mut rect = RECT::default();
    if IsWindowVisible(hwnd).as_bool()
        && !IsIconic(hwnd).as_bool()
        && GetClientRect(hwnd, &mut rect).is_ok()
        && rect.right >= 640
        && rect.bottom >= 360
        && game(hwnd)
    {
        *(p.0 as *mut HWND) = hwnd;
        return BOOL(0);
    }
    BOOL(1)
}
pub fn capture(deadline: Instant) -> Result<Frame> {
    unsafe {
        RoInitialize(RO_INIT_MULTITHREADED)?;
        let result = frame(deadline, false).and_then(|s| s.ok_or_else(|| Error::from(E_FAIL)));
        RoUninitialize();
        result
    }
}
pub fn probe() -> bool {
    unsafe {
        if RoInitialize(RO_INIT_MULTITHREADED).is_err() {
            return false;
        }
        let found = matches!(
            frame(Instant::now() + Duration::from_millis(350), true),
            Ok(None)
        );
        RoUninitialize();
        found
    }
}
// Look for paired dark top and bottom borders of the narrow rarity bars.
fn bars(w: usize, h: usize, light: impl Fn(usize, usize) -> i32) -> bool {
    let scale = (w as f64 / 2560.).min(h as f64 / 1440.);
    let sample = |x: f64, y: f64| {
        light(
            (w as f64 / 2. + x * scale).round() as usize,
            (h as f64 / 2. + y * scale).round() as usize,
        )
    };
    let card = |x: f64| {
        [-1., 1.].iter().all(|dir| {
            (0..10)
                .filter(|i| {
                    let col = x + dir * (45. + 10. * (*i as f64));
                    let outer = sample(col, -92.).min(sample(col, -72.));
                    let top = sample(col, -87.).min(sample(col, -88.));
                    let bottom = sample(col, -78.).min(sample(col, -79.));
                    outer - top > 45 && outer - bottom > 45
                })
                .count()
                >= 7
        })
    };
    card(0.) || (card(-162.) && card(162.))
}
#[test]
fn bar_shape() {
    assert!(bars(2560, 1440, |_, y| if (632..=642).contains(&y) {
        120
    } else {
        300
    }));
    assert!(!bars(2560, 1440, |_, _| 180));
}
unsafe fn frame(deadline: Instant, probe: bool) -> Result<Option<Frame>> {
    let mut hwnd = HWND::default();
    let _ = EnumWindows(Some(visit), LPARAM(&mut hwnd as *mut HWND as isize));
    if hwnd.0.is_null() {
        return Err(Error::new(E_HANDLE, "游戏窗口不存在或已最小化"));
    }
    let factory = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
    let item: GraphicsCaptureItem = factory.CreateForWindow(hwnd)?;
    if !game(hwnd) {
        return Err(Error::from(E_HANDLE));
    }
    let (mut dev, mut ctx) = (None, None);
    D3D11CreateDevice(
        None,
        D3D_DRIVER_TYPE_HARDWARE,
        HMODULE::default(),
        D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        None,
        D3D11_SDK_VERSION,
        Some(&mut dev),
        None,
        Some(&mut ctx),
    )?;
    let dev = dev.unwrap();
    let ctx = ctx.unwrap();
    let gpu: IDirect3DDevice =
        CreateDirect3D11DeviceFromDXGIDevice(&dev.cast::<IDXGIDevice>()?)?.cast()?;
    let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        &gpu,
        DirectXPixelFormat::B8G8R8A8UIntNormalized,
        2,
        item.Size()?,
    )?;
    let session = pool.CreateCaptureSession(&item)?;
    let _ = session.SetIsCursorCaptureEnabled(false);
    session.StartCapture()?;
    let start = Instant::now();
    let found = loop {
        if let Ok(f) = pool.TryGetNextFrame() {
            break Some(f);
        }
        if Instant::now() >= deadline || start.elapsed() > Duration::from_millis(700) {
            break None;
        }
        std::thread::sleep(Duration::from_millis(12));
    };
    let _ = session.Close();
    let Some(f) = found else {
        let _ = pool.Close();
        return Err(Error::new(E_FAIL, "游戏窗口未返回画面"));
    };
    let tex: ID3D11Texture2D = f
        .Surface()?
        .cast::<IDirect3DDxgiInterfaceAccess>()?
        .GetInterface()?;
    let mut desc = D3D11_TEXTURE2D_DESC::default();
    tex.GetDesc(&mut desc);
    let (w, h) = (desc.Width, desc.Height);
    if w == 0 || h == 0 || w > 8192 || h > 8192 {
        return Err(Error::from(E_INVALIDARG));
    }
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = 0;
    desc.MiscFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
    let mut dst = None;
    dev.CreateTexture2D(&desc, None, Some(&mut dst))?;
    let dst = dst.unwrap();
    ctx.CopyResource(&dst, &tex);
    let mut map = D3D11_MAPPED_SUBRESOURCE::default();
    ctx.Map(&dst, 0, D3D11_MAP_READ, 0, Some(&mut map))?;
    if map.pData.is_null() || (map.RowPitch as usize) < w as usize * 4 {
        ctx.Unmap(&dst, 0);
        f.Close()?;
        pool.Close()?;
        return Err(Error::from(E_FAIL));
    }
    if probe {
        let hit = bars(w as usize, h as usize, |x, y| {
            let px = (map.pData as *const u8).add(y * map.RowPitch as usize + x * 4);
            *px as i32 + *px.add(1) as i32 + *px.add(2) as i32
        });
        ctx.Unmap(&dst, 0);
        f.Close()?;
        pool.Close()?;
        return if hit {
            Ok(None)
        } else {
            Err(Error::from(E_FAIL))
        };
    }
    // The same decoded-image budget used by the OCR worker, before allocation.
    let count = (w as usize)
        .checked_mul(h as usize)
        .filter(|&n| n <= 40_000_000)
        .and_then(|n| n.checked_mul(3));
    let Some(count) = count else {
        ctx.Unmap(&dst, 0);
        f.Close()?;
        pool.Close()?;
        return Err(Error::from(E_INVALIDARG));
    };
    let mut rgb = Vec::new();
    if rgb.try_reserve_exact(count).is_err() {
        ctx.Unmap(&dst, 0);
        f.Close()?;
        pool.Close()?;
        return Err(Error::from(E_OUTOFMEMORY));
    }
    for y in 0..h {
        let row = std::slice::from_raw_parts(
            (map.pData as *const u8).add((y * map.RowPitch) as usize),
            w as usize * 4,
        );
        append_rgb(row, &mut rgb);
    }
    ctx.Unmap(&dst, 0);
    f.Close()?;
    pool.Close()?;
    Ok(Some(Frame {
        rgb,
        width: w as usize,
        height: h as usize,
    }))
}
fn append_rgb(row: &[u8], out: &mut Vec<u8>) {
    for px in row.chunks_exact(4) {
        out.extend_from_slice(&[px[2], px[1], px[0]]);
    }
}
#[test]
fn bgra_color_order_and_existing_rgb_buffer() {
    let mut rgb = vec![1, 2, 3];
    append_rgb(&[10, 20, 30, 255, 40, 50, 60, 0], &mut rgb);
    assert_eq!(rgb, [1, 2, 3, 30, 20, 10, 60, 50, 40]);
}
// Only the explicit debug legacy adapter needs a temporary image file.
#[cfg(all(feature = "legacy-ocr-dev", debug_assertions))]
pub(crate) fn legacy_snapshot(frame: Frame) -> Result<Shot> {
    static ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let path = std::env::temp_dir().join(format!(
        "aa-wgc-{}-{}-{}.png",
        std::process::id(),
        crate::now_ms(),
        ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    let file = std::fs::File::create_new(&path).map_err(|_| Error::from(E_FAIL))?;
    let shot = Shot(path);
    let mut enc = png::Encoder::new(
        std::io::BufWriter::new(file),
        frame.width as u32,
        frame.height as u32,
    );
    enc.set_color(png::ColorType::Rgb);
    enc.set_compression(png::Compression::Fastest);
    let mut writer = enc.write_header().map_err(|_| Error::from(E_FAIL))?;
    writer
        .write_image_data(&frame.rgb)
        .map_err(|_| Error::from(E_FAIL))?;
    writer.finish().map_err(|_| Error::from(E_FAIL))?;
    Ok(shot)
}

fn layout(w: i32, h: i32, n: i32, dpi: f64) -> (i32, i32, i32, i32) {
    let scale = (w as f64 / 2560.).min(h as f64 / 1440.);
    let width = ((324. * scale).max(dpi * 185.) * n.clamp(1, 4) as f64).min(w as f64 - 12.) as i32;
    let height = (dpi * 156.).min(h as f64 * 0.31) as i32;
    let top = (h / 2 + (112. * scale) as i32).min(h - height - 6);
    ((w - width) / 2, top, width, height)
}
pub fn place_overlay(win: &tauri::WebviewWindow, n: usize) {
    unsafe {
        let mut hwnd = HWND::default();
        let _ = EnumWindows(Some(visit), LPARAM(&mut hwnd as *mut HWND as isize));
        let mut rect = RECT::default();
        let mut origin = POINT::default();
        if hwnd.0.is_null()
            || GetClientRect(hwnd, &mut rect).is_err()
            || !windows::Win32::Graphics::Gdi::ClientToScreen(hwnd, &mut origin).as_bool()
        {
            return;
        }
        let dpi = windows::Win32::UI::HiDpi::GetDpiForWindow(hwnd).max(96) as f64 / 96.;
        let (x, y, w, h) = layout(rect.right, rect.bottom, n as i32, dpi);
        let _ = win.set_position(tauri::PhysicalPosition::new(origin.x + x, origin.y + y));
        let _ = win.set_size(tauri::PhysicalSize::new(w as u32, h as u32));
    }
}
#[test]
fn overlay_below_names() {
    assert_eq!(layout(2560, 1440, 4, 1.), (632, 832, 1296, 156));
    for (w, h) in [(1280, 720), (1920, 1080), (3440, 1440)] {
        let (x, y, width, height) = layout(w, h, 4, 1.25);
        assert!(x >= 0 && x + width <= w && y > h * 56 / 100 && y + height < h);
    }
}
