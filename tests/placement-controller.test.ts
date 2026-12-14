import { describe, expect, it, vi } from 'vitest';
import { PlacementController } from '../src/app/placement-controller';
import type { SoundEngine } from '../src/audio/synth';
import type { ArenaScene } from '../src/scene/arena-scene';

function createMocks() {
  const arena = {
    syncPlacementBoard: vi.fn(),
    setPlacementSelectedType: vi.fn(),
    setPlacementPreview: vi.fn(),
    beginPlacementDrag: vi.fn(),
    updatePlacementDragOrientation: vi.fn(),
    endPlacementDrag: vi.fn(),
    cancelPlacementDrag: vi.fn(),
    pulsePlacementCells: vi.fn(),
    triggerSelfResonatorReject: vi.fn(),
  };

  const sound = {
    unlock: vi.fn(),
    playPick: vi.fn(),
    playPlace: vi.fn(),
    playReject: vi.fn(),
    playRotate: vi.fn(),
    playRandomize: vi.fn(),
  };

  const onChanged = vi.fn();

  const controller = new PlacementController(
    arena as unknown as ArenaScene,
    sound as unknown as SoundEngine,
    () => true,
    onChanged,
  );
  controller.reset(0);
  arena.syncPlacementBoard.mockClear();
  arena.setPlacementSelectedType.mockClear();
  arena.setPlacementPreview.mockClear();
  arena.beginPlacementDrag.mockClear();
  arena.updatePlacementDragOrientation.mockClear();
  arena.endPlacementDrag.mockClear();
  arena.cancelPlacementDrag.mockClear();
  onChanged.mockClear();

  return { controller, arena, sound, onChanged };
}

describe('PlacementController specific 3D tray slot selection and drag', () => {
  it('drags and places the exact 3D tray resonator grabbed (e.g. spark-3 instead of spark-1)', () => {
    const { controller, arena } = createMocks();

    controller.startTrayDrag('spark', 'spark-3');

    expect(arena.setPlacementSelectedType).toHaveBeenCalledWith('spark', 'spark-3');
    expect(arena.syncPlacementBoard).toHaveBeenCalledWith([], true, 'spark-3');
    expect(arena.beginPlacementDrag).toHaveBeenCalledWith({
      id: 'spark-3',
      type: 'spark',
      size: 1,
      orientation: 'h',
      source: 'tray',
    });

    controller.endDrag({ row: 4, col: 5 });

    expect(controller.draftFleet).toHaveLength(1);
    expect(controller.draftFleet[0]).toMatchObject({
      id: 'spark-3',
      type: 'spark',
      size: 1,
      row: 4,
      col: 5,
    });
    expect(arena.syncPlacementBoard).toHaveBeenLastCalledWith(controller.draftFleet);
    expect(arena.endPlacementDrag).toHaveBeenLastCalledWith({
      outcome: 'placed',
      resonator: controller.draftFleet[0],
    });
    expect(controller.selectedType).toBe('spark');
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('spark', null);
  });

  it('returns the grabbed 3D tray slot smoothly and keeps it selected if the drag is cancelled off-board', () => {
    const { controller, arena } = createMocks();

    controller.startTrayDrag('spark', 'spark-3');
    controller.endDrag(null);

    expect(controller.draftFleet).toHaveLength(0);
    expect(controller.selectedType).toBe('spark');
    expect(arena.endPlacementDrag).toHaveBeenLastCalledWith({
      outcome: 'return-tray',
      slotId: 'spark-3',
    });
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('spark', 'spark-3');

    // Clicking on the board afterwards still places spark-3
    controller.handleCellClick({ row: 2, col: 2 });
    expect(controller.draftFleet[0]?.id).toBe('spark-3');
  });

  it('lifts and returns an already-placed board resonator when reposition drag is cancelled', () => {
    const { controller, arena } = createMocks();

    controller.selectBlueprint('pulse', 'pulse-2');
    controller.handleCellClick({ row: 1, col: 1 });
    const placed = controller.draftFleet[0]!;
    arena.beginPlacementDrag.mockClear();
    arena.endPlacementDrag.mockClear();

    expect(controller.startBoardDrag({ row: 1, col: 1 })).toBe(true);
    expect(arena.beginPlacementDrag).toHaveBeenCalledWith({
      id: 'pulse-2',
      type: 'pulse',
      size: 2,
      orientation: 'h',
      source: 'board',
      origin: placed,
    });

    // Mid-drag rotation updates the floating carrier orientation
    controller.rotateActive(false);
    expect(arena.updatePlacementDragOrientation).toHaveBeenCalledWith('v');

    controller.endDrag(null);
    expect(controller.draftFleet).toHaveLength(1);
    expect(controller.draftFleet[0]).toEqual(placed);
    expect(arena.endPlacementDrag).toHaveBeenLastCalledWith({
      outcome: 'return-board',
      resonator: placed,
    });
  });

  it('hides the board preview mesh while actively dragging over the board so only the floating carrier renders', () => {
    const { controller, arena } = createMocks();

    controller.startTrayDrag('spark', 'spark-3');
    controller.setHover({ row: 3, col: 3 });

    expect(arena.setPlacementPreview).toHaveBeenLastCalledWith(
      {
        type: 'spark',
        size: 1,
        row: 3,
        col: 3,
        orientation: 'h',
        valid: true,
      },
      false,
      true,
    );
  });

  it('selects and places a specific 3D tray slot on click-to-select then click-board', () => {
    const { controller, arena } = createMocks();

    controller.selectBlueprint('pulse', 'pulse-2');
    expect(controller.selectedType).toBe('pulse');
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('pulse', 'pulse-2');

    controller.handleCellClick({ row: 1, col: 1 });

    expect(controller.draftFleet).toHaveLength(1);
    expect(controller.draftFleet[0]?.id).toBe('pulse-2');
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('pulse', null);

    // Subsequent board click picks the next available pulse (pulse-1)
    controller.handleCellClick({ row: 5, col: 5 });
    expect(controller.draftFleet.map((r) => r.id)).toEqual(['pulse-2', 'pulse-1']);
  });

  it('falls back to the first available blueprint when selecting or dragging from the bottom HUD menu without a slot ID', () => {
    const { controller, arena } = createMocks();

    // First select spark-3 from 3D tray, then switch via bottom HUD button (no slotId)
    controller.selectBlueprint('spark', 'spark-3');
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('spark', 'spark-3');

    controller.startTrayDrag('spark');
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('spark', null);
    expect(arena.syncPlacementBoard).toHaveBeenLastCalledWith([], true, 'spark-1');

    controller.endDrag({ row: 0, col: 0 });
    expect(controller.draftFleet[0]?.id).toBe('spark-1');
  });

  it('ignores dragging or selecting an already-placed tray slot ID', () => {
    const { controller, arena } = createMocks();

    controller.startTrayDrag('spark', 'spark-3');
    controller.endDrag({ row: 0, col: 0 });
    arena.beginPlacementDrag.mockClear();

    controller.startTrayDrag('spark', 'spark-3');
    expect(arena.beginPlacementDrag).not.toHaveBeenCalled();

    controller.selectBlueprint('spark', 'spark-3');
    expect(controller.draftFleet).toHaveLength(1);
  });

  it('clears slot-specific selection and cancels drag visuals on clear, reset, and randomize', () => {
    const { controller, arena } = createMocks();

    controller.selectBlueprint('spark', 'spark-4');
    controller.clear();
    expect(arena.cancelPlacementDrag).toHaveBeenCalled();
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('titan', null);

    controller.selectBlueprint('spark', 'spark-4');
    controller.randomize();
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith(null, null);

    controller.reset(0);
    expect(arena.setPlacementSelectedType).toHaveBeenLastCalledWith('titan', null);
  });
});
