// The trades the business offers. `key` is stored on customers and jobs; `name` is the
// matching row in the services catalog (src/db/seeds/seedService.sql), which a customer
// is subscribed to when they're converted into an account.
export const trades = [
  { key: 'hvac', name: 'HVAC' },
  { key: 'garage_door', name: 'Garage Door' },
  { key: 'painting_interior', name: 'Interior Painting' },
  { key: 'painting_exterior', name: 'Exterior Painting' },
  { key: 'plumbing', name: 'Plumbing' },
  { key: 'flooring', name: 'Flooring' },
  { key: 'tree', name: 'Tree Services' },
  { key: 'lawn', name: 'Lawn Services' },
] as const;

export type TradeKey = (typeof trades)[number]['key'];

export const tradeKeys = trades.map((t) => t.key) as [TradeKey, ...TradeKey[]];

export function tradeName(key: TradeKey): string {
  return trades.find((t) => t.key === key)!.name;
}
