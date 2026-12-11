export interface ThemeDefinition {
  id: string;
  label: string;
  accent: string;
  accentVariant: string;
  onAccent: string;
  focusRing: string;
  focusBg: string;
  bg: string;
  bgElevated: string;
  bgCard: string;
  gradient: string;
  wordmark: string;
  icon: string;
}

export const NUVIO_THEMES: ThemeDefinition[] = [
  {
    id: 'WHITE',
    label: 'White',
    accent: '#F5F5F5',
    accentVariant: '#E0E0E0',
    onAccent: '#111111',
    focusRing: '#FFFFFF',
    focusBg: '#303030',
    bg: '#0D0D0D',
    bgElevated: '#1A1A1A',
    bgCard: '#222222',
    gradient: 'linear-gradient(135deg, #FFFFFF, #BDBDBD)',
    wordmark: '/assets/app_logo_wordmark_original.png',
    icon: '/assets/app_icon_original.png',
  },
  {
    id: 'ARCTIC_BLUE',
    label: 'Arctic Blue',
    accent: '#3185F5',
    accentVariant: '#4D55E8',
    onAccent: '#FFFFFF',
    focusRing: '#4DE3FF',
    focusBg: '#172844',
    bg: '#0B0E14',
    bgElevated: '#141A24',
    bgCard: '#161E2A',
    gradient: 'linear-gradient(135deg, #4DE3FF, #3185F5, #4D55E8)',
    wordmark: '/assets/app_logo_wordmark_arctic_blue.png',
    icon: '/assets/app_icon_arctic_blue.png',
  },
  {
    id: 'GOLD',
    label: 'Gold',
    accent: '#E8A91C',
    accentVariant: '#9A6200',
    onAccent: '#111111',
    focusRing: '#FFD45C',
    focusBg: '#3D2D1A',
    bg: '#0F0E0B',
    bgElevated: '#1D1A14',
    bgCard: '#262116',
    gradient: 'linear-gradient(135deg, #8A5700, #E8A91C, #FFF1A8, #FFD45C)',
    wordmark: '/assets/app_logo_wordmark_gold.png',
    icon: '/assets/app_icon_original.png',
  },
  {
    id: 'JADE',
    label: 'Jade',
    accent: '#22D37C',
    accentVariant: '#0BBF9A',
    onAccent: '#111111',
    focusRing: '#7BF08D',
    focusBg: '#153A2C',
    bg: '#0B0F0D',
    bgElevated: '#141D18',
    bgCard: '#16251D',
    gradient: 'linear-gradient(135deg, #7BF08D, #22D37C, #0BBF9A)',
    wordmark: '/assets/app_logo_wordmark_emerald.png',
    icon: '/assets/app_icon_emerald.png',
  },
  {
    id: 'ROSE_GOLD',
    label: 'Rose Gold',
    accent: '#EC70A9',
    accentVariant: '#B75AFF',
    onAccent: '#111111',
    focusRing: '#FFB37A',
    focusBg: '#442037',
    bg: '#100C0F',
    bgElevated: '#1F161D',
    bgCard: '#281A24',
    gradient: 'linear-gradient(135deg, #B75AFF, #EC70A9, #FFB37A)',
    wordmark: '/assets/app_logo_wordmark_rose_gold.png',
    icon: '/assets/app_icon_rose_gold.png',
  },
  {
    id: 'GRAPHITE',
    label: 'Graphite',
    accent: '#AAB2BE',
    accentVariant: '#687381',
    onAccent: '#111111',
    focusRing: '#F3F5F7',
    focusBg: '#30343A',
    bg: '#0C0D0F',
    bgElevated: '#17191D',
    bgCard: '#20242A',
    gradient: 'linear-gradient(135deg, #F3F5F7, #AAB2BE, #687381)',
    wordmark: '/assets/app_logo_wordmark_graphite.png',
    icon: '/assets/app_icon_graphite.png',
  },
  {
    id: 'CRIMSON',
    label: 'Crimson',
    accent: '#E53935',
    accentVariant: '#C62828',
    onAccent: '#FFFFFF',
    focusRing: '#FF5252',
    focusBg: '#3D1A1A',
    bg: '#0D0D0D',
    bgElevated: '#1A1A1A',
    bgCard: '#241A1A',
    gradient: 'linear-gradient(135deg, #FF5252, #E53935, #C62828)',
    wordmark: '/assets/app_logo_wordmark_copper.png',
    icon: '/assets/app_icon_copper.png',
  },
  {
    id: 'OCEAN',
    label: 'Ocean',
    accent: '#1E88E5',
    accentVariant: '#1565C0',
    onAccent: '#FFFFFF',
    focusRing: '#42A5F5',
    focusBg: '#1A2D3D',
    bg: '#0D0D0F',
    bgElevated: '#1A1A1E',
    bgCard: '#1A1F24',
    gradient: 'linear-gradient(135deg, #42A5F5, #1E88E5, #1565C0)',
    wordmark: '/assets/app_logo_wordmark_arctic_blue.png',
    icon: '/assets/app_icon_arctic_blue.png',
  },
  {
    id: 'VIOLET',
    label: 'Violet',
    accent: '#8E24AA',
    accentVariant: '#6A1B9A',
    onAccent: '#FFFFFF',
    focusRing: '#AB47BC',
    focusBg: '#2D1A3D',
    bg: '#0D0D0F',
    bgElevated: '#1A1A1E',
    bgCard: '#1F1A24',
    gradient: 'linear-gradient(135deg, #AB47BC, #8E24AA, #6A1B9A)',
    wordmark: '/assets/app_logo_wordmark_rose_gold.png',
    icon: '/assets/app_icon_rose_gold.png',
  },
  {
    id: 'EMERALD',
    label: 'Emerald',
    accent: '#43A047',
    accentVariant: '#2E7D32',
    onAccent: '#FFFFFF',
    focusRing: '#66BB6A',
    focusBg: '#1A3D1E',
    bg: '#0D0D0D',
    bgElevated: '#1A1A1A',
    bgCard: '#1A241A',
    gradient: 'linear-gradient(135deg, #66BB6A, #43A047, #2E7D32)',
    wordmark: '/assets/app_logo_wordmark_emerald.png',
    icon: '/assets/app_icon_emerald.png',
  },
  {
    id: 'AMBER',
    label: 'Amber',
    accent: '#FB8C00',
    accentVariant: '#EF6C00',
    onAccent: '#111111',
    focusRing: '#FFA726',
    focusBg: '#3D2D1A',
    bg: '#0F0D0D',
    bgElevated: '#1E1A1A',
    bgCard: '#24201A',
    gradient: 'linear-gradient(135deg, #FFA726, #FB8C00, #EF6C00)',
    wordmark: '/assets/app_logo_wordmark_gold.png',
    icon: '/assets/app_icon_copper.png',
  },
  {
    id: 'ROSE',
    label: 'Rose',
    accent: '#D81B60',
    accentVariant: '#C2185B',
    onAccent: '#FFFFFF',
    focusRing: '#EC407A',
    focusBg: '#3D1A2D',
    bg: '#0D0D0D',
    bgElevated: '#1A1A1A',
    bgCard: '#241A1F',
    gradient: 'linear-gradient(135deg, #EC407A, #D81B60, #C2185B)',
    wordmark: '/assets/app_logo_wordmark_rose_gold.png',
    icon: '/assets/app_icon_rose_gold.png',
  },
  {
    id: 'CUSTOM',
    label: 'Custom',
    accent: '#3185F5',
    accentVariant: '#1D5FD1',
    onAccent: '#FFFFFF',
    focusRing: '#4DE3FF',
    focusBg: '#1A2538',
    bg: '#0D0D0D',
    bgElevated: '#1A1A1A',
    bgCard: '#222222',
    gradient: 'linear-gradient(135deg, #4DE3FF, #3185F5)',
    wordmark: '/assets/app_logo_wordmark_original.png',
    icon: '/assets/app_icon_original.png',
  },
];

export function getThemeDefinition(id: string): ThemeDefinition {
  return NUVIO_THEMES.find((t) => t.id === id) || NUVIO_THEMES[0];
}

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export function applyThemeToDocument(themeId: string, amoled: boolean, customAccentHex: string): void {
  const def = getThemeDefinition(themeId);
  const root = document.documentElement;
  const isCustom = themeId === 'CUSTOM' && /^#[0-9A-Fa-f]{6}$/.test(customAccentHex);

  const accent = isCustom ? customAccentHex : def.accent;
  const onAccent = isCustom ? (hexLuminance(customAccentHex) > 0.6 ? '#111111' : '#FFFFFF') : def.onAccent;
  const focusRing = isCustom ? customAccentHex : def.focusRing;

  root.setAttribute('data-theme', themeId);
  root.setAttribute('data-amoled', amoled ? 'true' : 'false');
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-variant', isCustom ? customAccentHex : def.accentVariant);
  root.style.setProperty('--on-accent', onAccent);
  root.style.setProperty('--focus-ring', focusRing);
  root.style.setProperty('--focus-bg', def.focusBg);
  root.style.setProperty('--bg', amoled ? '#000000' : def.bg);
  root.style.setProperty('--bg-elevated', amoled ? '#0A0A0A' : def.bgElevated);
  root.style.setProperty('--bg-card', amoled ? '#121212' : def.bgCard);
  root.style.setProperty('--accent-gradient', isCustom ? `linear-gradient(135deg, ${customAccentHex}, ${customAccentHex}aa)` : def.gradient);
}
