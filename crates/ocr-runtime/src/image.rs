use crate::{Error, Result};
use std::{
    fs::File,
    io::{Cursor, Read},
    path::Path,
};
use zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};
use zune_jpeg::JpegDecoder;

pub(crate) struct Image {
    pub rgb: Vec<u8>,
    pub w: usize,
    pub h: usize,
}
impl Image {
    pub(crate) fn from_rgb(rgb: Vec<u8>, w: usize, h: usize) -> Result<Self> {
        let expected = pixels(w, h)?.checked_mul(3).ok_or_else(Error::limited)?;
        if rgb.len() != expected {
            return Err(Error::invalid("RGB8 截图字节长度不匹配"));
        }
        Ok(Self { rgb, w, h })
    }
}
fn pixels(w: usize, h: usize) -> Result<usize> {
    w.checked_mul(h)
        .filter(|&n| n > 0 && n <= 40_000_000)
        .ok_or_else(Error::limited)
}
const MAX_FILE: usize = 160_000_000;
pub(crate) fn read(path: &Path) -> Result<Image> {
    let file = File::open(path).map_err(|_| Error::invalid("无法读取截图"))?;
    if file
        .metadata()
        .map_err(|_| Error::invalid("无法读取截图"))?
        .len()
        > MAX_FILE as u64
    {
        return Err(Error::limited());
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Error::invalid("无法读取截图"))?;
    if bytes.len() > MAX_FILE {
        return Err(Error::limited());
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        decode_png(&bytes)
    } else if bytes.starts_with(&[0xff, 0xd8]) {
        decode_jpeg(&bytes)
    } else {
        Err(Error::invalid("请选择 PNG 或 JPEG 截图"))
    }
}
fn decode_png(bytes: &[u8]) -> Result<Image> {
    let mut dec = png::Decoder::new(Cursor::new(bytes));
    dec.set_limits(png::Limits { bytes: 200_000_000 });
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec
        .read_info()
        .map_err(|_| Error::invalid("PNG 解码失败"))?;
    let (w, h) = (reader.info().width as usize, reader.info().height as usize);
    let n = pixels(w, h)?;
    let size = reader
        .output_buffer_size()
        .filter(|&s| s <= n * 4)
        .ok_or_else(Error::limited)?;
    let mut data = vec![0; size];
    let info = reader
        .next_frame(&mut data)
        .map_err(|_| Error::invalid("PNG 解码失败"))?;
    if info.width as usize != w || info.height as usize != h {
        return Err(Error::invalid("暂不支持局部动画帧"));
    }
    data.truncate(info.buffer_size());
    use png::ColorType::*;
    let rgb = match info.color_type {
        Rgb => data,
        Rgba => data
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|c| [c[0], c[1], c[2]])
            .collect(),
        Grayscale => data.iter().flat_map(|&v| [v; 3]).collect(),
        GrayscaleAlpha => data
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|c| [c[0]; 3])
            .collect(),
        Indexed => return Err(Error::invalid("PNG 调色板解码失败")),
    };
    if rgb.len() != n * 3 {
        return Err(Error::invalid("PNG 尺寸不匹配"));
    }
    Ok(Image { rgb, w, h })
}
fn decode_jpeg(bytes: &[u8]) -> Result<Image> {
    let opts = DecoderOptions::default()
        .set_max_width(40000)
        .set_max_height(40000)
        .jpeg_set_out_colorspace(ColorSpace::RGB);
    let mut dec = JpegDecoder::new_with_options(ZCursor::new(bytes), opts);
    dec.decode_headers()
        .map_err(|_| Error::invalid("JPEG 解码失败"))?;
    let info = dec
        .info()
        .ok_or_else(|| Error::invalid("JPEG 无有效尺寸"))?;
    let (w, h) = (info.width as usize, info.height as usize);
    let n = pixels(w, h)?;
    let rgb = dec.decode().map_err(|_| Error::invalid("JPEG 解码失败"))?;
    if rgb.len() != n * 3 {
        return Err(Error::invalid("JPEG 色彩空间不兼容"));
    }
    Ok(Image { rgb, w, h })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_overflow_and_broken_data() {
        assert!(pixels(usize::MAX, 2).is_err());
        assert!(pixels(20000, 20000).is_err());
        assert!(decode_png(b"broken").is_err());
        assert!(decode_jpeg(b"broken").is_err());
    }
    #[test]
    fn png_rgba_preserves_rgb_without_alpha() {
        let mut png = Vec::new();
        let mut enc = png::Encoder::new(&mut png, 2, 1);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().unwrap();
        writer
            .write_image_data(&[2, 3, 5, 0, 11, 13, 17, 255])
            .unwrap();
        drop(writer);
        assert_eq!(decode_png(&png).unwrap().rgb, vec![2, 3, 5, 11, 13, 17]);
    }
}
