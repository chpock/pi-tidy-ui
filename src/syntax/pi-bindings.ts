import type { Theme, ThemeColor } from '@earendil-works/pi-coding-agent';
import { samplePiPrefix } from '../appearance/terminal-ink.ts';
import { PI_MARKER_BINDINGS, PI_MARKER_REGIONS, PI_RULE_BINDINGS, piBindingInkRole, type PiMarkerBinding } from './pi-adapter.ts';

/** Sample one bounded public-role set per local palette revision, never in render.
 * getFgAnsi preserves symbolic defaults and faint; theme.colors substitutes
 * terminal guesses and approximates faint with a different RGB. These bindings
 * describe direct roles in isolation, including otherwise-normal typography;
 * marker slots use their selected semantic source and keep the parent's typography.
 * No theme owner or source text survives in the returned immutable data. */
export function samplePiBindings(theme: Pick<Theme, 'getFgAnsi'>,
  sampled = new Map<ThemeColor, ReturnType<typeof samplePiPrefix>>()): readonly ReturnType<typeof samplePiPrefix>[] {
  const sample = (role: ThemeColor) => {
    let value = sampled.get(role);
    if (!value) { value = samplePiPrefix(theme.getFgAnsi(role)); sampled.set(role, value); }
    return value;
  };
  return Object.freeze(PI_RULE_BINDINGS.map(region => {
    const markerBinding = (Object.keys(PI_MARKER_REGIONS) as PiMarkerBinding[])
      .find(binding => PI_MARKER_REGIONS[binding] === region);
    if (!markerBinding) return sample(piBindingInkRole(region));
    const { ink, typography } = PI_MARKER_BINDINGS[markerBinding];
    const parent = sample(typography);
    // The selected semantic role supplies ink only; original parent typography stays intact.
    return ink === typography ? parent : Object.freeze({ ...parent, ink: sample(ink).ink });
  }));
}
