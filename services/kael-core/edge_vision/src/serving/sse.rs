use std::collections::VecDeque;

use super::host::{Halt, Response, Signal};

pub enum Fault {
    Syntax,
    Halt(Halt),
}

pub struct Events {
    response: Response,
    signal: Signal,
    buffer: Vec<u8>,
    data: Vec<String>,
    ready: VecDeque<String>,
    ended: bool,
}

impl Events {
    pub fn new(response: Response, signal: Signal) -> Self {
        Self { response, signal, buffer: Vec::new(), data: Vec::new(), ready: VecDeque::new(), ended: false }
    }

    pub async fn next(&mut self) -> Result<Option<String>, Fault> {
        loop {
            if self.signal.aborted() { return Err(Fault::Halt(Halt::Aborted)); }
            if let Some(message) = self.ready.pop_front() { return Ok(Some(message)); }
            if self.ended { return if self.buffer.is_empty() && self.data.is_empty() { Ok(None) } else { Err(Fault::Syntax) }; }
            match self.response.chunk(self.signal).await.map_err(Fault::Halt)? {
                Some(bytes) => self.feed(&bytes),
                None => self.ended = true,
            }
        }
    }

    fn feed(&mut self, bytes: &[u8]) {
        self.buffer.extend_from_slice(bytes);
        let mut start = 0;
        while let Some(length) = self.buffer[start..].iter().position(|byte| *byte == b'\n') {
            let line = &self.buffer[start..start + length];
            let line = String::from_utf8_lossy(line.strip_suffix(b"\r").unwrap_or(line)).into_owned();
            start += length + 1;
            if line.is_empty() {
                if !self.data.is_empty() { self.ready.push_back(std::mem::take(&mut self.data).join("\n")); }
            } else if let Some(data) = line.strip_prefix("data:") {
                self.data.push(data.strip_prefix(' ').unwrap_or(data).to_owned());
            }
        }
        self.buffer.drain(..start);
    }
}
