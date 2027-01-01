#![recursion_limit = "256"]

#[cfg(any(target_arch = "wasm32", test))]
#[path = "../../durable/src/media.rs"]
mod media;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/calendar.rs"]
mod calendar;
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
#[path = "../../durable/src/customer_terms.rs"]
mod customer_terms;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/phrasing.rs"]
mod phrasing;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/denials.rs"]
mod denials;
#[cfg(target_arch = "wasm32")]
#[path = "../../durable/src/impatience.rs"]
mod impatience;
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
#[cfg(target_arch = "wasm32")]
mod serving;
#[cfg(any(target_arch = "wasm32", test))]
mod pricing;
#[cfg(any(target_arch = "wasm32", test))]
mod provider;
