import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DragCarrier } from '../src/scene/drag-carrier';

describe('DragCarrier 3D floating resonator kinematics', () => {
  it('lifts smoothly from its tray slot, glides toward the cursor, and snaps cleanly above the board', () => {
    const carrier = new DragCarrier();
    const startPos = new THREE.Vector3(7.5, -0.09, 2.65);

    carrier.start({
      id: 'spark-3',
      type: 'spark',
      size: 1,
      orientation: 'h',
      startWorldPos: startPos,
      startYaw: 0,
    });

    expect(carrier.isDragging()).toBe(true);
    expect(carrier.group.visible).toBe(true);

    // Move cursor across the gap toward the board
    carrier.setCursorWorldPoint(new THREE.Vector3(1.2, 0.68, 0.4));
    for (let i = 0; i < 12; i += 1) {
      carrier.update(i * 0.016, 0.016, 0.016, false);
    }

    const midPose = new THREE.Vector3();
    const mid = carrier.getCurrentPose(midPose);
    expect(mid.active).toBe(true);
    expect(midPose.y).toBeGreaterThan(0.75);
    expect(midPose.x).toBeLessThan(startPos.x - 1.5);

    // Hover over a valid board cell -> magnetically glides toward snapped cell at board hover altitude
    const snapPos = new THREE.Vector3(-6.2, 0, -1.0);
    carrier.setBoardSnap({ worldPos: snapPos, orientation: 'h', valid: true });
    for (let i = 0; i < 25; i += 1) {
      carrier.update(0.2 + i * 0.016, 0.016, 0.016, false);
    }

    const snappedPose = new THREE.Vector3();
    carrier.getCurrentPose(snappedPose);
    expect(Math.abs(snappedPose.x - snapPos.x)).toBeLessThan(0.2);
    expect(Math.abs(snappedPose.z - snapPos.z)).toBeLessThan(0.2);
    expect(snappedPose.y).toBeGreaterThan(0.45);
    expect(snappedPose.y).toBeLessThan(0.72);

    carrier.dispose();
  });

  it('rotates mid-drag and flies back to its exact tray slot when cancelled', () => {
    const carrier = new DragCarrier();
    const slotPos = new THREE.Vector3(6.8, -0.09, 0.9);

    carrier.start({
      id: 'pulse-2',
      type: 'pulse',
      size: 2,
      orientation: 'h',
      startWorldPos: slotPos,
      startYaw: 0,
      initialTargetWorldPos: new THREE.Vector3(0, 0.68, 0),
    });

    carrier.setOrientation('v', true);
    for (let i = 0; i < 20; i += 1) {
      carrier.update(i * 0.016, 0.016, 0.016, false);
    }

    const rotatedPose = new THREE.Vector3();
    const rotated = carrier.getCurrentPose(rotatedPose);
    expect(rotated.yaw).toBeLessThan(-1.2);

    // Cancel drag -> smooth return flight back to slotPos
    carrier.startReturnToTray('pulse-2', slotPos);
    expect(carrier.isDragging()).toBe(false);
    expect(carrier.isReturning()).toBe(true);
    expect(carrier.getReturningSlotId()).toBe('pulse-2');

    let arrived: string | null = null;
    for (let i = 0; i < 30; i += 1) {
      const res = carrier.update(0.4 + i * 0.016, 0.016, 0.016, false);
      if (res.arrivedReturnSlotId) {
        arrived = res.arrivedReturnSlotId;
        break;
      }
    }

    expect(arrived).toBe('pulse-2');
    expect(carrier.isReturning()).toBe(false);
    expect(carrier.group.visible).toBe(false);

    carrier.dispose();
  });
});
