export type BotLeague = 'Beginner' | 'Intermediate' | 'Advanced';

export interface BotPoint {
  h: number;
  v: number;
}

export interface BotMapPiece {
  left: number;
  top: number;
  right: number;
  bottom: number;
  rotation?: number;
}

export interface BotMapLike {
  name?: string;
  floorPieces?: BotMapPiece[];
  lapLine?: { h: number; v: number; rotation?: number; length?: number } | null;
  starts?: { h: number; v: number; angle?: number }[];
  laps?: number;
  racetrack?: boolean;
}

export interface BotPath {
  pts: BotPoint[];
  cum: number[];
  total: number;
  /** Distance back from the finish line to the starting grid (map pixels). */
  gridLead: number;
  /** Speed-limit factor for each segment pts[i] -> pts[i+1]: 1 straight, <1 corner. */
  segFactor: number[];
}

export interface BotSpeedProfile {
  path: BotPath;
  league: BotLeague;
  laps: number;
  topSpeedUnits: number;
  topSpeedPx: number;
  speeds: Float64Array;
  stepPx: number;
  lapTimeSec: number;
  raceTimeSec: number;
  baseRaceMs: number;
  raceDistance: number;
  gridLeadTimeSec: number;
  distanceAtTimeSec(t: number): number;
}

export const BOT_SPEED_TO_MAP_PX: number;
export const BOT_TOP_SPEED_BY_LEAGUE: Readonly<Record<BotLeague, number>>;
export const BOT_PACE_BY_LEAGUE: Readonly<Record<BotLeague, readonly number[]>>;
export const BOT_CORNER_MIN_FACTOR: number;
export const BOT_CORNER_DEGREE_LOSS: number;
export const BOT_ACCEL_PX: number;
export const BOT_DECEL_PX: number;
export const BOT_FALLBACK_RACE_MS: number;
export const BUILT_IN_TRACK_NAMES: readonly string[];

export function builtInTrackGeometry(name: string): BotMapLike | null;
export function botPaceTimeScale(league: string, pace: number): number;
export function buildBotPath(map: BotMapLike | null | undefined): BotPath | null;
export function pathDistanceNear(path: Pick<BotPath, 'pts' | 'cum'>, h: number, v: number): number;
export function buildBotSpeedProfile(map: BotMapLike | null | undefined, league: string): BotSpeedProfile | null;
export function botRaceTimeMs(profile: BotSpeedProfile, pace: number): number;
export function botFallbackRaceTimeMs(league: string, pace: number): number;
export function botDistanceAtElapsed(profile: BotSpeedProfile, elapsedMs: number, raceMs?: number): number;
export function botPathPose(path: BotPath, dist: number): { h: number; v: number; r: number };
