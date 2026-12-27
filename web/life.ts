import * as THREE from 'three';
import { WATER_Y } from './geometry.js';

interface SailboatActor {
  root: THREE.Group;
  hull: THREE.Group;
  radius: number;
  speed: number;
  phase: number;
}

interface TownspersonActor {
  root: THREE.Group;
  body: THREE.Group;
  from: THREE.Vector3;
  to: THREE.Vector3;
  progress: number;
  speed: number;
  pause: number;
  stridePhase: number;
}

export class HarbourLife {
  readonly group = new THREE.Group();
  private boats: SailboatActor[] = [];
  private folk: TownspersonActor[] = [];
  private deliverySkiff: { root: THREE.Group; hull: THREE.Group; active: boolean; progress: number; dir: number } | null = null;
  private walkSpots: [number, number, number][] = [];

  constructor() {
    this.createBoat('#5B3E31', '#F7F2E7', '#D9CBB6', 12.2, 0.052, 0.35);
    this.createBoat('#3A5363', '#F2DFC0', '#C8593E', 14.8, -0.040, 2.75);
    this.createDeliverySkiff();
  }

  private createBoat(hullCol: string, mainSailCol: string, jibCol: string, radius: number, speed: number, phase: number) {
    const root = new THREE.Group();
    const hull = this.buildNordicSailboat(hullCol, mainSailCol, jibCol, 0.96);
    root.add(hull);
    this.group.add(root);
    this.boats.push({ root, hull, radius, speed, phase });
  }

  private createDeliverySkiff() {
    const root = new THREE.Group();
    const hull = this.buildNordicSailboat('#4A362B', '#C84B2B', '#F4EFE4', 1.06);
    root.add(hull);
    root.visible = false;
    this.group.add(root);
    this.deliverySkiff = { root, hull, active: false, progress: 0, dir: 1 };
  }

  /**
   * Sculpted clean-room Scandinavian coastal sailboat:
   * curved double-ended clinker hull, white gunwale rub-rail, recessed teak cockpit,
   * tiny cabin coachroof, timber mast + boom + bowsprit, and gently cambered mainsail & foresail jib.
   */
  private buildNordicSailboat(hullCol: string, mainSailCol: string, jibCol: string, s: number): THREE.Group {
    const g = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: hullCol, roughness: 0.78 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#F5EFE3', roughness: 0.72 });
    const deckMat = new THREE.MeshStandardMaterial({ color: '#C69E6B', roughness: 0.84 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#5D402D', roughness: 0.85 });
    const mainMat = new THREE.MeshStandardMaterial({ color: mainSailCol, roughness: 0.68, side: THREE.DoubleSide });
    const jibMat = new THREE.MeshStandardMaterial({ color: jibCol, roughness: 0.68, side: THREE.DoubleSide });

    // 1. Curved double-ended Nordic boat hull planform extruded vertically & gently tapered
    const hullShape = new THREE.Shape();
    hullShape.moveTo(0, 0.78 * s);
    hullShape.bezierCurveTo(0.26 * s, 0.44 * s, 0.28 * s, -0.22 * s, 0.16 * s, -0.62 * s);
    hullShape.quadraticCurveTo(0, -0.70 * s, -0.16 * s, -0.62 * s);
    hullShape.bezierCurveTo(-0.28 * s, -0.22 * s, -0.26 * s, 0.44 * s, 0, 0.78 * s);

    const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
      depth: 0.19 * s,
      bevelEnabled: true,
      bevelThickness: 0.045 * s,
      bevelSize: 0.03 * s,
      bevelSegments: 2,
      curveSegments: 10,
    });
    hullGeo.rotateX(Math.PI * 0.5);
    hullGeo.translate(0, 0.16 * s, 0);
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    hullMesh.castShadow = true;
    g.add(hullMesh);

    // Crisp white Nordic gunwale trim rim + recessed warm teak deck
    const rimGeo = new THREE.ExtrudeGeometry(hullShape, {
      depth: 0.032 * s,
      bevelEnabled: false,
      curveSegments: 10,
    });
    rimGeo.rotateX(Math.PI * 0.5);
    rimGeo.scale(1.04, 1, 1.02);
    rimGeo.translate(0, 0.215 * s, 0);
    g.add(new THREE.Mesh(rimGeo, trimMat));

    const deckGeo = new THREE.ExtrudeGeometry(hullShape, {
      depth: 0.02 * s,
      bevelEnabled: false,
      curveSegments: 10,
    });
    deckGeo.rotateX(Math.PI * 0.5);
    deckGeo.scale(0.84, 1, 0.86);
    deckGeo.translate(0, 0.195 * s, 0);
    g.add(new THREE.Mesh(deckGeo, deckMat));

    // Tiny white painted cabin coachroof forward of the tiller
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.24 * s, 0.10 * s, 0.34 * s), trimMat);
    cabin.position.set(0, 0.23 * s, -0.05 * s);
    g.add(cabin);

    // Timber mast, boom, and slender angled bowsprit
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * s, 0.025 * s, 1.38 * s, 7), woodMat);
    mast.position.set(0, 0.84 * s, 0.08 * s);
    mast.castShadow = true;
    g.add(mast);

    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.012 * s, 0.014 * s, 0.72 * s, 6), woodMat);
    boom.rotation.x = Math.PI * 0.5;
    boom.position.set(0.03 * s, 0.34 * s, -0.26 * s);
    g.add(boom);

    const bowsprit = new THREE.Mesh(new THREE.CylinderGeometry(0.009 * s, 0.014 * s, 0.36 * s, 6), woodMat);
    bowsprit.rotation.x = Math.PI * 0.44;
    bowsprit.position.set(0, 0.23 * s, 0.86 * s);
    g.add(bowsprit);

    // 2. Gently cambered billowing mainsail (curved 2-strip wind belly)
    const mainGeo = new THREE.BufferGeometry();
    const belly = 0.13 * s;
    const mVerts = [
      // Lower triangle strip
      0, 0.35 * s, 0.07 * s,
      belly, 0.36 * s, -0.26 * s,
      belly * 0.7, 0.86 * s, -0.18 * s,

      0, 0.35 * s, 0.07 * s,
      belly * 0.7, 0.86 * s, -0.18 * s,
      0, 0.88 * s, 0.07 * s,

      // Aft foot triangle
      belly, 0.36 * s, -0.26 * s,
      0.04 * s, 0.35 * s, -0.60 * s,
      belly * 0.7, 0.86 * s, -0.18 * s,

      // Upper peak triangle
      0, 0.88 * s, 0.07 * s,
      belly * 0.7, 0.86 * s, -0.18 * s,
      0, 1.46 * s, 0.06 * s,
    ];
    mainGeo.setAttribute('position', new THREE.Float32BufferAttribute(mVerts, 3));
    mainGeo.computeVertexNormals();
    const mainSail = new THREE.Mesh(mainGeo, mainMat);
    mainSail.castShadow = true;
    g.add(mainSail);

    // 3. Gently cambered foresail jib stretching to the bowsprit
    const jibGeo = new THREE.BufferGeometry();
    const jVerts = [
      0, 0.28 * s, 0.96 * s,
      0.08 * s, 0.34 * s, 0.18 * s,
      0.05 * s, 0.78 * s, 0.48 * s,

      0.08 * s, 0.34 * s, 0.18 * s,
      0, 1.24 * s, 0.10 * s,
      0.05 * s, 0.78 * s, 0.48 * s,
    ];
    jibGeo.setAttribute('position', new THREE.Float32BufferAttribute(jVerts, 3));
    jibGeo.computeVertexNormals();
    g.add(new THREE.Mesh(jibGeo, jibMat));

    // Delicate V-shaped white water wake ribbon trailing behind the stern
    const wakeShape = new THREE.Shape();
    wakeShape.moveTo(0, 0);
    wakeShape.lineTo(0.24 * s, -1.25 * s);
    wakeShape.lineTo(0.08 * s, -1.18 * s);
    wakeShape.lineTo(0, -0.30 * s);
    wakeShape.lineTo(-0.08 * s, -1.18 * s);
    wakeShape.lineTo(-0.24 * s, -1.25 * s);
    wakeShape.closePath();
    const wakeGeo = new THREE.ShapeGeometry(wakeShape);
    wakeGeo.rotateX(Math.PI * 0.5);
    const wake = new THREE.Mesh(
      wakeGeo,
      new THREE.MeshBasicMaterial({ color: '#FAF7F0', transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide }),
    );
    wake.position.set(0, 0.014, -0.62 * s);
    g.add(wake);

    return g;
  }

  /** Launches a calm terracotta-sailed skiff across the bay when a verified patch ships */
  triggerDeliverySkiff(side: 'left' | 'right') {
    if (!this.deliverySkiff) return;
    this.deliverySkiff.active = true;
    this.deliverySkiff.progress = 0;
    this.deliverySkiff.dir = side === 'left' ? 1 : -1;
    this.deliverySkiff.root.visible = true;
  }

  /** Populates storybook Scandinavian townsfolk (coat, scarf, knit cap, directional stride) */
  syncTownsfolk(openSpots: [number, number, number][]) {
    this.walkSpots = openSpots;
    for (const f of this.folk) this.group.remove(f.root);
    this.folk = [];
    if (openSpots.length < 2) return;

    const coats = ['#C45A42', '#3F637D', '#D2A14A', '#4F775E', '#7E5E7A', '#566473'];
    const scarves = ['#F4EFE4', '#E8C27A', '#D46E53', '#A9C7B1'];
    const caps = ['#34424E', '#8E3E2E', '#4E6B5C', '#C49A52'];
    const count = Math.min(7, Math.max(2, Math.floor(openSpots.length * 0.55)));

    for (let i = 0; i < count; i++) {
      const root = new THREE.Group();
      const body = new THREE.Group();

      // Tiny dark boots / legs base
      const legs = new THREE.Mesh(
        new THREE.CylinderGeometry(0.042, 0.048, 0.10, 7),
        new THREE.MeshStandardMaterial({ color: '#333940', roughness: 0.9 }),
      );
      legs.position.y = 0.05;

      // Tapered Nordic wool overcoat (flared skirt, narrow shoulders)
      const coat = new THREE.Mesh(
        new THREE.CylinderGeometry(0.048, 0.088, 0.22, 8),
        new THREE.MeshStandardMaterial({ color: coats[i % coats.length], roughness: 0.84 }),
      );
      coat.position.y = 0.19;
      coat.castShadow = true;

      // Cozy knit scarf ring around neck
      const scarf = new THREE.Mesh(
        new THREE.TorusGeometry(0.044, 0.018, 6, 10),
        new THREE.MeshStandardMaterial({ color: scarves[(i + 1) % scarves.length], roughness: 0.88 }),
      );
      scarf.rotation.x = Math.PI * 0.5;
      scarf.position.y = 0.305;

      // Warm sculpted head
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.052, 9, 8),
        new THREE.MeshStandardMaterial({ color: '#ECC5A4', roughness: 0.76 }),
      );
      head.position.y = 0.355;

      // Knit beanie / coastal cap tilted slightly back
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.054, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
        new THREE.MeshStandardMaterial({ color: caps[i % caps.length], roughness: 0.86 }),
      );
      cap.position.set(0, 0.365, -0.006);
      cap.rotation.x = -0.2;

      body.add(legs, coat, scarf, head, cap);
      root.add(body);
      this.group.add(root);

      const sA = openSpots[i % openSpots.length];
      const sB = openSpots[(i * 3 + 1) % openSpots.length];
      root.position.set(sA[0], sA[1], sA[2]);
      root.rotation.y = Math.atan2(sB[0] - sA[0], sB[2] - sA[2]);
      this.folk.push({
        root,
        body,
        from: new THREE.Vector3(...sA),
        to: new THREE.Vector3(...sB),
        progress: (i * 0.23) % 1,
        speed: 0.19 + (i % 3) * 0.04,
        pause: 0,
        stridePhase: i * 1.7,
      });
    }
  }

  update(t: number, dt: number) {
    // 1. Calm sailing Nordic sailboats around the harbour bay
    for (const b of this.boats) {
      const ang = b.phase + t * b.speed;
      b.root.position.set(Math.cos(ang) * b.radius, WATER_Y, Math.sin(ang) * b.radius);
      b.root.rotation.y = -ang + (b.speed > 0 ? 0 : Math.PI);
      b.hull.position.y = Math.sin(t * 1.35 + b.phase) * 0.016;
      b.hull.rotation.z = 0.09 + Math.sin(t * 1.05 + b.phase) * 0.032; // gentle wind heel
      b.hull.rotation.x = Math.cos(t * 1.2 + b.phase) * 0.018;
    }

    // 2. Terracotta-sailed delivery skiff gliding calmly across the cove on shipped releases
    if (this.deliverySkiff && this.deliverySkiff.active) {
      this.deliverySkiff.progress += dt * 0.15;
      const p = this.deliverySkiff.progress;
      const d = this.deliverySkiff.dir;
      this.deliverySkiff.root.position.set(d * (4.2 + p * 14.5), WATER_Y + Math.sin(t * 2) * 0.016, 3.5 + Math.sin(p * Math.PI) * 1.6);
      this.deliverySkiff.root.rotation.y = d > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      this.deliverySkiff.hull.rotation.z = 0.08 + Math.sin(t * 1.4) * 0.025;
      if (p >= 1) {
        this.deliverySkiff.active = false;
        this.deliverySkiff.root.visible = false;
      }
    }

    // 3. Calm strolling townsfolk facing their walk path with gentle stride sway
    for (let i = 0; i < this.folk.length; i++) {
      const f = this.folk[i];
      if (f.pause > 0) {
        f.pause -= dt;
        f.body.position.y = 0;
        f.body.rotation.z *= 0.85;
        continue;
      }
      f.progress += dt * f.speed;
      if (f.progress >= 1) {
        f.progress = 0;
        f.pause = 1.6 + (i % 3) * 0.8;
        f.from.copy(f.to);
        if (this.walkSpots.length > 1) {
          const next = this.walkSpots[(Math.floor(t * 7) + i * 5) % this.walkSpots.length];
          f.to.set(next[0], next[1], next[2]);
          f.root.rotation.y = Math.atan2(f.to.x - f.from.x, f.to.z - f.from.z);
        }
      }
      f.root.position.lerpVectors(f.from, f.to, f.progress);
      const step = f.progress * Math.PI * 12 + f.stridePhase;
      f.body.position.y = Math.abs(Math.sin(step)) * 0.016;
      f.body.rotation.z = Math.sin(step) * 0.055;
    }
  }
}
