import * as THREE from 'three';

export type PopupTone = 'hit' | 'chain' | 'shattered' | 'void' | 'scan' | 'ricochet';

interface ActiveBeam {
  start: THREE.Vector3;
  control: THREE.Vector3;
  end: THREE.Vector3;
  elapsed: number;
  duration: number;
  color: number;
  head: THREE.Mesh;
  trail: THREE.Line;
  trailGeo: THREE.BufferGeometry;
  light: THREE.PointLight;
  onImpact: () => void;
  impacted: boolean;
}

interface ActiveArc {
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  elapsed: number;
  duration: number;
  onImpact: () => void;
  impacted: boolean;
}

interface ActivePillar {
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  auraMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight;
  elapsed: number;
  duration: number;
}

interface ActiveShard {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  elapsed: number;
  duration: number;
  baseColor: THREE.Color;
}

interface ActiveScanWave {
  group: THREE.Group;
  frameMat: THREE.MeshBasicMaterial;
  sheetMat: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
}

interface ActivePopup {
  el: HTMLDivElement;
  worldPos: THREE.Vector3;
  elapsed: number;
  duration: number;
  rise: number;
}

const WHITE = new THREE.Color(0xffffff);
const TRAIL_POINTS = 18;

export class ArenaVfx {
  private readonly root = new THREE.Group();
  private readonly beams: ActiveBeam[] = [];
  private readonly arcs: ActiveArc[] = [];
  private readonly pillars: ActivePillar[] = [];
  private readonly shards: ActiveShard[] = [];
  private readonly scanWaves: ActiveScanWave[] = [];
  private readonly popups: ActivePopup[] = [];
  private readonly shardGeo: THREE.BufferGeometry;
  private readonly headGeo: THREE.SphereGeometry;
  private readonly pillarCoreGeo: THREE.CylinderGeometry;
  private readonly pillarAuraGeo: THREE.CylinderGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly projected = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly popupContainer: HTMLElement,
  ) {
    scene.add(this.root);

    // Sharp triangular shard polygon
    const shardShape = new THREE.Shape();
    shardShape.moveTo(0, 0.24);
    shardShape.lineTo(-0.16, -0.14);
    shardShape.lineTo(0.18, -0.08);
    shardShape.closePath();
    this.shardGeo = new THREE.ExtrudeGeometry(shardShape, {
      depth: 0.035,
      bevelEnabled: false,
    });
    this.shardGeo.center();

    this.headGeo = new THREE.SphereGeometry(0.2, 12, 12);
    this.pillarCoreGeo = new THREE.CylinderGeometry(0.14, 0.28, 12.5, 14, 1, true);
    this.pillarCoreGeo.translate(0, 6.25, 0);
    this.pillarAuraGeo = new THREE.CylinderGeometry(0.38, 0.68, 11.2, 14, 1, true);
    this.pillarAuraGeo.translate(0, 5.6, 0);
    this.ringGeo = new THREE.RingGeometry(0.32, 0.54, 28);
    this.ringGeo.rotateX(-Math.PI / 2);
  }

  launchParabolicBeam(
    start: THREE.Vector3,
    end: THREE.Vector3,
    color: number,
    onImpact: () => void,
    duration = 0.34,
  ): void {
    const mid = start.clone().lerp(end, 0.5);
    const dist = start.distanceTo(end);
    mid.y += Math.max(4.4, Math.min(8.2, dist * 0.44));

    const headMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const head = new THREE.Mesh(this.headGeo, headMat);
    head.position.copy(start);
    this.root.add(head);

    const positions = new Float32Array(TRAIL_POINTS * 3);
    for (let i = 0; i < TRAIL_POINTS; i += 1) {
      positions[i * 3] = start.x;
      positions[i * 3 + 1] = start.y;
      positions[i * 3 + 2] = start.z;
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const trailMat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
    });
    const trail = new THREE.Line(trailGeo, trailMat);
    this.root.add(trail);

    const light = new THREE.PointLight(color, 7.5, 7, 1.6);
    light.position.copy(start);
    this.root.add(light);

    this.beams.push({
      start: start.clone(),
      control: mid,
      end: end.clone(),
      elapsed: 0,
      duration,
      color,
      head,
      trail,
      trailGeo,
      light,
      onImpact,
      impacted: false,
    });
  }

  launchRicochetArc(
    start: THREE.Vector3,
    end: THREE.Vector3,
    onImpact: () => void,
    duration = 0.2,
  ): void {
    const steps = 11;
    const pts = new Float32Array((steps + 1) * 3);
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const env = Math.sin(u * Math.PI);
      const p = start.clone().lerp(end, u);
      p.y += env * 1.15 + (Math.random() - 0.5) * 0.36 * env;
      p.x += (Math.random() - 0.5) * 0.32 * env;
      p.z += (Math.random() - 0.5) * 0.32 * env;
      pts[i * 3] = p.x;
      pts[i * 3 + 1] = p.y;
      pts[i * 3 + 2] = p.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xffd644,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    this.root.add(line);
    this.arcs.push({ line, geo, elapsed: 0, duration, onImpact, impacted: false });
  }

  spawnHitPillar(worldPos: THREE.Vector3, color: number, mega = false): void {
    const group = new THREE.Group();
    group.position.set(worldPos.x, 0.16, worldPos.z);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const auraMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: mega ? 0.82 : 0.62,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const core = new THREE.Mesh(this.pillarCoreGeo, coreMat);
    const aura = new THREE.Mesh(this.pillarAuraGeo, auraMat);
    if (mega) {
      core.scale.set(1.65, 1.35, 1.65);
      aura.scale.set(2.1, 1.35, 2.1);
    }
    group.add(core, aura);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.position.y = 0.08;
    group.add(ring);

    const light = new THREE.PointLight(color, mega ? 18 : 11, mega ? 11 : 7.5, 1.4);
    light.position.y = 1.6;
    group.add(light);

    this.root.add(group);
    this.pillars.push({
      group,
      coreMat,
      auraMat,
      ring,
      ringMat,
      light,
      elapsed: 0,
      duration: mega ? 0.72 : 0.52,
    });
  }

  spawnShatterShards(centers: THREE.Vector3[], colorHex: number): void {
    const total = Math.min(54, 18 + centers.length * 10);
    const baseColor = new THREE.Color(colorHex);
    for (let i = 0; i < total; i += 1) {
      const origin = centers[i % centers.length]!;
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 3.0,
        metalness: 0.3,
        roughness: 0.15,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.shardGeo, mat);
      mesh.position.set(
        origin.x + (Math.random() - 0.5) * 0.7,
        0.38 + Math.random() * 0.4,
        origin.z + (Math.random() - 0.5) * 0.7,
      );
      const scale = 0.55 + Math.random() * 0.95;
      mesh.scale.setScalar(scale);
      mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      this.root.add(mesh);

      const angle = Math.random() * Math.PI * 2;
      const speed = 2.6 + Math.random() * 5.8;
      this.shards.push({
        mesh,
        mat,
        velocity: new THREE.Vector3(Math.cos(angle) * speed, 4.5 + Math.random() * 6.2, Math.sin(angle) * speed),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
        ),
        elapsed: 0,
        duration: 0.92 + Math.random() * 0.45,
        baseColor,
      });
    }
  }

  spawnScanWave(centerWorld: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.set(centerWorld.x, 0.34, centerWorld.z);

    const box = new THREE.BoxGeometry(2.05, 0.08, 2.05);
    const frameMat = new THREE.MeshBasicMaterial({
      color: 0xffd644,
      transparent: true,
      opacity: 0.92,
      wireframe: true,
      blending: THREE.AdditiveBlending,
    });
    const frame = new THREE.Mesh(box, frameMat);
    group.add(frame);

    const sheet = new THREE.PlaneGeometry(2.02, 2.02);
    sheet.rotateX(-Math.PI / 2);
    const sheetMat = new THREE.MeshBasicMaterial({
      color: 0x2ef2ff,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(sheet, sheetMat));

    this.root.add(group);
    this.scanWaves.push({ group, frameMat, sheetMat, elapsed: 0, duration: 0.78 });
  }

  spawnComicPopup(worldPos: THREE.Vector3, text: string, tone: PopupTone): void {
    const el = document.createElement('div');
    el.className = `comic-popup comic-popup--${tone}`;
    const tilt = ((Math.random() - 0.5) * 12).toFixed(1);
    el.style.setProperty('--tilt', `${tilt}deg`);
    const span = document.createElement('span');
    span.className = 'comic-popup__text';
    span.textContent = text;
    span.setAttribute('data-text', text);
    el.appendChild(span);
    this.popupContainer.appendChild(el);

    this.popups.push({
      el,
      worldPos: worldPos.clone().add(new THREE.Vector3(0, 1.05, 0)),
      elapsed: 0,
      duration: tone === 'shattered' || tone === 'chain' ? 1.18 : 0.88,
      rise: tone === 'void' ? 28 : 54,
    });
  }

  clearPopups(): void {
    for (const p of this.popups) {
      p.el.remove();
    }
    this.popups.length = 0;
  }

  update(dt: number, camera: THREE.PerspectiveCamera, width: number, height: number): void {
    // Beams
    for (let i = this.beams.length - 1; i >= 0; i -= 1) {
      const b = this.beams[i]!;
      b.elapsed += dt;
      const t = Math.min(1, b.elapsed / b.duration);
      const easeT = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

      const evalQuad = (u: number, out: THREE.Vector3) => {
        const inv = 1 - u;
        out.set(
          inv * inv * b.start.x + 2 * inv * u * b.control.x + u * u * b.end.x,
          inv * inv * b.start.y + 2 * inv * u * b.control.y + u * u * b.end.y,
          inv * inv * b.start.z + 2 * inv * u * b.control.z + u * u * b.end.z,
        );
      };

      const posAttr = b.trailGeo.attributes.position as THREE.BufferAttribute;
      const tmp = new THREE.Vector3();
      const tailSpan = 0.42;
      for (let s = 0; s < TRAIL_POINTS; s += 1) {
        const u = Math.max(0, easeT - (s / (TRAIL_POINTS - 1)) * tailSpan);
        evalQuad(u, tmp);
        posAttr.setXYZ(s, tmp.x, tmp.y, tmp.z);
      }
      posAttr.needsUpdate = true;

      evalQuad(easeT, b.head.position);
      b.light.position.copy(b.head.position);

      if (t >= 1) {
        if (!b.impacted) {
          b.impacted = true;
          b.onImpact();
        }
        const fade = Math.max(0, 1 - (b.elapsed - b.duration) / 0.14);
        b.head.visible = false;
        b.light.intensity = 7.5 * fade;
        (b.trail.material as THREE.LineBasicMaterial).opacity = fade;
        if (fade <= 0) {
          this.root.remove(b.head, b.trail, b.light);
          (b.head.material as THREE.Material).dispose();
          (b.trail.material as THREE.Material).dispose();
          b.trailGeo.dispose();
          this.beams.splice(i, 1);
        }
      }
    }

    // Ricochet arcs
    for (let i = this.arcs.length - 1; i >= 0; i -= 1) {
      const a = this.arcs[i]!;
      a.elapsed += dt;
      if (a.elapsed >= a.duration * 0.55 && !a.impacted) {
        a.impacted = true;
        a.onImpact();
      }
      const alpha = Math.max(0, 1 - a.elapsed / (a.duration * 1.4));
      (a.line.material as THREE.LineBasicMaterial).opacity = alpha;
      if (alpha <= 0) {
        this.root.remove(a.line);
        (a.line.material as THREE.Material).dispose();
        a.geo.dispose();
        this.arcs.splice(i, 1);
      }
    }

    // Plasma pillars
    for (let i = this.pillars.length - 1; i >= 0; i -= 1) {
      const p = this.pillars[i]!;
      p.elapsed += dt;
      const u = Math.min(1, p.elapsed / p.duration);
      const pinch = Math.max(0.04, 1 - u * 0.88);
      p.group.children[0]!.scale.x = pinch * (p.duration > 0.6 ? 1.65 : 1);
      p.group.children[0]!.scale.z = pinch * (p.duration > 0.6 ? 1.65 : 1);
      p.group.children[1]!.scale.x = (0.7 + u * 0.9) * (p.duration > 0.6 ? 2.1 : 1);
      p.group.children[1]!.scale.z = (0.7 + u * 0.9) * (p.duration > 0.6 ? 2.1 : 1);
      p.coreMat.opacity = (1 - u) * (1 - u);
      p.auraMat.opacity = (1 - u) * 0.65;
      const ringScale = 0.6 + u * (p.duration > 0.6 ? 5.6 : 3.4);
      p.ring.scale.setScalar(ringScale);
      p.ringMat.opacity = (1 - u) * 0.92;
      p.light.intensity = (1 - u) * (p.duration > 0.6 ? 18 : 11);
      if (u >= 1) {
        this.root.remove(p.group);
        p.coreMat.dispose();
        p.auraMat.dispose();
        p.ringMat.dispose();
        this.pillars.splice(i, 1);
      }
    }

    // Shards
    for (let i = this.shards.length - 1; i >= 0; i -= 1) {
      const s = this.shards[i]!;
      s.elapsed += dt;
      const u = Math.min(1, s.elapsed / s.duration);
      s.velocity.y -= 17.5 * dt;
      s.mesh.position.addScaledVector(s.velocity, dt);
      if (s.mesh.position.y < 0.18 && s.velocity.y < 0) {
        s.mesh.position.y = 0.18;
        s.velocity.y *= -0.42;
        s.velocity.x *= 0.76;
        s.velocity.z *= 0.76;
      }
      s.mesh.rotation.x += s.spin.x * dt;
      s.mesh.rotation.y += s.spin.y * dt;
      s.mesh.rotation.z += s.spin.z * dt;

      const colorMix = Math.min(1, u * 4.5);
      s.mat.emissive.copy(WHITE).lerp(s.baseColor, colorMix);
      s.mat.color.copy(WHITE).lerp(s.baseColor, colorMix);
      s.mat.emissiveIntensity = THREE.MathUtils.lerp(3.2, 0.9, colorMix);
      if (u > 0.6) {
        const shrink = 1 - (u - 0.6) / 0.4;
        s.mesh.scale.setScalar(Math.max(0.001, shrink));
      }

      if (u >= 1) {
        this.root.remove(s.mesh);
        s.mat.dispose();
        this.shards.splice(i, 1);
      }
    }

    // Scan waves
    for (let i = this.scanWaves.length - 1; i >= 0; i -= 1) {
      const w = this.scanWaves[i]!;
      w.elapsed += dt;
      const u = Math.min(1, w.elapsed / w.duration);
      w.group.position.y = 0.25 + u * 1.45;
      const scale = 1 + u * 0.48;
      w.group.scale.set(scale, 1, scale);
      w.frameMat.opacity = (1 - u) * 0.92;
      w.sheetMat.opacity = (1 - u) * 0.42;
      if (u >= 1) {
        w.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.geometry.dispose();
        });
        this.root.remove(w.group);
        w.frameMat.dispose();
        w.sheetMat.dispose();
        this.scanWaves.splice(i, 1);
      }
    }

    // Synchronized Spider-Verse HTML popups
    for (let i = this.popups.length - 1; i >= 0; i -= 1) {
      const p = this.popups[i]!;
      p.elapsed += dt;
      const u = Math.min(1, p.elapsed / p.duration);
      this.projected.copy(p.worldPos).project(camera);
      const sx = (this.projected.x * 0.5 + 0.5) * width;
      const sy = (-this.projected.y * 0.5 + 0.5) * height - Math.pow(u, 0.55) * p.rise;
      const popScale = u < 0.14 ? THREE.MathUtils.lerp(0.35, 1.24, u / 0.14) : u < 0.26 ? THREE.MathUtils.lerp(1.24, 1.0, (u - 0.14) / 0.12) : 1.0;
      const opacity = u > 0.72 ? Math.max(0, 1 - (u - 0.72) / 0.28) : 1;
      p.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${popScale.toFixed(3)}) rotate(var(--tilt))`;
      p.el.style.opacity = opacity.toFixed(3);
      if (u >= 1) {
        p.el.remove();
        this.popups.splice(i, 1);
      }
    }
  }

  dispose(): void {
    this.clearPopups();
    this.shardGeo.dispose();
    this.headGeo.dispose();
    this.pillarCoreGeo.dispose();
    this.pillarAuraGeo.dispose();
    this.ringGeo.dispose();
  }
}
