import * as THREE from 'three';

/**
 * Detach the old renderer's dispose listeners while its context is still lost.
 * Three can upload the same CPU-side data again without rebuilding the match.
 */
export function releaseSceneResources(
  scene: THREE.Scene,
  cached: (THREE.BufferGeometry | THREE.Texture)[] = [],
): void {
  const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture | THREE.InstancedMesh>(cached);
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
    if (object instanceof THREE.InstancedMesh) resources.add(object);
    resources.add(object.geometry);
    const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      resources.add(material);
      if ('map' in material && material.map instanceof THREE.Texture) resources.add(material.map);
    }
  });
  for (const resource of resources) resource.dispose();
}
