import type { SoundEngine } from '../audio/synth';
import {
  RESONATOR_CATALOG,
  canPlaceResonator,
  createBlueprintIds,
  generateRandomFleet,
  getResonatorCells,
  type GridCoord,
  type Orientation,
  type PlacedResonator,
  type PlayerIndex,
  type ResonatorType,
} from '../game/engine.mjs';
import type { ArenaScene } from '../scene/arena-scene';

interface DraggingPiece {
  id: string;
  type: ResonatorType;
  size: number;
  origin: PlacedResonator | null;
}

const ALL_BLUEPRINTS = createBlueprintIds();

export class PlacementController {
  player: PlayerIndex = 0;
  draftFleet: PlacedResonator[] = [];
  selectedType: ResonatorType | null = 'titan';
  selectedSlotId: string | null = null;
  orientation: Orientation = 'h';
  hoverCoord: GridCoord | null = null;

  private dragging: DraggingPiece | null = null;

  constructor(
    private readonly arena: ArenaScene,
    private readonly sound: SoundEngine,
    private readonly isInteractive: () => boolean,
    private readonly onChanged: () => void,
  ) {}

  reset(player: PlayerIndex): void {
    this.player = player;
    this.draftFleet = [];
    this.orientation = 'h';
    this.selectedType = 'titan';
    this.selectedSlotId = null;
    this.dragging = null;
    this.hoverCoord = null;
    this.arena.cancelPlacementDrag();
    this.arena.syncPlacementBoard([], true);
    this.arena.setPlacementSelectedType(this.selectedType, this.selectedSlotId);
    this.arena.setPlacementPreview(null);
  }

  cancelDrag(): void {
    this.dragging = null;
    this.arena.cancelPlacementDrag();
  }

  isComplete(): boolean {
    return this.draftFleet.length === 10;
  }

  setHover(coord: GridCoord | null): void {
    this.hoverCoord = coord;
    this.refreshPreview();
  }

  selectBlueprint(type: ResonatorType, slotId?: string): void {
    if (!this.isInteractive()) return;
    this.sound.unlock();
    const bp = this.resolveAvailableBlueprint(type, slotId);
    if (!bp) return;
    this.sound.playPick();
    this.selectedType = bp.type;
    this.selectedSlotId = slotId ? bp.id : null;
    this.arena.setPlacementSelectedType(this.selectedType, this.selectedSlotId);
    this.refreshPreview();
    this.onChanged();
  }

  private resolveAvailableBlueprint(
    type: ResonatorType,
    slotId?: string,
  ): { id: string; type: ResonatorType; size: number } | null {
    const usedIds = new Set(this.draftFleet.map((r) => r.id));
    if (slotId) {
      return ALL_BLUEPRINTS.find((b) => b.id === slotId && b.type === type && !usedIds.has(b.id)) ?? null;
    }
    return ALL_BLUEPRINTS.find((b) => b.type === type && !usedIds.has(b.id)) ?? null;
  }

  private nextAvailableBlueprint(preferred: ResonatorType | null): { id: string; type: ResonatorType; size: number } | null {
    const usedIds = new Set(this.draftFleet.map((r) => r.id));
    if (preferred) {
      const match = ALL_BLUEPRINTS.find((b) => b.type === preferred && !usedIds.has(b.id));
      if (match) return match;
    }
    return ALL_BLUEPRINTS.find((b) => !usedIds.has(b.id)) ?? null;
  }

  private pickNextSelectedType(current: ResonatorType | null): ResonatorType | null {
    return this.nextAvailableBlueprint(current)?.type ?? null;
  }

  private findDraftAt(coord: GridCoord): PlacedResonator | null {
    return (
      this.draftFleet.find((r) =>
        getResonatorCells(r).some((c) => c.row === coord.row && c.col === coord.col),
      ) ?? null
    );
  }

  private activePiece(): { id: string; type: ResonatorType; size: number; ignoreId?: string } | null {
    if (this.dragging) {
      return {
        id: this.dragging.id,
        type: this.dragging.type,
        size: this.dragging.size,
        ignoreId: this.dragging.id,
      };
    }
    if (!this.selectedType) return null;
    if (this.selectedSlotId) {
      const exact = this.resolveAvailableBlueprint(this.selectedType, this.selectedSlotId);
      if (exact) return { id: exact.id, type: exact.type, size: exact.size };
    }
    const bp = this.nextAvailableBlueprint(this.selectedType);
    return bp ? { id: bp.id, type: bp.type, size: bp.size } : null;
  }

  private fitAnchorOnBoard(coord: GridCoord, size: number, orientation: Orientation): GridCoord {
    const maxRow = orientation === 'v' ? 10 - size : 9;
    const maxCol = orientation === 'h' ? 10 - size : 9;
    return {
      row: Math.max(0, Math.min(maxRow, coord.row)),
      col: Math.max(0, Math.min(maxCol, coord.col)),
    };
  }

  refreshPreview(didRotate = false): void {
    if (!this.isInteractive() || !this.hoverCoord) {
      this.arena.setPlacementPreview(null);
      return;
    }
    if (!this.dragging && this.findDraftAt(this.hoverCoord)) {
      this.arena.setPlacementPreview(null);
      return;
    }
    const piece = this.activePiece();
    if (!piece) {
      this.arena.setPlacementPreview(null);
      return;
    }
    const anchor = this.fitAnchorOnBoard(this.hoverCoord, piece.size, this.orientation);
    const candidate: PlacedResonator = {
      id: piece.id,
      type: piece.type,
      size: piece.size,
      row: anchor.row,
      col: anchor.col,
      orientation: this.orientation,
    };
    const valid = canPlaceResonator(this.draftFleet, candidate, piece.ignoreId);
    this.arena.setPlacementPreview(
      {
        type: piece.type,
        size: piece.size,
        row: anchor.row,
        col: anchor.col,
        orientation: this.orientation,
        valid,
      },
      didRotate,
      Boolean(this.dragging),
    );
  }

  startTrayDrag(type: ResonatorType, slotId?: string): void {
    if (!this.isInteractive()) return;
    this.sound.unlock();
    const bp = this.resolveAvailableBlueprint(type, slotId);
    if (!bp) return;
    this.sound.playPick();
    this.selectedType = bp.type;
    this.selectedSlotId = slotId ? bp.id : null;
    this.dragging = { id: bp.id, type: bp.type, size: bp.size, origin: null };
    this.arena.setPlacementSelectedType(this.selectedType, this.selectedSlotId);
    this.arena.syncPlacementBoard(this.draftFleet, true, bp.id);
    this.arena.beginPlacementDrag({
      id: bp.id,
      type: bp.type,
      size: bp.size,
      orientation: this.orientation,
      source: 'tray',
    });
    this.refreshPreview();
    this.onChanged();
  }

  startBoardDrag(coord: GridCoord): boolean {
    if (!this.isInteractive()) return false;
    const existing = this.findDraftAt(coord);
    if (!existing) return false;
    this.sound.playPick();
    this.dragging = {
      id: existing.id,
      type: existing.type,
      size: existing.size,
      origin: { ...existing },
    };
    this.orientation = existing.orientation;
    this.draftFleet = this.draftFleet.filter((r) => r.id !== existing.id);
    this.arena.syncPlacementBoard(this.draftFleet, true, existing.id);
    this.arena.beginPlacementDrag({
      id: existing.id,
      type: existing.type,
      size: existing.size,
      orientation: existing.orientation,
      source: 'board',
      origin: existing,
    });
    this.refreshPreview();
    return true;
  }

  endDrag(dropCoord: GridCoord | null): void {
    const active = this.dragging;
    this.dragging = null;
    if (!active || !this.isInteractive()) {
      this.arena.cancelPlacementDrag();
      this.arena.setPlacementPreview(null);
      return;
    }

    if (dropCoord) {
      const anchor = this.fitAnchorOnBoard(dropCoord, active.size, this.orientation);
      const candidate: PlacedResonator = {
        id: active.id,
        type: active.type,
        size: active.size,
        row: anchor.row,
        col: anchor.col,
        orientation: this.orientation,
      };
      if (canPlaceResonator(this.draftFleet, candidate)) {
        this.draftFleet.push(candidate);
        this.arena.syncPlacementBoard(this.draftFleet);
        this.arena.endPlacementDrag({ outcome: 'placed', resonator: candidate });
        this.arena.pulsePlacementCells(getResonatorCells(candidate));
        this.sound.playPlace();
        this.selectedSlotId = null;
        this.selectedType = this.pickNextSelectedType(active.type);
        this.arena.setPlacementSelectedType(this.selectedType, this.selectedSlotId);
        this.refreshPreview();
        this.onChanged();
        return;
      }
      this.sound.playReject();
    }

    if (active.origin) {
      this.draftFleet.push(active.origin);
      this.arena.syncPlacementBoard(this.draftFleet);
      this.arena.endPlacementDrag({ outcome: 'return-board', resonator: active.origin });
    } else {
      this.arena.syncPlacementBoard(this.draftFleet);
      this.arena.endPlacementDrag({ outcome: 'return-tray', slotId: active.id });
    }
    this.arena.setPlacementSelectedType(this.selectedType, this.selectedSlotId);
    this.refreshPreview();
    this.onChanged();
  }

  handleCellClick(coord: GridCoord): void {
    if (!this.isInteractive()) return;
    const existing = this.findDraftAt(coord);
    if (existing) {
      this.tryRotatePlaced(existing);
      return;
    }
    const piece = this.activePiece();
    if (!piece) return;
    const anchor = this.fitAnchorOnBoard(coord, piece.size, this.orientation);
    const candidate: PlacedResonator = {
      id: piece.id,
      type: piece.type,
      size: piece.size,
      row: anchor.row,
      col: anchor.col,
      orientation: this.orientation,
    };
    if (canPlaceResonator(this.draftFleet, candidate)) {
      this.draftFleet.push(candidate);
      this.arena.syncPlacementBoard(this.draftFleet);
      this.arena.pulsePlacementCells(getResonatorCells(candidate));
      this.sound.playPlace();
      this.selectedSlotId = null;
      this.selectedType = this.pickNextSelectedType(piece.type);
      this.arena.setPlacementSelectedType(this.selectedType, this.selectedSlotId);
      this.refreshPreview();
      this.onChanged();
    } else {
      this.sound.playReject();
    }
  }

  private tryRotatePlaced(target: PlacedResonator): void {
    const nextOri: Orientation = target.orientation === 'h' ? 'v' : 'h';
    for (let shift = 0; shift < target.size; shift += 1) {
      const row = nextOri === 'v' ? target.row - shift : target.row;
      const col = nextOri === 'h' ? target.col - shift : target.col;
      const candidate: PlacedResonator = { ...target, row, col, orientation: nextOri };
      if (canPlaceResonator(this.draftFleet, candidate, target.id)) {
        this.draftFleet = this.draftFleet.map((r) => (r.id === target.id ? candidate : r));
        this.orientation = nextOri;
        this.arena.syncPlacementBoard(this.draftFleet);
        this.arena.pulsePlacementCells(getResonatorCells(candidate));
        this.sound.playRotate();
        this.onChanged();
        return;
      }
    }
    this.arena.triggerSelfResonatorReject(target.id);
    this.sound.playReject();
  }

  rotateActive(allowHoveredExisting: boolean): void {
    if (!this.isInteractive()) return;
    if (allowHoveredExisting && !this.dragging && this.hoverCoord) {
      const existing = this.findDraftAt(this.hoverCoord);
      if (existing) {
        this.tryRotatePlaced(existing);
        return;
      }
    }
    this.orientation = this.orientation === 'h' ? 'v' : 'h';
    this.sound.playRotate();
    if (this.dragging) {
      this.arena.updatePlacementDragOrientation(this.orientation);
    }
    this.refreshPreview(true);
    this.onChanged();
  }

  randomize(): void {
    if (!this.isInteractive()) return;
    this.sound.unlock();
    this.draftFleet = generateRandomFleet();
    this.selectedType = null;
    this.selectedSlotId = null;
    this.dragging = null;
    this.arena.cancelPlacementDrag();
    this.arena.syncPlacementBoard(this.draftFleet, false);
    this.arena.setPlacementSelectedType(null, null);
    for (const r of this.draftFleet) {
      this.arena.pulsePlacementCells(getResonatorCells(r));
    }
    this.arena.setPlacementPreview(null);
    this.sound.playRandomize();
    this.onChanged();
  }

  clear(): void {
    if (!this.isInteractive()) return;
    this.draftFleet = [];
    this.selectedType = RESONATOR_CATALOG[0]!.type;
    this.selectedSlotId = null;
    this.dragging = null;
    this.arena.cancelPlacementDrag();
    this.arena.syncPlacementBoard([], true);
    this.arena.setPlacementSelectedType(this.selectedType, this.selectedSlotId);
    this.sound.playRotate();
    this.refreshPreview();
    this.onChanged();
  }
}
