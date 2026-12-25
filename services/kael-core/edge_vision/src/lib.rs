#[path = "../../durable/src/media.rs"]
mod media;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/community_screen.rs"]
mod community_screen;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/domain_contract.rs"]
mod domain_contract;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/order_reference.rs"]
mod order_reference;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/denials.rs"]
mod denials;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/job_measure.rs"]
mod job_measure;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/market_evidence.rs"]
mod market_evidence;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/photo_evidence.rs"]
mod photo_evidence;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/photo_step.rs"]
mod photo_step;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/knowledge.rs"]
mod knowledge;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/memory.rs"]
mod memory;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/policy.rs"]
mod policy;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/tasks.rs"]
mod tasks;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/util.rs"]
mod util;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/reading.rs"]
mod reading;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/understanding.rs"]
mod understanding;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/source_check.rs"]
mod source_check;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/vietnam.rs"]
mod vietnam;
#[cfg(target_arch = "wasm32")]
mod agent;
mod pricing;
mod provider;

use std::cell::RefCell;

struct Buffers {
    input: Vec<u8>,
    output: Vec<u8>,
    request: Vec<u8>,
    encoded_request: Vec<u8>,
    photos: Vec<Vec<u8>>,
    max_output: u64,
    width: u32,
    height: u32,
    decoded_width: u32,
    decoded_height: u32,
}

impl Buffers {
    const fn new() -> Self {
        Self { input: Vec::new(), output: Vec::new(), request: Vec::new(), encoded_request: Vec::new(), photos: Vec::new(), max_output: 0,
            width: 0, height: 0, decoded_width: 0, decoded_height: 0 }
    }

    fn clear(&mut self) {
        self.input.fill(0);
        self.output.fill(0);
        self.request.fill(0);
        self.encoded_request.fill(0);
        self.input.clear();
        self.output.clear();
        self.request.clear();
        self.encoded_request.clear();
        self.max_output = 0;
        self.width = 0;
        self.height = 0;
        self.decoded_width = 0;
        self.decoded_height = 0;
    }

    fn clear_photos(&mut self) {
        for photo in &mut self.photos { photo.fill(0); }
        self.photos.clear();
    }

    fn encoded(&mut self, built: Option<(Vec<u8>, u64)>) -> usize {
        self.encoded_request.fill(0);
        self.encoded_request.clear();
        self.max_output = 0;
        if let Some((body, max_output)) = built {
            self.encoded_request = body;
            self.max_output = max_output;
        }
        self.encoded_request.len()
    }
}

thread_local! { static BUFFERS: RefCell<Buffers> = const { RefCell::new(Buffers::new()) }; }

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_input(size: usize) -> *mut u8 {
    BUFFERS.with_borrow_mut(|buffers| {
        buffers.clear();
        if size == 0 || size > 5 * 1024 * 1024 { return std::ptr::null_mut(); }
        buffers.input.resize(size, 0);
        buffers.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_normalize(kind: u32) -> usize {
    BUFFERS.with_borrow_mut(|buffers| {
        buffers.output.fill(0);
        buffers.output.clear();
        buffers.width = 0;
        buffers.height = 0;
        buffers.decoded_width = 0;
        buffers.decoded_height = 0;
        let mime = match kind { 1 => "image/png", 2 => "image/jpeg", 3 => "image/webp", _ => return 0 };
        let Ok((image, media::DecodedDimensions(decoded_width, decoded_height))) = media::normalize_image_for_edge(&buffers.input, mime, Some(1120)) else { return 0 };
        buffers.decoded_width = decoded_width;
        buffers.decoded_height = decoded_height;
        buffers.width = image.width;
        buffers.height = image.height;
        buffers.output = image.bytes;
        buffers.output.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_output() -> *const u8 { BUFFERS.with_borrow(|buffers| buffers.output.as_ptr()) }

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_width() -> u32 { BUFFERS.with_borrow(|buffers| buffers.width) }

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_height() -> u32 { BUFFERS.with_borrow(|buffers| buffers.height) }

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_decoded_width() -> u32 { BUFFERS.with_borrow(|buffers| buffers.decoded_width) }

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_decoded_height() -> u32 { BUFFERS.with_borrow(|buffers| buffers.decoded_height) }

#[unsafe(no_mangle)]
pub extern "C" fn kael_request_input(size: usize) -> *mut u8 {
    BUFFERS.with_borrow_mut(|buffers| {
        buffers.request.fill(0);
        buffers.encoded_request.fill(0);
        buffers.request.clear();
        buffers.encoded_request.clear();
        if size == 0 || size > 512 * 1024 { return std::ptr::null_mut(); }
        buffers.request.resize(size, 0);
        buffers.request.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_request_build(image_message: usize) -> usize {
    BUFFERS.with_borrow_mut(|buffers| {
        let max_output = serde_json::from_slice::<serde_json::Value>(&buffers.request).ok().and_then(|body| body["max_tokens"].as_u64());
        let built = provider::image_request(&buffers.request, &buffers.output, image_message).zip(max_output);
        buffers.encoded(built)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_photo_keep() -> usize {
    BUFFERS.with_borrow_mut(|buffers| {
        if buffers.output.is_empty() || buffers.photos.len() >= provider::MAX_PHOTOS { return 0; }
        let photo = std::mem::take(&mut buffers.output);
        buffers.photos.push(photo);
        buffers.photos.len()
    })
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn kael_photos_build() -> usize {
    BUFFERS.with_borrow_mut(|buffers| {
        let built = provider::photos_request(&buffers.request, &buffers.photos, photo_step::INSTRUCTION, photo_step::schema());
        buffers.encoded(built)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_request_output() -> *const u8 { BUFFERS.with_borrow(|buffers| buffers.encoded_request.as_ptr()) }

#[unsafe(no_mangle)]
pub extern "C" fn kael_canary_max_reservation(now: u64, checked_at: u64, input_rate: u64, cache_write_rate: u64, output_rate: u64) -> u64 {
    BUFFERS.with_borrow(|buffers| {
        if buffers.encoded_request.is_empty() { return 0; }
        pricing::reservation(now, checked_at, input_rate, cache_write_rate, output_rate, buffers.max_output).unwrap_or(0)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_image_clear() {
    BUFFERS.with_borrow_mut(|buffers| {
        buffers.clear();
        buffers.clear_photos();
    });
}

#[cfg(target_arch = "wasm32")]
fn domain_policy(kind: u32) -> &'static str {
    match kind {
        1 => domain_contract::VISION_POLICY,
        2 => domain_contract::OUTPUT_POLICY,
        3 => domain_contract::REDIRECT,
        4 => domain_contract::OUTLET_HAZARD_REPLY,
        5 => reading::POLICY,
        6 => domain_contract::SERVING_POLICY,
        7 => domain_contract::CLARIFY,
        8 => domain_contract::REVIEW_WITHHELD,
        _ => "",
    }
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn kael_agent_eval() -> usize {
    BUFFERS.with_borrow_mut(|buffers| {
        buffers.encoded_request.fill(0);
        buffers.encoded_request.clear();
        let Ok(input) = serde_json::from_slice(&buffers.request) else { return 0 };
        let Some(result) = agent::evaluate(&input) else { return 0 };
        let Ok(encoded) = serde_json::to_vec(&result) else { return 0 };
        if encoded.len() > 512 * 1024 { return 0; }
        buffers.encoded_request = encoded;
        buffers.encoded_request.len()
    })
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn kael_domain_text(kind: u32) -> *const u8 { domain_policy(kind).as_ptr() }

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn kael_domain_text_size(kind: u32) -> usize { domain_policy(kind).len() }

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn kael_domain_allows_reply() -> u32 {
    BUFFERS.with_borrow(|buffers| {
        u32::from(buffers.request.len() <= 32 && std::str::from_utf8(&buffers.request).is_ok_and(domain_contract::allows_reply))
    })
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn kael_domain_active_outlet_hazard() -> u32 {
    BUFFERS.with_borrow(|buffers| {
        u32::from(buffers.request.len() <= 16_384
            && std::str::from_utf8(&buffers.request).is_ok_and(domain_contract::active_outlet_hazard))
    })
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use image::{DynamicImage, ImageFormat, Rgb, RgbImage};

    use super::{BUFFERS, kael_image_clear, kael_image_height, kael_image_input, kael_image_normalize, kael_image_width, kael_photo_keep};

    #[test]
    fn abi_normalizes_and_clears_image_state() {
        let input = DynamicImage::ImageRgb8(RgbImage::from_pixel(2, 3, Rgb([31, 120, 210])));
        let mut encoded = Cursor::new(Vec::new());
        input.write_to(&mut encoded, ImageFormat::Png).expect("encode image");
        let bytes = encoded.into_inner();
        assert!(!kael_image_input(bytes.len()).is_null());
        BUFFERS.with_borrow_mut(|buffers| buffers.input.copy_from_slice(&bytes));
        assert!(kael_image_normalize(1) > 0);
        assert_eq!((kael_image_width(), kael_image_height()), (2, 3));
        assert_eq!(kael_image_normalize(2), 0);
        assert_eq!((kael_image_width(), kael_image_height()), (0, 0));
        BUFFERS.with_borrow(|buffers| assert!(buffers.output.is_empty()));
        kael_image_clear();
        BUFFERS.with_borrow(|buffers| assert!(buffers.input.is_empty()));
        assert!(kael_image_input(5 * 1024 * 1024 + 1).is_null());
    }

    #[test]
    fn at_most_three_normalized_photos_are_kept_until_the_state_is_cleared() {
        let input = DynamicImage::ImageRgb8(RgbImage::from_pixel(2, 3, Rgb([31, 120, 210])));
        let mut encoded = Cursor::new(Vec::new());
        input.write_to(&mut encoded, ImageFormat::Png).expect("encode image");
        let bytes = encoded.into_inner();
        assert_eq!(kael_photo_keep(), 0);
        let load = || {
            assert!(!kael_image_input(bytes.len()).is_null());
            BUFFERS.with_borrow_mut(|buffers| buffers.input.copy_from_slice(&bytes));
            assert!(kael_image_normalize(1) > 0);
        };
        for expected in [1, 2, 3, 0] {
            load();
            assert_eq!(kael_photo_keep(), expected);
        }
        kael_image_clear();
        BUFFERS.with_borrow(|buffers| assert!(buffers.photos.is_empty()));
    }
}
