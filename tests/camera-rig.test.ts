import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig, GyroParallaxFilter, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from '../src/scene/camera-rig';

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

  it('places enemy board at bottom (+Z) and self board at top (-Z) on portrait viewports and focuses toward active board', () => {
    const rig = new CameraRig(390, 844);
    expect(rig.isPortrait()).toBe(true);
    const selfPos = new THREE.Vector3();
    const enemyPos = new THREE.Vector3();
    rig.getBoardTargets(selfPos, enemyPos);
    expect(enemyPos.z).toBeGreaterThan(0);
    expect(selfPos.z).toBeLessThan(0);

    rig.setFocusMode('battle');

    rig.setTurnFocus('enemy');
    rig.snapToDesired();
    const enemyZ = rig.lookCurrent.z;

    rig.setTurnFocus('self');
    rig.snapToDesired();
    const selfZ = rig.lookCurrent.z;

    // Enemy board is at +7.1 (closer/bottom), self board is at -7.1 (top)
    expect(enemyZ).toBeGreaterThan(selfZ + 2.0);
    expect(enemyZ).toBeLessThan(4.0);
    expect(selfZ).toBeGreaterThan(-4.0);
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

  it('positions the 3D placement tray beside self board on desktop and above self board on portrait, with level desktop boards', () => {
    const desktopRig = new CameraRig(1280, 800);
    desktopRig.setFocusMode('placement');
    const selfD = new THREE.Vector3();
    const enemyD = new THREE.Vector3();
    const trayD = new THREE.Vector3();
    desktopRig.getBoardTargets(selfD, enemyD);
    desktopRig.getTrayTarget(trayD);
    expect(trayD.x).toBeGreaterThan(selfD.x + 8);
    expect(selfD.y).toBe(enemyD.y);
    expect(selfD.z).toBe(enemyD.z);
    expect(trayD.z).toBe(selfD.z);

    // Portrait placement: self board sits at the bottom (+Z) for thumb reach, tray sits above (-Z)
    const portraitRig = new CameraRig(390, 844);
    portraitRig.setFocusMode('placement');
    const selfP = new THREE.Vector3();
    const enemyP = new THREE.Vector3();
    const trayP = new THREE.Vector3();
    portraitRig.getBoardTargets(selfP, enemyP);
    portraitRig.getTrayTarget(trayP);
    expect(selfP.z).toBeGreaterThan(trayP.z + 8);
  });

  it('switches cleanly between angled 3D perspective and vertical top-down view', () => {
    const rig = new CameraRig(1280, 800);
    rig.setFocusMode('battle');
    rig.setTurnFocus('neutral');

    rig.setViewMode('perspective');
    rig.snapToDesired();
    const perspY = rig.posCurrent.y;
    const perspDz = Math.abs(rig.posCurrent.z - rig.lookCurrent.z);
    expect(perspDz).toBeGreaterThan(15);

    expect(rig.toggleViewMode()).toBe('topdown');
    rig.snapToDesired();
    const topDz = Math.abs(rig.posCurrent.z - rig.lookCurrent.z);
    expect(rig.posCurrent.y).toBeGreaterThan(perspY);
    expect(topDz).toBeLessThan(1.0);
    expect(rig.toggleViewMode()).toBe('perspective');
  });

  it('supports subtle bounded panning at 1x zoom and expands bounds when zoomed in to reach board edges', () => {
    const rig = new CameraRig(390, 844);
    rig.setFocusMode('battle');
    rig.setTurnFocus('neutral');
    rig.snapToDesired();
    const baseLookX = rig.lookCurrent.x;
    const baseLookZ = rig.lookCurrent.z;

    // Lobby does not allow panning
    const lobbyRig = new CameraRig(390, 844);
    lobbyRig.setFocusMode('lobby');
    expect(lobbyRig.canPan()).toBe(false);
    expect(lobbyRig.getPanBounds()).toEqual({ maxX: 0, maxZ: 0 });
    expect(lobbyRig.panByScreenDelta(200, 200)).toEqual({ x: 0, z: 0 });

    // Battle allows a subtle bounded pan even at 1x zoom
    expect(rig.canPan()).toBe(true);
    const bounds1x = rig.getPanBounds(MIN_ZOOM);
    expect(bounds1x.maxX).toBeGreaterThan(1.0);
    expect(bounds1x.maxZ).toBeGreaterThan(1.5);

    // Zooming in expands pan bounds so off-screen edges become reachable
    rig.setZoom(MAX_ZOOM);
    const boundsMax = rig.getPanBounds(MAX_ZOOM);
    expect(boundsMax.maxX).toBeGreaterThan(bounds1x.maxX + 1.5);
    expect(boundsMax.maxZ).toBeGreaterThan(bounds1x.maxZ + 3.0);

    // Dragging right moves the camera look target left (-X), clamped to bounds
    const clamped = rig.setPan(999, -999);
    expect(clamped.x).toBeCloseTo(boundsMax.maxX, 4);
    expect(clamped.z).toBeCloseTo(-boundsMax.maxZ, 4);
    rig.snapToDesired();
    expect(rig.lookCurrent.x).toBeGreaterThan(baseLookX + boundsMax.maxX - 0.1);
    expect(rig.lookCurrent.z).toBeLessThan(baseLookZ - boundsMax.maxZ + 0.1);

    // Zooming back out automatically re-clamps pan to the tighter 1x bounds
    rig.setZoom(MIN_ZOOM);
    const afterZoomOut = rig.getPanOffset();
    expect(afterZoomOut.x).toBeCloseTo(bounds1x.maxX, 4);
    expect(afterZoomOut.z).toBeCloseTo(-bounds1x.maxZ, 4);

    // Reset zoom also recenters pan back to (0, 0)
    rig.resetZoom();
    expect(rig.getPanOffset()).toEqual({ x: 0, z: 0 });
  });

  it('maps screen-space drag deltas naturally (drag right shifts camera look left) and resets pan on focus change', () => {
    const rig = new CameraRig(1280, 720);
    rig.setFocusMode('battle');
    rig.setZoom(1.4);
    rig.snapToDesired();

    // Dragging finger/mouse right (+100px) and down (+80px) shifts camera target left (-X) and up (-Z)
    const panned = rig.panByScreenDelta(100, 80);
    expect(panned.x).toBeLessThan(-0.5);
    expect(panned.z).toBeLessThan(-0.5);

    // Changing screen mode resets pan offset cleanly
    rig.setFocusMode('placement');
    expect(rig.getPanOffset()).toEqual({ x: 0, z: 0 });
  });

  it('stops signaling activity after the phone is tilted and held still', () => {
    const filter = new GyroParallaxFilter();
    filter.update(0, 42);
    for (let frame = 0; frame < 180; frame++) filter.update(13, 42);
    const still = filter.update(13, 42);
    expect(still.changed).toBe(false);
    expect(still.nx).toBeCloseTo(0.48, 2);
    expect(filter.update(20, 42).changed).toBe(true);
  });

  it('filters gyroscope micro-jitter within deadzone while smoothly tracking real device tilts', () => {
    const filter = new GyroParallaxFilter({ deadzoneDeg: 0.55, alpha: 0.25 });

    // Initial resting orientation establishes neutral baseline
    const rest = filter.update(0, 42);
    expect(rest.changed).toBe(true);
    expect(rest.nx).toBeCloseTo(0, 5);
    expect(rest.ny).toBeCloseTo(0, 5);

    // Sub-degree MEMS sensor jitter around rest must not move the camera
    for (let i = 0; i < 20; i += 1) {
      const jitterG = (i % 2 === 0 ? 1 : -1) * 0.35;
      const jitterB = 42 + (i % 3 === 0 ? 0.3 : -0.25);
      const out = filter.update(jitterG, jitterB);
      expect(out.changed).toBe(false);
      expect(out.nx).toBeCloseTo(0, 5);
      expect(out.ny).toBeCloseTo(0, 5);
    }

    // Real intentional tilt of +13 degrees smoothly updates parallax toward +0.5
    let last = rest;
    for (let i = 0; i < 25; i += 1) {
      last = filter.update(13, 42);
    }
    expect(last.changed).toBe(true);
    expect(last.nx).toBeGreaterThan(0.42);
    expect(last.nx).toBeLessThanOrEqual(0.5);
    expect(Math.abs(last.ny)).toBeLessThan(0.05);
  });

  it('lifts portrait lobby showcase boards into the upper viewport above the mobile menu card', () => {
    const rig = new CameraRig(390, 844);
    rig.setFocusMode('lobby');
    rig.snapToDesired();

    const cam = new THREE.PerspectiveCamera(36, 390 / 844, 0.5, 160);
    cam.position.copy(rig.posCurrent);
    cam.lookAt(rig.lookCurrent);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    // Top edge of the upper showcase board (self board at z = -6.8, half-depth ~5.5 -> z = -12.3)
    const topEdge = new THREE.Vector3(0, 0, -12.3).project(cam);
    const boardCenter = new THREE.Vector3(0, 0, -6.8).project(cam);

    expect(rig.lookCurrent.z).toBeGreaterThan(3.0);
    // Top edge stays cleanly below the top HUD bar (NDC +1 is top of screen) and well above the menu card
    expect(topEdge.y).toBeLessThan(0.86);
    expect(topEdge.y).toBeGreaterThan(0.55);
    expect(boardCenter.y).toBeGreaterThan(0.35);
  });
});
