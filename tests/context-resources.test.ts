import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { releaseSceneResources } from '../src/scene/context-resources';

it('releases shared GPU resources once on context loss and keeps the scene reusable', () => {
  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry();
  const map = new THREE.Texture();
  const material = new THREE.MeshBasicMaterial({ map });
  const instances = new THREE.InstancedMesh(geometry, material, 2);
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({ map }));
  scene.add(instances, points, new THREE.Mesh(geometry, [material]));
  const pooled = new THREE.BufferGeometry();
  const resources = [instances, geometry, material, points.material, map, pooled];
  const disposals = resources.map((resource) => vi.spyOn(resource, 'dispose'));

  releaseSceneResources(scene, [pooled, map]);

  for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
  expect(scene.children).toHaveLength(3);
  expect(instances.geometry.getAttribute('position').count).toBeGreaterThan(0);
  expect(instances.material.map).toBe(map);
  expect(instances.count).toBe(2);
});
