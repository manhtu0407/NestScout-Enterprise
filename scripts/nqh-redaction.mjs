import { StringDecoder } from 'node:string_decoder';

const secretPatterns = Object.freeze([
  /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{12,}/,
  /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{12,}/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[bp]-[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}/,
]);
const keyedSecret = /(\b[\w.-]*(?:api[_-]?key|secret|token|password|passwd|authorization|service[_-]?role|bearer|credential)[\w.-]*["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',}]+/gi;

export function redactText(text) {
  const tokens = secretPatterns.reduce((value, pattern) => value.replace(new RegExp(pattern.source, 'g'), '[REDACTED]'), text);
  return tokens.replace(keyedSecret, '$1[REDACTED]');
}

const keyTail = /(?:[:=]\s*["']?|(?:bearer|api[_-]?key|secret|token|password|passwd|authorization|service[_-]?role|credential)[\w.-]*["']?)$/i;

export function createStreamRedactor(write, { hardCap = 16384, holdBack = 4096 } = {}) {
  const decoder = new StringDecoder('utf8');
  const delimiter = /[\s,;"'<>(){}[\]]/;
  const forceAt = hardCap * 64;
  const maskWidth = 512;
  let pending = '';
  let nextAttempt = hardCap;
  let backoff = false;
  let maskLeading = false;
  let hasNewline = false;
  const spaceRun = 4096;
  let collapse = false;
  let tailRun = 0;
  const dangling = cut => {
    let end = cut;
    let walked = 0;
    while (end > 0 && /\s/.test(pending[end - 1])) {
      end -= 1;
      walked += 1;
      if (walked > spaceRun) return true;
    }
    return end > 0 && keyTail.test(pending.slice(Math.max(0, end - 1024), end));
  };
  const collapseDangling = () => {
    const end = pending.length - tailRun;
    if (tailRun <= spaceRun || end === 0 || !keyTail.test(pending.slice(Math.max(0, end - 1024), end))) return false;
    pending = `${pending.slice(0, end)} `;
    tailRun = 1;
    collapse = true;
    hasNewline = pending.includes('\n');
    return true;
  };
  const joinable = (cut, whole) => redactText(pending.slice(0, cut)) + redactText(pending.slice(cut)) === whole;
  const safeCut = () => {
    if (backoff ? pending.length < nextAttempt : !hasNewline && pending.length < nextAttempt) return 0;
    const whole = redactText(pending);
    let cut = pending.lastIndexOf('\n') + 1;
    let attempts = 0;
    while (cut > 0 && attempts < 64 && (dangling(cut) || !joinable(cut, whole))) {
      cut = pending.lastIndexOf('\n', cut - 2) + 1;
      attempts += 1;
    }
    if (cut > 0 && attempts < 64) return cut;
    let candidate = pending.length - holdBack;
    for (let step = 0; step < 400 && candidate > 0; step += 1) {
      while (candidate > 0 && !delimiter.test(pending[candidate - 1])) candidate -= 1;
      if (candidate <= 0) break;
      if (!dangling(candidate) && joinable(candidate, whole)) return candidate;
      candidate -= 1;
    }
    backoff = true;
    nextAttempt = Math.min(Math.ceil(pending.length * 1.5), forceAt);
    return 0;
  };
  const flush = final => {
    if (!final && tailRun > spaceRun && collapseDangling()) return;
    let cut = final ? pending.length : safeCut();
    let forced = false;
    if (!final && cut <= 0 && pending.length > forceAt) {
      const whole = redactText(pending);
      let tries = 0;
      for (let position = pending.length - holdBack + 1; position < pending.length && tries < 16; position += 1) {
        if (!delimiter.test(pending[position - 1])) continue;
        tries += 1;
        if (!dangling(position) && joinable(position, whole)) {
          cut = position;
          break;
        }
      }
      if (cut <= 0) {
        cut = pending.length - holdBack;
        forced = true;
      }
    }
    if (cut <= 0) return;
    let head = pending.slice(0, cut);
    if (maskLeading) {
      let end = 0;
      while (end < head.length && end < maskWidth && !delimiter.test(head[end])) end += 1;
      while (end < head.length && end < maskWidth && /\s/.test(head[end])) end += 1;
      while (end < head.length && end < maskWidth && !delimiter.test(head[end])) end += 1;
      head = `[REDACTED]${head.slice(end)}`;
      maskLeading = false;
    }
    if (forced) {
      let start = head.length;
      const floor = Math.max(0, head.length - 4096);
      while (start > floor && !delimiter.test(head[start - 1])) start -= 1;
      if (start <= floor) start = Math.max(0, head.length - maskWidth);
      head = `${head.slice(0, start)}[REDACTED]`;
      maskLeading = true;
    }
    write(redactText(head));
    pending = pending.slice(cut);
    tailRun = Math.min(tailRun, pending.length);
    hasNewline = pending.includes('\n');
    nextAttempt = hardCap;
    backoff = false;
  };
  return {
    push(chunk) {
      let text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
      if (collapse) {
        text = text.replace(/^\s+/, '');
        if (text.length === 0) return;
        collapse = false;
      }
      if (text.includes('\n')) {
        hasNewline = true;
        backoff = false;
      }
      const trailing = /\s*$/.exec(text)[0].length;
      tailRun = trailing === text.length ? tailRun + trailing : trailing;
      pending += text;
      flush(false);
    },
    end() { pending += decoder.end(); flush(true); },
  };
}

export function containsSecret(text) {
  return redactText(text) !== text;
}
