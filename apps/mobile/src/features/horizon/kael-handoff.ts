import type { Language } from '@/lib/preferences';

import type { QuoteStatus } from './content';

export type KaelHandoff = { prompt: string; fresh: boolean } | { service: string };

let pending: KaelHandoff | null = null;

export function handOffToKael(prompt: string, options: { fresh?: boolean } = {}): void {
  const text = prompt.trim();
  pending = text === '' ? null : { prompt: text, fresh: options.fresh === true };
}

export function handOffServiceEntry(categoryId: string): void {
  pending = { service: categoryId };
}

export function takeKaelHandoff(): KaelHandoff | null {
  const handoff = pending;
  pending = null;
  return handoff;
}

export function consumeKaelHandoff(): string | null {
  const handoff = takeKaelHandoff();
  return handoff !== null && 'prompt' in handoff ? handoff.prompt : null;
}

export const helpPrompt: Readonly<Record<Language, string>> = { vi: 'Kael ơi, mình cần giúp khi dùng NestScout.', en: 'Hi Kael, I need help using NestScout.' };

export function requestPrompt(request: { title: string; status: string; nextAction: string; orderReference?: string }): string {
  if (request.orderReference) return `Kael ơi, kiểm tra giúp mình đơn ${request.orderReference}. Bước tiếp theo là gì?`;
  return `Kael ơi, giúp mình với yêu cầu "${request.title}". Bạn kiểm tra trạng thái mới nhất và cho mình biết bước tiếp theo nhé.`;
}

export function quotePrompt(quote: { requestTitle: string; version: number; expired: boolean; status?: QuoteStatus }): string {
  if (quote.status === 'rejected') return `Mình đã từ chối báo giá phiên bản ${quote.version} cho "${quote.requestTitle}". Kael báo giá lại giúp mình nhé.`;
  return quote.expired
    ? `Báo giá phiên bản ${quote.version} cho "${quote.requestTitle}" đã hết hạn. Kael giải thích giúp mình cần làm gì để có báo giá mới?`
    : `Kael giải thích giúp mình báo giá phiên bản ${quote.version} cho "${quote.requestTitle}" trước khi mình quyết định.`;
}

export function workerJobPrompt(job: { title: string; stageLabel?: string }): string {
  return `Kael ơi, giúp mình với công việc "${job.title}"${job.stageLabel ? ` (đang ở bước: ${job.stageLabel})` : ''}. Bước tiếp theo của mình là gì?`;
}

export function savedWorkerPrompt(worker: { name: string; trade: string; area: string }): string {
  return `Kael ơi, mình muốn hỏi về thợ đã lưu ${worker.name} (${worker.trade}, ${worker.area}). Mình có thể làm gì với thợ này?`;
}
