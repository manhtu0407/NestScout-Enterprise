export const dispatchServiceIds = ['electric', 'water', 'aircon', 'house-cleaning', 'sofa', 'minor-repair', 'other', 'paint'] as const;

export type DispatchServiceId = typeof dispatchServiceIds[number];

export const selectableServiceIds: readonly DispatchServiceId[] = dispatchServiceIds.filter(id => id !== 'paint');

export function isDispatchServiceId(value: unknown): value is DispatchServiceId {
  return typeof value === 'string' && (dispatchServiceIds as readonly string[]).includes(value);
}
