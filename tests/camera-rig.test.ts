import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from '../src/scene/camera-rig';

describe('CameraRig turn focus, zoom, and viewport resilience', () => {
  it('gently shifts look target toward the active board on desktop without losing either board', () => {
    const rig = new CameraRig(1440, 900);
    rig.setFocusMode('battle');

    rig.setTurnFocus('neutral');
    rig.snapToDesired();
    const neutralX = rig.lookCurrent.x;

    rig.setTurnFocus('enemy');
    rig.snapToDesired();
    const enemyX = rig.lookCurrent.x;

    rig.setTurnFocus('self');
    rig.snapToDesired();
    const selfX = rig.lookCurrent.x;

    expect(enemyX).toBeGreaterThan(neutralX + 1.0);
    expect(enemyX).toBeLessThan(3.5);
    expect(selfX).toBeLessThan(neutralX - 1.0);
    expect(selfX).toBeGreaterThan(-3.5);
  });

  it('gently shifts along Z axis on portrait viewports (mobile Safari)', () => {
    const rig = new CameraRig(390, 844);
    expect(rig.isPortrait()).toBe(true);
    rig.setFocusMode('battle');

    rig.setTurnFocus('enemy');
    rig.snapToDesired();
    const enemyZ = rig.lookCurrent.z;

    rig.setTurnFocus('self');
    rig.snapToDesired();
    const selfZ = rig.lookCurrent.z;

    // Enemy board is at -7.1, self board is at +7.1
    expect(enemyZ).toBeLessThan(selfZ - 2.0);
    expect(enemyZ).toBeGreaterThan(-4.0);
    expect(selfZ).toBeLessThan(4.0);
  });

  it('clamps zoom within [MIN_ZOOM, MAX_ZOOM] and brings camera closer smoothly', () => {
    const rig = new CameraRig(1280, 720);
    const cam = new THREE.PerspectiveCamera(36, 1280 / 720, 0.5, 160);
    rig.setFocusMode('battle');
    rig.snapToDesired();
    const baseDist = rig.posCurrent.distanceTo(rig.lookCurrent);

    expect(rig.adjustZoom(ZOOM_STEP)).toBeCloseTo(1.15, 2);
    expect(rig.setZoom(9.0)).toBe(MAX_ZOOM);
    expect(rig.setZoom(0.2)).toBe(MIN_ZOOM);

    rig.setZoom(1.4);
    for (let i = 0; i < 60; i += 1) {
      rig.update(cam, i * 0.016, 0.016, true);
    }
    const zoomedDist = rig.posCurrent.distanceTo(rig.lookCurrent);
    expect(zoomedDist).toBeLessThan(baseDist * 0.8);

    // Returning to lobby resets zoom
    rig.setFocusMode('lobby');
    expect(rig.getTargetZoom()).toBe(MIN_ZOOM);
  });

  it('ignores zero or NaN viewport sizes so camera never corrupts on mobile Safari transitions', () => {
    const rig = new CameraRig(390, 844);
    rig.setFocusMode('battle');
    rig.snapToDesired();

    expect(rig.setViewport(0, 0)).toBe(false);
    expect(rig.setViewport(Number.NaN, 844)).toBe(false);
    expect(Number.isFinite(rig.posCurrent.x)).toBe(true);
    expect(Number.isFinite(rig.posCurrent.y)).toBe(true);
    expect(Number.isFinite(rig.posCurrent.z)).toBe(true);
  });
});
