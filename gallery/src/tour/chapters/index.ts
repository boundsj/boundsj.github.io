import type { ChapterPlan } from '../film';
import { monolith } from './01-monolith';
import { dive } from './02-dive';
import { breathe } from './03-breathe';
import { power } from './04-power';
import { highway } from './05-highway';
import { metropolis } from './06-metropolis';
import { symphony } from './07-symphony';

/** The film, in order. */
export const PLANS: readonly ChapterPlan[] = [monolith, dive, breathe, power, highway, metropolis, symphony];
