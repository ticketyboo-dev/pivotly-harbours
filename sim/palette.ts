export interface FacadeSwatch {
  id: string;
  name: string;
  wall: string;
  roof: string;
  shutter: string;
}

/**
 * Curated Scandinavian + Ticketyboo coastal palette:
 * warm cream paper, muted terracotta, pale ochre, Nordic sage, fjord slate, warm chalk.
 */
export const SCANDI_PALETTE: FacadeSwatch[] = [
  { id: 'chalk',      name: 'Warm Chalk',      wall: '#F4EFE4', roof: '#C4593C', shutter: '#4D6B68' },
  { id: 'terracotta', name: 'Falu Terracotta', wall: '#D46E53', roof: '#8E3E2E', shutter: '#E9E2D2' },
  { id: 'ochre',      name: 'Nordic Ochre',    wall: '#E8C27A', roof: '#B8543A', shutter: '#475D6E' },
  { id: 'sand',       name: 'Linen Sand',      wall: '#EAD6B7', roof: '#A64E3B', shutter: '#587562' },
  { id: 'sage',       name: 'Sea Sage',        wall: '#A9C7B1', roof: '#46615D', shutter: '#F2ECE0' },
  { id: 'fjord',      name: 'Fjord Blue',      wall: '#9CB8C9', roof: '#435568', shutter: '#F4EFE4' },
  { id: 'rose',       name: 'Clay Rose',       wall: '#DFA096', roof: '#8C484D', shutter: '#4C616B' },
];

export const SWATCH_BY_WALL: Record<string, FacadeSwatch> = Object.fromEntries(
  SCANDI_PALETTE.map(s => [s.wall.toLowerCase(), s]),
);

export const VALID_WALL_COLORS = new Set(SCANDI_PALETTE.map(s => s.wall.toLowerCase()));

export const TICKETYBOO_THEMES = {
  light: {
    paper: '#F7F5EE',
    skyTop: '#FAF6EC',
    skyHorizon: '#FFFDF8',
    water: '#B4CCC5',
    seaFloor: '#8BA8A0',
    sun: '#FFF2DA',
    sunIntensity: 3.3,
    hemiSky: '#FFF9EE',
    hemiGround: '#DDD0BC',
    hemiIntensity: 2.15,
    ink: '#382C24',
    windowGlow: 0.0,
    foam: '#FFFFFF',
  },
  dusk: {
    paper: '#F0E4D6',
    skyTop: '#968789',
    skyHorizon: '#F2D3B4',
    water: '#6B919A',
    seaFloor: '#3E5E67',
    sun: '#FFB973',
    sunIntensity: 2.65,
    hemiSky: '#F9DEC4',
    hemiGround: '#8B7970',
    hemiIntensity: 1.72,
    ink: '#2D211E',
    windowGlow: 0.95,
    foam: '#FFF3E6',
  },
  dark: {
    paper: '#151B24',
    skyTop: '#151B24',
    skyHorizon: '#151B24',
    water: '#1D2936',
    seaFloor: '#111923',
    sun: '#C6D4E8',
    sunIntensity: 1.05,
    hemiSky: '#7C90AB',
    hemiGround: '#242F3D',
    hemiIntensity: 1.75,
    ink: '#0E1218',
    windowGlow: 1.75,
    foam: '#7F95AD',
  },
} as const;
