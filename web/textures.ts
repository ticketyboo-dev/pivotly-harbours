import * as THREE from 'three';

function makeCanvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void, repeat = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Subtle painterly stucco & Nordic brick variation (multiplied with per-vertex wall colours) */
export function createPlasterTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#F7F5F0';
    ctx.fillRect(0, 0, s, s);
    // Faint horizontal brick courses
    const rows = 16;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rh;
      const offset = (r % 2) * 16;
      for (let x = -16; x < s; x += 32) {
        const tone = 236 + Math.floor(((Math.sin(r * 13.7 + x * 0.37) + 1) * 0.5) * 16);
        ctx.fillStyle = `rgb(${tone},${tone - 2},${tone - 6})`;
        ctx.fillRect(x + offset + 1, y + 1, 30, rh - 1.5);
      }
      ctx.fillStyle = 'rgba(130, 118, 102, 0.11)';
      ctx.fillRect(0, y, s, 1);
    }
    // Soft organic plaster speckle
    for (let i = 0; i < 420; i++) {
      const px = (Math.sin(i * 91.3) * 0.5 + 0.5) * s;
      const py = (Math.cos(i * 47.9) * 0.5 + 0.5) * s;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(95,82,68,0.06)';
      ctx.fillRect(px, py, 2.5, 2.5);
    }
  }, 1);
}

/** Overlapping Scandinavian clay roof tiles (multiplied with per-vertex roof colours) */
export function createRoofTileTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#EAE4DA';
    ctx.fillRect(0, 0, s, s);
    const rows = 12;
    const cols = 10;
    const rh = s / rows;
    const cw = s / cols;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw + (r % 2) * (cw * 0.5) - cw * 0.5;
        const y = r * rh;
        const v = 224 + Math.floor(((Math.sin(r * 9.1 + c * 4.7) + 1) * 0.5) * 28);
        ctx.fillStyle = `rgb(${v},${v - 3},${v - 7})`;
        ctx.fillRect(x + 1, y + 1, cw - 2, rh - 2);
        ctx.fillStyle = 'rgba(70, 50, 40, 0.16)';
        ctx.fillRect(x, y + rh - 2.2, cw, 2.2);
      }
    }
  }, 1);
}

/** Warm limestone cobbled quay paving */
export function createCobbleTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#D7CFC0';
    ctx.fillRect(0, 0, s, s);
    const step = 20;
    for (let y = 0; y < s; y += step) {
      const off = ((y / step) % 2) * 9;
      for (let x = -step; x < s + step; x += step) {
        const shade = 204 + Math.floor(((Math.sin(x * 0.6 + y * 1.1) + 1) * 0.5) * 24);
        ctx.fillStyle = `rgb(${shade},${shade - 6},${shade - 15})`;
        ctx.beginPath();
        ctx.roundRect(x + off + 1.5, y + 1.5, step - 3, step - 3, 4);
        ctx.fill();
      }
    }
  }, 1);
}

/** Ashlar coastal stone seawall with subtle waterline darkening */
export function createSeawallTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#B8B1A4';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 22;
      for (let x = -32; x < s + 32; x += 44) {
        const base = 176 + Math.floor(((Math.sin(r * 5.2 + x * 0.3) + 1) * 0.5) * 26);
        ctx.fillStyle = `rgb(${base},${base - 4},${base - 11})`;
        ctx.fillRect(x + off + 1.5, r * rh + 1.5, 41, rh - 3);
      }
    }
    // Soft tidal moisture darkening near the bottom
    const grad = ctx.createLinearGradient(0, s * 0.55, 0, s);
    grad.addColorStop(0, 'rgba(40, 58, 56, 0)');
    grad.addColorStop(1, 'rgba(34, 54, 52, 0.36)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
  }, 1);
}
