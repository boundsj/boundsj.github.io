/**
 * TSL graph code composes hundreds of small untyped-by-nature nodes. Strict types on every
 * intermediate add noise without catching real mistakes, so shader modules import TSL through
 * this one door as `any`. Everything outside shader graphs stays strictly typed.
 */
import * as TSL from 'three/tsl';

export type N = any;
export const T = TSL as unknown as Record<string, N>;
