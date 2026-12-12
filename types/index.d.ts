export type Point2D = [x: number, z: number];
export type Segment2D = [from: Point2D, to: Point2D];

export const M_PER_IN: number;
export const M_PER_FT: number;

export interface ClearanceThresholds {
  readonly doorClearanceM: number;
  readonly kitchenAisleM: number;
  readonly diningPulloutM: number;
  readonly primaryWalkwayM: number;
  readonly coffeeReachMinM: number;
  readonly coffeeReachMaxM: number;
  readonly coffeeReachIdealMinM: number;
  readonly coffeeReachIdealMaxM: number;
  readonly wallTrimToleranceM: number;
  readonly elevationCutoffM: number;
}

export const THRESHOLDS: ClearanceThresholds;

export interface WallAssembly {
  /** Signed arc sweep angle in degrees for curved walls. */
  sweep?: number;
}

export interface WallSpec {
  id: string;
  start: Point2D;
  end: Point2D;
  height?: number;
  thickness?: number;
  assembly?: WallAssembly;
}

export interface OpeningSpec {
  id: string;
  type: 'door' | 'window' | string;
  /** Wall index (0=back, 1=right, 2=front, 3=left) for rectangular rooms. */
  wall?: number;
  /** Explicit wall id (e.g. "wall-0" or scanned wall id). */
  wallId?: string;
  /** Distance in metres from wall.start to the opening's near edge. */
  offset: number;
  /** Opening span width in metres. */
  width: number;
  height?: number;
  sill?: number;
}

export interface RoomPlanZone {
  floor: Point2D[];
}

export interface RoomPlan {
  walls: WallSpec[];
  openings?: OpeningSpec[];
  floor?: Point2D[];
  zones?: RoomPlanZone[];
}

export type FurnitureType =
  | 'sofa'
  | 'sectional'
  | 'coffee_table'
  | 'bed'
  | 'bunk_bed'
  | 'kitchen_island'
  | 'kitchen_counter'
  | 'kitchen_sink'
  | 'stove'
  | 'fridge'
  | 'table'
  | 'round_table'
  | 'bar_table'
  | 'rug'
  | (string & {});

export interface FurnitureItem {
  id: string;
  type: FurnitureType;
  name?: string;
  /** Plan centre X in metres. */
  x: number;
  /** Plan centre Z in metres. */
  z: number;
  /** Footprint width in metres (along local +u). */
  width: number;
  /** Footprint depth in metres (along local +v). */
  depth: number;
  /** Optional height in metres. */
  height?: number;
  /** Counter-clockwise rotation in degrees about +Y (default 0). */
  rotation?: number;
  /** Height off the floor in metres; items >= 0.25m are treated as wall-mounted and ignored. */
  elevation?: number;
}

export interface RoomSpec {
  name?: string;
  /** Room width in metres (required when `plan.walls` is not provided). */
  width?: number;
  /** Room depth in metres (required when `plan.walls` is not provided). */
  depth?: number;
  /** Ceiling height in metres (default 2.7432 m / 9 ft). */
  height?: number;
  openings?: OpeningSpec[];
  furniture?: FurnitureItem[];
  /** Arbitrary polygon / Apple RoomPlan LiDAR scanned floor plan. */
  plan?: RoomPlan;
}

export type IssueCode =
  | 'door_clearance'
  | 'overlap'
  | 'coffee_reach'
  | 'kitchen_aisle'
  | 'dining_pullout'
  | 'primary_walkway';

export type IssueSeverity = 'error' | 'warn';

export interface ClearanceIssue {
  id: string;
  severity: IssueSeverity;
  code: IssueCode;
  title: string;
  detail: string;
  /** Measured minimum clearance in metres. */
  clearanceM: number;
  /** Required NKBA/AIA threshold in metres. */
  requiredM: number;
  fromId: string;
  toId: string;
  /** Shortest witness line segment `[from, to]` in plan metres. */
  segment: Segment2D;
}

export interface ClearanceHalo {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  rotation: number;
  clearanceM: number;
  ok: boolean;
}

export interface ClearanceReport {
  /** Ergonomics score from 0 to 100 (`-12` per error, `-5` per warning). */
  score: number;
  passedCount: number;
  issueCount: number;
  issues: ClearanceIssue[];
  halos: ClearanceHalo[];
}

export interface RoomOutline {
  walls: WallSpec[];
  openings: Array<OpeningSpec & { wallId: string }>;
  floor: Point2D[];
  floors: Point2D[][];
  zones: RoomPlanZone[];
  scanned: boolean;
}

export interface NearestResult {
  distance: number;
  segment: Segment2D;
}

export interface ObstaclePoly {
  id: string;
  kind: 'wall' | 'piece';
  name?: string;
  poly: Point2D[];
}

export interface GapResult {
  side: 'right' | 'left' | 'front' | 'back';
  axis: 'u' | 'v';
  dir: Point2D;
  distance: number;
  obstacle: { kind: 'wall' | 'piece'; id: string; name?: string } | null;
  from?: Point2D;
  to?: Point2D;
}

export function formatInches(metres: number): string;
export function axes(rotation?: number): { u: Point2D; v: Point2D };
export function corners(item: Pick<FurnitureItem, 'x' | 'z' | 'width' | 'depth' | 'rotation'>): Point2D[];
export function wallSweep(wall: WallSpec): number;
export function wallRadius(wall: WallSpec): number;
export function wallPathLength(wall: WallSpec): number;
export function wallPoint(wall: WallSpec, offset: number, normal?: number): Point2D;
export function wallPath(wall: WallSpec, from?: number, to?: number, normal?: number): Point2D[];
export function wallSpans(wall: WallSpec): WallSpec[];
export function rectangleWalls(room: Pick<RoomSpec, 'width' | 'depth' | 'height'>): WallSpec[];
export function roomOutline(room: RoomSpec): RoomOutline;
export function pointInPolygon(point: Point2D, poly: Point2D[]): boolean;
export function sweepDistance(a: Point2D[], b: Point2D[], dir: Point2D): number;
export function gaps(
  piece: Pick<FurnitureItem, 'x' | 'z' | 'width' | 'depth' | 'rotation'>,
  obs: ObstaclePoly[],
  options?: { reach?: number },
): GapResult[];
export function overlapping(
  piece: Pick<FurnitureItem, 'x' | 'z' | 'width' | 'depth' | 'rotation'>,
  obs: ObstaclePoly[],
  depth?: number,
): string[];
export function nearest(a: Point2D[], b: Point2D[]): NearestResult;
export function evaluateRoomErgonomics(room: RoomSpec): ClearanceReport;
export const checkRoomClearances: typeof evaluateRoomErgonomics;
