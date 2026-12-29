import * as THREE from 'three';

function makeCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void,
  repeat = 1,
  linear = false,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  tex.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Crisp painterly stucco & Nordic brick variation (512px, multiplied with per-vertex wall colours) */
export function createPlasterTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#F8F5EE';
    ctx.fillRect(0, 0, s, s);
    // Crisp horizontal brick courses with subtle mortar recesses
    const rows = 18;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rh;
      const offset = (r % 2) * 28;
      for (let x = -28; x < s; x += 56) {
        const tone = 234 + Math.floor(((Math.sin(r * 13.7 + x * 0.21) + 1) * 0.5) * 19);
        ctx.fillStyle = `rgb(${tone},${tone - 2},${tone - 7})`;
        ctx.fillRect(x + offset + 2, y + 2, 52, rh - 3);
      }
      ctx.fillStyle = 'rgba(115, 100, 84, 0.14)';
      ctx.fillRect(0, y, s, 2);
    }
    // Fine stucco grain & warm weathered patina
    for (let i = 0; i < 900; i++) {
      const px = (Math.sin(i * 91.3) * 0.5 + 0.5) * s;
      const py = (Math.cos(i * 47.9) * 0.5 + 0.5) * s;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(85,72,58,0.08)';
      ctx.fillRect(px, py, 3, 3);
    }
  }, 1);
}

/** Crisp overlapping terracotta barrel/clay roof tiles (512px) */
export function createRoofTileTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#E8E0D4';
    ctx.fillRect(0, 0, s, s);
    const rows = 14;
    const cols = 12;
    const rh = s / rows;
    const cw = s / cols;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw + (r % 2) * (cw * 0.5) - cw * 0.5;
        const y = r * rh;
        const v = 216 + Math.floor(((Math.sin(r * 9.1 + c * 4.7) + 1) * 0.5) * 36);
        // Subtle barrel-tile highlight gradient across each tile
        const g = ctx.createLinearGradient(x, y, x + cw, y);
        g.addColorStop(0, `rgb(${v - 16},${v - 19},${v - 22})`);
        g.addColorStop(0.45, `rgb(${Math.min(255, v + 10)},${Math.min(255, v + 6)},${v})`);
        g.addColorStop(1, `rgb(${v - 20},${v - 23},${v - 26})`);
        ctx.fillStyle = g;
        ctx.fillRect(x + 1.5, y + 1.5, cw - 3, rh - 3);
        // Deep cast shadow lip under each overlapping tile course
        ctx.fillStyle = 'rgba(52, 34, 26, 0.28)';
        ctx.fillRect(x, y + rh - 4, cw, 4);
      }
    }
  }, 1);
}

/** Warm dressed limestone cobbled quay paving (512px) */
export function createCobbleTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#C9BFAF';
    ctx.fillRect(0, 0, s, s);
    const step = 36;
    for (let y = 0; y < s; y += step) {
      const off = ((y / step) % 2) * 18;
      for (let x = -step; x < s + step; x += step) {
        const shade = 204 + Math.floor(((Math.sin(x * 0.35 + y * 0.61) + 1) * 0.5) * 28);
        ctx.fillStyle = `rgb(${shade},${shade - 6},${shade - 15})`;
        ctx.beginPath();
        ctx.roundRect(x + off + 2.5, y + 2.5, step - 5, step - 5, 6);
        ctx.fill();
        ctx.strokeStyle = 'rgba(76, 66, 54, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }, 1);
}

/** Ashlar coastal stone seawall with crisp mortar joints & tidal waterline darkening (512px) */
export function createSeawallTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#A8A092';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 44;
      for (let x = -64; x < s + 64; x += 88) {
        const base = 176 + Math.floor(((Math.sin(r * 5.2 + x * 0.17) + 1) * 0.5) * 30);
        ctx.fillStyle = `rgb(${base},${base - 4},${base - 11})`;
        ctx.fillRect(x + off + 2.5, r * rh + 2.5, 83, rh - 5);
        ctx.strokeStyle = 'rgba(60, 52, 44, 0.24)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + off + 2.5, r * rh + 2.5, 83, rh - 5);
      }
    }
    // Tidal moisture darkening near the waterline
    const grad = ctx.createLinearGradient(0, s * 0.52, 0, s);
    grad.addColorStop(0, 'rgba(32, 54, 54, 0)');
    grad.addColorStop(1, 'rgba(26, 48, 50, 0.42)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
  }, 1);
}
