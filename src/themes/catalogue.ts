export interface ThemeCatalogueEntry { readonly id: string; readonly label: string }

export const THEME_CATALOGUE: readonly ThemeCatalogueEntry[] = Object.freeze([
  { id: 'aura-dark', label: 'Aura Dark' }, { id: 'aura-light', label: 'Aura Light' },
  { id: 'ayu-dark', label: 'Ayu Dark' }, { id: 'ayu-light', label: 'Ayu Light' },
  { id: 'carbonfox-dark', label: 'Carbonfox Dark' }, { id: 'carbonfox-light', label: 'Carbonfox Light' },
  { id: 'catppuccin-dark', label: 'Catppuccin Dark' }, { id: 'catppuccin-light', label: 'Catppuccin Light' },
  { id: 'catppuccin-frappe-dark', label: 'Catppuccin Frappe Dark' }, { id: 'catppuccin-frappe-light', label: 'Catppuccin Frappe Light' },
  { id: 'catppuccin-macchiato-dark', label: 'Catppuccin Macchiato Dark' }, { id: 'catppuccin-macchiato-light', label: 'Catppuccin Macchiato Light' },
  { id: 'cobalt2-dark', label: 'Cobalt2 Dark' }, { id: 'cobalt2-light', label: 'Cobalt2 Light' },
  { id: 'cursor-dark', label: 'Cursor Dark' }, { id: 'cursor-light', label: 'Cursor Light' },
  { id: 'dracula-dark', label: 'Dracula Dark' }, { id: 'dracula-light', label: 'Dracula Light' },
  { id: 'everforest-dark', label: 'Everforest Dark' }, { id: 'everforest-light', label: 'Everforest Light' },
  { id: 'flexoki-dark', label: 'Flexoki Dark' }, { id: 'flexoki-light', label: 'Flexoki Light' },
  { id: 'github-dark', label: 'GitHub Dark' }, { id: 'github-light', label: 'GitHub Light' },
  { id: 'gruvbox-dark', label: 'Gruvbox Dark' }, { id: 'gruvbox-light', label: 'Gruvbox Light' },
  { id: 'kanagawa-dark', label: 'Kanagawa Dark' }, { id: 'kanagawa-light', label: 'Kanagawa Light' },
  { id: 'material-dark', label: 'Material Dark' }, { id: 'material-light', label: 'Material Light' },
  { id: 'matrix-dark', label: 'Matrix Dark' }, { id: 'matrix-light', label: 'Matrix Light' },
  { id: 'mercury-dark', label: 'Mercury Dark' }, { id: 'mercury-light', label: 'Mercury Light' },
  { id: 'monokai-dark', label: 'Monokai Dark' }, { id: 'monokai-light', label: 'Monokai Light' },
  { id: 'nightowl-dark', label: 'Night Owl Dark' }, { id: 'nightowl-light', label: 'Night Owl Light' },
  { id: 'nord-dark', label: 'Nord Dark' }, { id: 'nord-light', label: 'Nord Light' },
  { id: 'one-dark-dark', label: 'One Dark Dark' }, { id: 'one-dark-light', label: 'One Dark Light' },
  { id: 'opencode-dark', label: 'OpenCode Dark' }, { id: 'opencode-light', label: 'OpenCode Light' },
  { id: 'orng-dark', label: 'Orng Dark' }, { id: 'orng-light', label: 'Orng Light' },
  { id: 'osaka-jade-dark', label: 'Osaka Jade Dark' }, { id: 'osaka-jade-light', label: 'Osaka Jade Light' },
  { id: 'palenight-dark', label: 'Palenight Dark' }, { id: 'palenight-light', label: 'Palenight Light' },
  { id: 'rosepine-dark', label: 'Rose Pine Dark' }, { id: 'rosepine-light', label: 'Rose Pine Light' },
  { id: 'solarized-dark', label: 'Solarized Dark' }, { id: 'solarized-light', label: 'Solarized Light' },
  { id: 'synthwave84-dark', label: 'Synthwave \'84 Dark' }, { id: 'synthwave84-light', label: 'Synthwave \'84 Light' },
  { id: 'tokyonight-dark', label: 'Tokyonight Dark' }, { id: 'tokyonight-light', label: 'Tokyonight Light' },
  { id: 'vercel-dark', label: 'Vercel Dark' }, { id: 'vercel-light', label: 'Vercel Light' },
  { id: 'vesper-dark', label: 'Vesper Dark' }, { id: 'vesper-light', label: 'Vesper Light' },
  { id: 'zenburn-dark', label: 'Zenburn Dark' }, { id: 'zenburn-light', label: 'Zenburn Light' },
]);

export const themeEntry = (id: string): ThemeCatalogueEntry | undefined => THEME_CATALOGUE.find(entry => entry.id === id);


export interface ThemeFamilyEntry { readonly id: string; readonly label: string }

const familyEntries = new Map<string, ThemeFamilyEntry>();
const concreteFamilies = new Map<string, string>();
for (const theme of THEME_CATALOGUE) {
  const id = theme.id.replace(/-(?:dark|light)$/u, '');
  if (!familyEntries.has(id)) familyEntries.set(id, { id, label: theme.label.replace(/ (?:Dark|Light)$/u, '') });
  concreteFamilies.set(theme.id, id);
}

export const THEME_FAMILIES: readonly ThemeFamilyEntry[] = Object.freeze([...familyEntries.values()]);

/** A known family ID wins over an exact concrete variant ID. */
export function themeFamilyId(id: string): string | undefined {
  return familyEntries.has(id) ? id : concreteFamilies.get(id);
}

export function themeFamilyEntry(id: string): ThemeFamilyEntry | undefined {
  const family = themeFamilyId(id);
  return family ? familyEntries.get(family) : undefined;
}

const darkOnlyFamilyIds = new Set([
  'aura', 'ayu', 'catppuccin-frappe', 'catppuccin-macchiato', 'cobalt2', 'everforest', 'material', 'matrix',
  'monokai', 'nord', 'osaka-jade', 'palenight', 'solarized', 'synthwave84', 'vesper',
]);

/** Unknown saved IDs remain outside this new-picker restriction. */
export function themeFamilyHasSelectableLight(id: string): boolean {
  const family = themeFamilyId(id);
  return family === undefined || !darkOnlyFamilyIds.has(family);
}
