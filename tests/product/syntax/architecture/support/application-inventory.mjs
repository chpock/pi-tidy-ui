export const syntaxApplicationModules = [
  'src/application/syntax-client.ts',
  'src/application/syntax-menu.ts',
  'src/application/syntax-runtime.ts',
  'src/application/syntax-options.ts',
];
export const preferenceApplicationModules = ['src/application/preferences.ts'];
export const menuDataModules = ['src/application/menu-contract.ts', 'src/application/menu-model.ts', 'src/application/cache-menu.ts'];
export const menuActionModules = ['src/application/menu-actions.ts'];
export const diagnosticSessionModules = ['src/application/diagnostic-session.ts'];
export const presentationBindingModules = ['src/application/footer-session.ts', 'src/application/terminal-color-session.ts'];
export const currentnessModules = ['src/application/scope.ts'];
export const applicationModules = [...syntaxApplicationModules, ...preferenceApplicationModules, ...menuDataModules, ...menuActionModules, ...diagnosticSessionModules, ...presentationBindingModules, ...currentnessModules];
