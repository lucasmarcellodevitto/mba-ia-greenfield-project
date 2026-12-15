import type { ValueTransformer } from 'typeorm';

/**
 * `pg` returns `bigint` and `numeric` columns as strings to avoid precision
 * loss. Values handled here (byte sizes up to 10 GiB, durations) fit safely
 * in a JS number, so they are exposed as `number`.
 */
export const numericTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};
