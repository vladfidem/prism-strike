export type ResonatorType = 'titan' | 'prism' | 'pulse' | 'spark';
export type Orientation = 'h' | 'v';
export type GameMode = 'ai' | 'hotseat' | 'lan';
export type MatchPhase = 'placement' | 'battle' | 'finished';
export type ShotMark = 'hit' | 'miss' | 'cleared';
export type PlayerIndex = 0 | 1;
export type QuickEmoteId = 'gg' | 'nice' | 'incoming' | 'rematch';

export interface ResonatorSpec {
  readonly type: ResonatorType;
  readonly name: string;
  readonly size: number;
  readonly count: number;
}

export interface GridCoord {
  row: number;
  col: number;
}

export interface PlacedResonator {
  id: string;
  type: ResonatorType;
  size: number;
  row: number;
  col: number;
  orientation: Orientation;
}

export interface BlueprintEntry {
  id: string;
  type: ResonatorType;
  name: string;
  size: number;
}

export interface EchoScanEntry {
  row: number;
  col: number;
  count: number;
  label: string;
}

export interface BoardState {
  resonators: PlacedResonator[];
  shots: Record<string, ShotMark>;
  scans: EchoScanEntry[];
  hitsTaken: number;
  totalSegments: number;
}

export interface PlayerStats {
  shots: number;
  hits: number;
  shattered: number;
  maxCombo: number;
}

export interface PlayerState {
  board: BoardState;
  ready: boolean;
  overdrive: number;
  combo: number;
  stats: PlayerStats;
}

export interface MatchConfig {
  mode: GameMode;
  overdriveEnabled: boolean;
  quickBattle: boolean;
}

export interface MatchState {
  config: MatchConfig;
  phase: MatchPhase;
  activePlayer: PlayerIndex;
  winner: PlayerIndex | null;
  turnNumber: number;
  players: [PlayerState, PlayerState];
}

export type TurnAction =
  | { kind: 'fire'; row: number; col: number }
  | { kind: 'ricochet'; row: number; col: number }
  | { kind: 'scan'; row: number; col: number };

export interface ShotImpact {
  ok: true;
  row: number;
  col: number;
  outcome: 'hit' | 'miss' | 'shattered';
  resonator: PlacedResonator | null;
  clearedCells: GridCoord[];
  defeated: boolean;
  combo: number;
}

export type ActionResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      kind: 'fire' | 'ricochet';
      attacker: PlayerIndex;
      defender: PlayerIndex;
      impacts: ShotImpact[];
      nextPlayer: PlayerIndex;
      winner: PlayerIndex | null;
      overdrive: number;
      combo: number;
    }
  | {
      ok: true;
      kind: 'scan';
      attacker: PlayerIndex;
      defender: PlayerIndex;
      scan: EchoScanEntry;
      nextPlayer: PlayerIndex;
      winner: PlayerIndex | null;
    };

export interface FleetStatusEntry {
  type: ResonatorType;
  name: string;
  size: number;
  total: number;
  remaining: number;
}

export interface PlayerBoardView {
  ready: boolean;
  overdrive: number;
  combo: number;
  hitsTaken: number;
  remainingSegments: number;
  resonators: PlacedResonator[];
  shatteredResonators: PlacedResonator[];
  shots: Record<string, ShotMark>;
  scans: EchoScanEntry[];
  fleetStatus: FleetStatusEntry[];
  stats: PlayerStats;
}

export interface ClientMatchView {
  config: MatchConfig;
  phase: MatchPhase;
  viewerIndex: PlayerIndex;
  activePlayer: PlayerIndex;
  winner: PlayerIndex | null;
  turnNumber: number;
  tension: number;
  self: PlayerBoardView;
  enemy: PlayerBoardView;
}

export const BOARD_SIZE: number;
export const OVERDRIVE_MAX: number;
export const TOTAL_SEGMENTS: number;
export const QUICK_EMOTES: readonly QuickEmoteId[];
export const RESONATOR_CATALOG: readonly ResonatorSpec[];

export function coordKey(row: number, col: number): string;
export function inBounds(row: number, col: number): boolean;
export function clampScanAnchor(row: number, col: number): GridCoord;
export function getResonatorCells(resonator: Pick<PlacedResonator, 'row' | 'col' | 'size' | 'orientation'>): GridCoord[];
export function getPerimeterCells(cells: GridCoord[]): GridCoord[];
export function canPlaceResonator(
  resonators: PlacedResonator[],
  candidate: PlacedResonator,
  ignoreId?: string,
): boolean;
export function validateFleet(resonators: PlacedResonator[]): boolean;
export function cloneFleet(resonators: PlacedResonator[]): PlacedResonator[];
export function createBlueprintIds(): BlueprintEntry[];
export function generateRandomFleet(rng?: () => number): PlacedResonator[];
export function createEmptyBoard(): BoardState;
export function isResonatorShattered(board: BoardState, resonator: PlacedResonator): boolean;
export function createMatchState(config: MatchConfig): MatchState;
export function setPlayerFleet(
  state: MatchState,
  playerIndex: PlayerIndex,
  resonators: PlacedResonator[],
): { ok: true; started: boolean } | { ok: false; reason: string };
export function performAction(
  state: MatchState,
  playerIndex: PlayerIndex,
  action: TurnAction,
  rng?: () => number,
): ActionResult;
export function pickAutoShotCoord(board: BoardState, rng?: () => number): GridCoord | null;
export function forfeitMatch(
  state: MatchState,
  losingPlayerIndex: PlayerIndex,
): { ok: true; winner: PlayerIndex; forfeitedBy: PlayerIndex } | { ok: false; reason: string };
export function summarizeFleetStatus(board: BoardState): FleetStatusEntry[];
export function getTensionLevel(state: MatchState): number;
export function toClientView(
  state: MatchState,
  viewerIndex: PlayerIndex,
  options?: { hideOwnResonators?: boolean; revealEnemyOnFinish?: boolean },
): ClientMatchView;
