import * as THREE from 'three';
import {
  RESONATOR_CATALOG,
  createBlueprintIds,
  type PlacedResonator,
  type ResonatorType,
} from '../game/engine.mjs';
import { buildNeonRectFrame, createNeonTubeMaterial } from './neon-tube';
import {
  TILE_STEP,
  createResonatorMesh,
  type AnimatedResonatorHandle,
} from './resonator-meshes';
import { createCaptionTexture } from './textures';

interface TraySlot {
  id: string;
  type: ResonatorType;
  size: number;
  offset: THREE.Vector3;
  handle: AnimatedResonatorHandle;
  padMat: THREE.MeshBasicMaterial;
  hitMesh: THREE.Mesh;
  placed: boolean;
}

const ROW_Z: Record<ResonatorType, number> = {
  titan: -2.65,
  prism: -0.9,
  pulse: 0.9,
  spark: 2.65,
};

const COLOR_WHITE = new THREE.Color(0xffffff);

/**
 * Physical 3D neon dock holding all 10 unplaced resonators during the Placement phase.
 * Supports both direct drag-to-board and click-to-select (hybrid UX on desktop & mobile).
 */
export class PlacementTray {
  readonly group = new THREE.Group();
  readonly hitTargets: THREE.Object3D[] = [];

  private readonly slots: TraySlot[] = [];
  private readonly captionMat: THREE.MeshBasicMaterial;
  private readonly rimMat: THREE.ShaderMaterial;
  private readonly strutMat: THREE.ShaderMaterial;
  private readonly accentColor = new THREE.Color(0x12f2ff);
  private readonly selectedColor = new THREE.Color(0x7dfff0);
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly anisotropy: number;

  private readonly goalPos = new THREE.Vector3();
  private shown = 0;
  private showGoal = 0;
  private selectedType: ResonatorType | null = 'titan';
  private selectedSlotId: string | null = null;
  private hoveredSlotId: string | null = null;
  private returningSlotId: string | null = null;

  constructor(caption: string, anisotropy = 4) {
    this.anisotropy = anisotropy;

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.ownedGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.ownedMaterials.push(m);
      return m;
    };

    const trayW = 10.2;
    const trayD = 7.8;

    const plate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(trayW, 0.22, trayD)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x090d22, metalness: 0.86, roughness: 0.38, fog: false })),
    );
    plate.position.y = -0.22;
    this.group.add(plate);

    // Smooth cylindrical HDR neon perimeter tubes with analytical soft edges and fog disabled
    this.rimMat = trackMat(createNeonTubeMaterial(this.accentColor, 1.44, 0.034));
    this.strutMat = trackMat(createNeonTubeMaterial(this.accentColor, 1.44, 0.024));
    buildNeonRectFrame(this.group, {
      width: trayW + 0.08,
      depth: trayD + 0.08,
      y: -0.11,
      radius: 0.034,
      material: this.rimMat,
      strutMaterial: this.strutMat,
      strutHeight: 0.24,
      strutY: -0.22,
      strutRadius: 0.024,
      trackGeo,
    });

    // Localized crisp caption tilted gently toward camera (white text tinted by theme accent)
    const captionTex = createCaptionTexture(caption, '#ffffff', anisotropy);
    this.captionMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: captionTex,
        color: this.accentColor.clone().lerp(COLOR_WHITE, 0.56),
        transparent: true,
        depthWrite: false,
        fog: false,
      }),
    );
    const captionMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(6.0, 0.84)), this.captionMat);
    captionMesh.rotation.x = -Math.PI / 3.1;
    captionMesh.position.set(0, 0.05, -trayD / 2 - 0.56);
    this.group.add(captionMesh);

    // Arrange all 10 blueprints into 4 clean rows
    const allBlueprints = createBlueprintIds();
    const byType = new Map<ResonatorType, typeof allBlueprints>();
    for (const bp of allBlueprints) {
      const list = byType.get(bp.type) ?? [];
      list.push(bp);
      byType.set(bp.type, list);
    }

    for (const spec of RESONATOR_CATALOG) {
      const list = byType.get(spec.type) ?? [];
      const gap = 0.86;
      const rowWidth = list.reduce((acc, item) => acc + item.size * TILE_STEP, 0) + gap * Math.max(0, list.length - 1);
      let cursorX = -rowWidth / 2;

      for (const item of list) {
        const span = item.size * TILE_STEP;
        const offset = new THREE.Vector3(cursorX + span / 2, -0.09, ROW_Z[item.type]);
        cursorX += span + gap;

        const padMat = trackMat(
          new THREE.MeshBasicMaterial({
            color: this.accentColor.clone().multiplyScalar(0.32),
            transparent: true,
            opacity: 0.55,
            toneMapped: false,
            fog: false,
          }),
        );
        const pad = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(span - 0.14, 0.78)), padMat);
        pad.rotation.x = -Math.PI / 2;
        pad.position.set(offset.x, -0.1, offset.z);
        this.group.add(pad);

        // Generous invisible hit box for effortless drag/tap pickup on touchscreens
        const hitMesh = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(span + 0.16, 0.95, 1.05)),
          trackMat(new THREE.MeshBasicMaterial({ visible: false })),
        );
        hitMesh.position.set(offset.x, 0.34, offset.z);
        hitMesh.userData = { traySlotId: item.id, trayType: item.type };
        this.group.add(hitMesh);
        this.hitTargets.push(hitMesh);

        const handle = createResonatorMesh(`tray-${item.id}`, item.type, item.size, 'cyan');
        handle.group.position.copy(offset);
        handle.targetPosition.copy(offset);
        this.group.add(handle.group);

        this.slots.push({
          id: item.id,
          type: item.type,
          size: item.size,
          offset,
          handle,
          padMat,
          hitMesh,
          placed: false,
        });
      }
    }

    this.group.visible = false;
  }

  setAccentColor(hex: number): void {
    this.accentColor.setHex(hex);
    this.selectedColor.copy(this.accentColor).lerp(COLOR_WHITE, 0.44);
    (this.rimMat.uniforms.uColor!.value as THREE.Color).copy(this.accentColor);
    (this.strutMat.uniforms.uColor!.value as THREE.Color).copy(this.accentColor);
    this.captionMat.color.copy(this.accentColor).lerp(COLOR_WHITE, 0.56);
  }

  setCaption(text: string): void {
    const oldMap = this.captionMat.map;
    this.captionMat.map = createCaptionTexture(text, '#ffffff', this.anisotropy);
    this.captionMat.needsUpdate = true;
    oldMap?.dispose();
  }

  setLayoutTarget(pos: THREE.Vector3, shown: number, instant = false): void {
    this.goalPos.copy(pos);
    this.showGoal = shown;
    if (instant) {
      this.shown = shown;
      this.group.visible = shown > 0.02;
      this.group.scale.setScalar(0.65 + 0.35 * shown);
      this.group.position.set(pos.x, pos.y - (1 - shown) * 6.5, pos.z);
    }
  }

  isInteractable(): boolean {
    return this.group.visible && this.shown > 0.82;
  }

  getShown(): number {
    return this.shown;
  }

  setSelectedType(type: ResonatorType | null, slotId: string | null = null): void {
    this.selectedType = type;
    this.selectedSlotId = slotId;
  }

  setHoveredSlot(slotId: string | null): void {
    this.hoveredSlotId = slotId;
  }

  getSlotWorldPosition(slotId: string, out: THREE.Vector3): boolean {
    const slot = this.slots.find((s) => s.id === slotId);
    if (!slot) return false;
    this.group.updateMatrixWorld();
    out.copy(slot.offset);
    this.group.localToWorld(out);
    return true;
  }

  setReturningSlot(slotId: string | null, bounceOnClear = false): void {
    const prevId = this.returningSlotId;
    this.returningSlotId = slotId;
    if (prevId && prevId !== slotId) {
      const prev = this.slots.find((s) => s.id === prevId);
      if (prev && !prev.placed) {
        prev.handle.group.visible = true;
        if (bounceOnClear) {
          prev.handle.triggerPlaceBounce();
        }
      }
    }
    if (slotId) {
      const next = this.slots.find((s) => s.id === slotId);
      if (next) {
        next.handle.group.visible = false;
      }
    }
  }

  syncPlacedFleet(placed: PlacedResonator[], draggingId: string | null = null): void {
    const usedIds = new Set(placed.map((r) => r.id));
    if (draggingId) usedIds.add(draggingId);
    if (this.returningSlotId && usedIds.has(this.returningSlotId)) {
      this.returningSlotId = null;
    }

    for (const slot of this.slots) {
      const nowPlaced = usedIds.has(slot.id);
      const isReturning = slot.id === this.returningSlotId;
      if (slot.placed && !nowPlaced && !isReturning) {
        slot.handle.triggerPlaceBounce();
      }
      slot.placed = nowPlaced;
      slot.handle.group.visible = !nowPlaced && !isReturning;
      slot.hitMesh.visible = !nowPlaced;
    }
  }

  raycastSlot(raycaster: THREE.Raycaster): { id: string; type: ResonatorType } | null {
    if (!this.isInteractable()) return null;
    const activeHits = this.slots.filter((s) => !s.placed).map((s) => s.hitMesh);
    if (activeHits.length === 0) return null;
    const hits = raycaster.intersectObjects(activeHits, false);
    const first = hits[0];
    if (!first) return null;
    const id = first.object.userData.traySlotId as string | undefined;
    const type = first.object.userData.trayType as ResonatorType | undefined;
    if (!id || !type) return null;
    return { id, type };
  }

  update(time: number, dt: number, realDt: number, reducedMotion: boolean): void {
    const k = 1 - Math.exp(-realDt * 6.5);
    this.shown += (this.showGoal - this.shown) * k;
    this.group.visible = this.shown > 0.02;
    if (!this.group.visible) return;

    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, this.goalPos.x, k);
    this.group.position.z = THREE.MathUtils.lerp(this.group.position.z, this.goalPos.z, k);
    this.group.position.y = this.goalPos.y - (1 - this.shown) * 6.5;
    this.group.scale.setScalar(0.65 + 0.35 * this.shown);

    for (const slot of this.slots) {
      const isSelected =
        !slot.placed &&
        (this.selectedSlotId !== null ? slot.id === this.selectedSlotId : slot.type === this.selectedType);
      const isHovered = !slot.placed && slot.id === this.hoveredSlotId;

      if (slot.placed) {
        slot.padMat.color.copy(this.accentColor).multiplyScalar(0.14);
        slot.padMat.opacity = 0.28;
        continue;
      }

      if (isHovered) {
        slot.padMat.color.copy(this.selectedColor).multiplyScalar(1.12);
        slot.padMat.opacity = 0.86;
      } else if (isSelected) {
        const pulse = 0.68 + (reducedMotion ? 0 : Math.sin(time * 5.2) * 0.18);
        slot.padMat.color.copy(this.selectedColor).multiplyScalar(pulse);
        slot.padMat.opacity = 0.72;
      } else {
        slot.padMat.color.copy(this.accentColor).multiplyScalar(0.36);
        slot.padMat.opacity = 0.48;
      }

      const lift = isHovered ? 0.16 : isSelected ? 0.08 + (reducedMotion ? 0 : Math.sin(time * 4.5) * 0.03) : 0;
      slot.handle.baseY = lift;
      slot.handle.update(time, dt);
    }
  }

  dispose(): void {
    for (const slot of this.slots) {
      slot.handle.dispose();
    }
    this.slots.length = 0;
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.captionMat.map?.dispose();
    this.group.removeFromParent();
  }
}
