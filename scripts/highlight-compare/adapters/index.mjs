export const adapters = {
  'pi-tidy-ui': { load: () => import('./pi-tidy-ui.mjs'), collect: 'collectPi', collectSweep: 'collectPiSweep' },
  opencode: { load: () => import('./opencode.mjs'), prepare: 'prepareOpenCode', collect: 'collectOpenCode', collectSweep: 'collectOpenCodeSweep' },
};
