use std::io::Cursor;

use image::{GenericImageView, ImageDecoder, ImageEncoder, ImageFormat, ImageReader, Limits};
use image::codecs::png::{CompressionType, FilterType, PngEncoder};

const MAX_INPUT_BYTES: usize = 5 * 1024 * 1024;
const MAX_SIDE: u32 = 4096;
const MAX_PIXELS: u64 = 8_000_000;
const MAX_OUTPUT_BYTES: usize = 5 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageError {
    InvalidSize,
    InvalidType,
    InvalidImage,
    InvalidDimensions,
}

pub struct NormalizedImage {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

pub struct DecodedDimensions(pub u32, pub u32);

fn decode_error(error: image::ImageError) -> ImageError {
    if matches!(error, image::ImageError::Limits(_)) { ImageError::InvalidDimensions } else { ImageError::InvalidImage }
}

pub fn normalize_image(bytes: &[u8], declared_mime: &str) -> Result<NormalizedImage, ImageError> {
    normalize_image_for_edge(bytes, declared_mime, None).map(|(image, _)| image)
}

pub fn normalize_image_for_edge(bytes: &[u8], declared_mime: &str, output_side: Option<u32>) -> Result<(NormalizedImage, DecodedDimensions), ImageError> {
    if bytes.is_empty() || bytes.len() > MAX_INPUT_BYTES {
        return Err(ImageError::InvalidSize);
    }
    let expected = match declared_mime {
        "image/jpeg" => ImageFormat::Jpeg,
        "image/png" => ImageFormat::Png,
        "image/webp" => ImageFormat::WebP,
        _ => return Err(ImageError::InvalidType),
    };
    if image::guess_format(bytes).ok() != Some(expected) {
        return Err(ImageError::InvalidType);
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(64 * 1024 * 1024);
    let mut reader = ImageReader::with_format(Cursor::new(bytes), expected);
    reader.limits(limits.clone());
    let mut decoder = reader.into_decoder().map_err(decode_error)?;
    let (width, height) = decoder.dimensions();
    let decoded = DecodedDimensions(width, height);
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(ImageError::InvalidDimensions);
    }
    let orientation = decoder.orientation().map_err(|_| ImageError::InvalidImage)?;
    decoder.set_limits(limits).map_err(|_| ImageError::InvalidImage)?;
    if decoder.total_bytes() > 64 * 1024 * 1024 {
        return Err(ImageError::InvalidDimensions);
    }
    let mut image = image::DynamicImage::from_decoder(decoder).map_err(|_| ImageError::InvalidImage)?;
    image.apply_orientation(orientation);
    if let Some(side) = output_side {
        if image.width() > side || image.height() > side {
            image = image.thumbnail(side, side);
        }
        let (width, height) = image.dimensions();
        let (pixels, color) = if image.color().has_alpha() { (image.into_rgba8().into_raw(), image::ExtendedColorType::Rgba8) }
            else { (image.into_rgb8().into_raw(), image::ExtendedColorType::Rgb8) };
        let mut bytes = Vec::new();
        PngEncoder::new_with_quality(&mut bytes, CompressionType::Fast, FilterType::Paeth)
            .write_image(&pixels, width, height, color).map_err(|_| ImageError::InvalidImage)?;
        if bytes.len() > MAX_OUTPUT_BYTES { return Err(ImageError::InvalidSize); }
        return Ok((NormalizedImage { bytes, width, height }, decoded));
    }
    let (width, height) = image.dimensions();
    let mut output = Cursor::new(Vec::new());
    image.write_to(&mut output, ImageFormat::Png).map_err(|_| ImageError::InvalidImage)?;
    let bytes = output.into_inner();
    if bytes.len() > MAX_OUTPUT_BYTES {
        return Err(ImageError::InvalidSize);
    }
    Ok((NormalizedImage { bytes, width, height }, decoded))
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use image::{DynamicImage, ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};

    use super::{ImageError, MAX_INPUT_BYTES, normalize_image, normalize_image_for_edge};

    fn encoded(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
        let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(width, height, Rgb([25, 120, 210])));
        let mut output = Cursor::new(Vec::new());
        image.write_to(&mut output, format).expect("encode fixture");
        output.into_inner()
    }

    fn png() -> Vec<u8> { encoded(12, 8, ImageFormat::Png) }

    #[test]
    fn validates_and_normalizes_actual_image_bytes() {
        let result = normalize_image(&png(), "image/png").expect("valid image");
        assert_eq!((result.width, result.height), (12, 8));
        assert_eq!(image::guess_format(&result.bytes).expect("format"), ImageFormat::Png);
        assert_eq!(image::load_from_memory(&result.bytes).expect("decode").to_rgb8().get_pixel(0, 0).0, [25, 120, 210]);
    }

    #[test]
    fn rejects_invalid_type_signature_size_and_truncated_images() {
        assert!(matches!(normalize_image(&png(), "image/jpeg"), Err(ImageError::InvalidType)));
        assert!(matches!(normalize_image(&png(), "image/svg+xml"), Err(ImageError::InvalidType)));
        assert!(matches!(normalize_image(&[], "image/png"), Err(ImageError::InvalidSize)));
        assert!(matches!(normalize_image(&vec![0; MAX_INPUT_BYTES + 1], "image/png"), Err(ImageError::InvalidSize)));
        assert!(matches!(normalize_image(&png()[..16], "image/png"), Err(ImageError::InvalidImage)));
        assert!(matches!(normalize_image(&encoded(4097, 1, ImageFormat::Png), "image/png"), Err(ImageError::InvalidDimensions)));
        assert!(matches!(normalize_image(&encoded(3000, 3000, ImageFormat::Png), "image/png"), Err(ImageError::InvalidDimensions)));
    }

    #[test]
    fn stored_scene_photos_stay_small_and_keep_every_pixel() {
        let photo = RgbImage::from_fn(640, 480, |x, y| Rgb([(x / 4) as u8, (y / 3) as u8, ((x + y) / 8) as u8]));
        let mut input = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(photo.clone()).write_to(&mut input, ImageFormat::Png).expect("encode photo");
        let (stored, _) = normalize_image_for_edge(input.get_ref(), "image/png", Some(1120)).expect("stored photo");
        let decoded = image::load_from_memory(&stored.bytes).expect("decode");
        assert_eq!(decoded.color(), image::ColorType::Rgb8);
        assert_eq!(decoded.into_rgb8(), photo);
        assert!(stored.bytes.len() < photo.as_raw().len() / 4, "{} bytes", stored.bytes.len());
        let clear = RgbaImage::from_pixel(8, 8, Rgba([25, 120, 210, 40]));
        let mut input = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(clear.clone()).write_to(&mut input, ImageFormat::Png).expect("encode transparent");
        let (stored, _) = normalize_image_for_edge(input.get_ref(), "image/png", Some(1120)).expect("stored transparent");
        assert_eq!(image::load_from_memory(&stored.bytes).expect("decode").into_rgba8(), clear);
    }

    #[test]
    fn discards_jpeg_metadata_when_normalizing() {
        let input = encoded(12, 8, ImageFormat::Jpeg);
        let marker = b"private-test-metadata";
        let mut tagged = input[..2].to_vec();
        tagged.extend_from_slice(&[0xff, 0xe1, 0, (marker.len() + 2) as u8]);
        tagged.extend_from_slice(marker);
        tagged.extend_from_slice(&input[2..]);
        let result = normalize_image(&tagged, "image/jpeg").expect("valid tagged JPEG");
        assert!(!result.bytes.windows(marker.len()).any(|window| window == marker));
    }
}
