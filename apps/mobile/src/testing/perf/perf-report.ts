import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, Profiler } from 'react';
import type { ComponentType, ProfilerOnRenderCallback } from 'react';

export const perfReportingEnabled = Boolean(process.env.PERF_REPORT_DIR);

export const perfCounters: { citedReply: number; userMessage: number; messageActions: number; composer: number; byId: Record<string, number> } = { citedReply: 0, userMessage: 0, messageActions: 0, composer: 0, byId: {} };

export function resetPerfCounters() {
  perfCounters.citedReply = 0;
  perfCounters.userMessage = 0;
  perfCounters.messageActions = 0;
  perfCounters.composer = 0;
  perfCounters.byId = {};
}

const record: ProfilerOnRenderCallback = (id, _phase, actual) => {
  perfCounters.byId[id] = (perfCounters.byId[id] ?? 0) + actual;
};

export function profiled(id: string, component: ComponentType<never>, props: unknown) {
  return createElement(Profiler, { id, onRender: record }, createElement(component as ComponentType<Record<string, unknown>>, props as Record<string, unknown>));
}

export function writePerfResult(name: string, result: Record<string, unknown>) {
  const directory = process.env.PERF_REPORT_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
}
