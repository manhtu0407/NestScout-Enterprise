use std::rc::Rc;

use super::model::{ModelRequest, ModelTurn, ProviderError};
use super::pilot::{Meter, Pilot, campaign, rescue};
use super::{anthropic, deepseek};

#[derive(Clone)]
pub enum Provider {
    DeepSeek(deepseek::Config),
    Anthropic(anthropic::Config),
    Campaign { config: deepseek::Config, review: bool, meter: Rc<Meter> },
    Rescue { config: anthropic::Config, meter: Rc<Meter> },
    Pilot(Rc<Pilot>),
    Vision(Rc<super::media::VisionReader>),
}

impl Provider {
    pub fn id(&self) -> &'static str {
        match self {
            Self::DeepSeek(_) | Self::Campaign { .. } | Self::Pilot(_) => "deepseek",
            Self::Anthropic(_) | Self::Rescue { .. } | Self::Vision(_) => "anthropic",
        }
    }

    pub fn model(&self) -> &str {
        match self {
            Self::DeepSeek(config) | Self::Campaign { config, .. } => &config.model,
            Self::Anthropic(config) => &config.model,
            Self::Rescue { .. } | Self::Vision(_) => anthropic::HAIKU,
            Self::Pilot(pilot) => &pilot.model.model,
        }
    }

    pub fn weigh(&self, request: &ModelRequest) -> usize {
        match self {
            Self::DeepSeek(config) | Self::Campaign { config, .. } => deepseek::request_body(config, request).to_string().len(),
            Self::Anthropic(config) | Self::Rescue { config, .. } => anthropic::request_body(config, request).to_string().len(),
            Self::Pilot(pilot) => deepseek::request_body(&pilot.model, request).to_string().len(),
            Self::Vision(_) => 0,
        }
    }

    pub async fn complete(&self, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
        match self {
            Self::DeepSeek(config) => deepseek::complete(config, request, on_text).await,
            Self::Anthropic(config) => anthropic::complete(config, request, on_text).await,
            Self::Campaign { config, review, meter } => campaign(config, *review, meter, request, on_text).await,
            Self::Rescue { config, meter } => rescue(config, meter, request, on_text).await,
            Self::Pilot(pilot) => pilot.complete(request, on_text).await,
            Self::Vision(reader) => Box::pin(reader.complete(request, on_text)).await,
        }
    }
}
