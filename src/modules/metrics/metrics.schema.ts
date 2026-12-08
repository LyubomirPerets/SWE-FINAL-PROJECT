import { z } from 'zod';

// Preset ranges only: no free-form dates to parse or validate. Each range is cut into
// buckets for the charts: days for the short ones, weeks for 90 days, months for a year.
export const ranges = {
  '7d': { bucket: 'day', back: '6 days' },
  '30d': { bucket: 'day', back: '29 days' },
  '90d': { bucket: 'week', back: '12 weeks' },
  '12m': { bucket: 'month', back: '11 months' },
} as const;

export type RangeKey = keyof typeof ranges;

export const metricsQuerySchema = z.object({
  range: z.enum(Object.keys(ranges) as [RangeKey, ...RangeKey[]]).default('30d'),
});
