/**
 * Core Carbon Visual Identity Tokens
 * Single source of truth for Carbon's Smoked Obsidian & Iridescent Liquid-Crystal aesthetic.
 */
export const CARBON_IDENTITY = {
  name: 'Carbon',
  colors: {
    voidBlack: '#050608',
    surfaceObsidian: '#080a0f',
    cardGlass: 'rgba(13, 16, 23, 0.90)',
    chromeWhite: '#f8fafc',
    sapphireIce: '#93c5fd',
    electricBlue: '#3b82f6',
    amberCaustic: '#ffd28a',
    textPrimary: '#f1f5f9',
    textMuted: '#8a96aa',
  },
  window: {
    barWidth: 696,
    barCollapsedHeight: 70, // Renders ~680x58 client DIP in WinForms frameless mode
    barExpandedHeight: 500,
    voiceWidth: 436,        // Renders ~420x120 wide fluid voice wave stage
    voiceHeight: 132,
    minWidth: 160,
    minHeight: 44,
  },
} as const;
