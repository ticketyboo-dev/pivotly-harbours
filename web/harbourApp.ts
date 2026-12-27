import { mountHarbour, type ThemeKey } from './harbourStage.js';

const params = new URLSearchParams(location.search);
const side: 'left' | 'right' = params.get('side') === 'right' ? 'right' : 'left';
const gridSeed = Number(params.get('gridSeed') || 1337);
const staticMode = params.get('static') === '1';
const galleryIdx = params.get('galleryIdx');
const theme = (params.get('theme') as ThemeKey) || 'light';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const stage = mountHarbour(canvas, { side, gridSeed, staticMode, theme });

if (galleryIdx !== null) {
  fetch(`/data/gallery.json?t=${Date.now()}`)
    .then(r => r.json())
    .then(data => {
      const run = data?.runs?.[Number(galleryIdx)];
      if (run?.blocks) stage.loadBlocks(run.blocks, true);
    })
    .catch(() => {});
} else {
  fetch(`/data/harbours.json?t=${Date.now()}`)
    .then(r => r.json())
    .then(data => {
      const vale = side === 'right' ? data.valeB : data.valeA;
      if (vale?.blocks) stage.loadBlocks(vale.blocks, true);
    })
    .catch(() => {});
}
