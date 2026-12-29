import assert from 'node:assert/strict';
import { awaitFixture } from '../fixtures/contracts/await-fixture.ts';
import { renderProgress } from '../fixtures/contracts/render-progress.ts';
import { stripVTControlCharacters } from 'node:util';
import type { Component, OverlayOptions } from '@earendil-works/pi-tui';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

export interface MenuDriver {
  text(): string;
  width(): number;
  key(data: string): Promise<void>;
  input(data: string): void;
  select(label: string): Promise<void>;
}
/** SDK harness adapter: actual popup and public input, never its private action owner. */
export async function withMenu(handler: (args: string, ctx: ExtensionContext) => Promise<void>, ctx: ExtensionContext,
  drive: (menu: MenuDriver) => Promise<void> = async () => {}): Promise<string> {
  const descriptor = Object.getOwnPropertyDescriptor(ctx.ui, 'custom');
  let component: Component | undefined, finish: (() => void) | undefined;
  let overlayOptions: OverlayOptions | undefined;
  const progress = renderProgress();
  let closed = false, mounted!: () => void;
  const popup = new Promise<void>(resolve => { mounted = resolve; });
  const theme = { fg: ctx.ui.theme.fg.bind(ctx.ui.theme), bold: ctx.ui.theme.bold?.bind(ctx.ui.theme) ?? ((text: string) => text) };
  Object.defineProperty(ctx.ui, 'custom', { configurable: true, value: (factory: Function, options: { overlay?: boolean; overlayOptions?: OverlayOptions | (() => OverlayOptions) }) => {
    assert.equal(options.overlay, true);
    return new Promise<void>(resolve => {
      // Closing the popup ends observation, even when its former action remains held.
      finish = () => { closed = true; resolve(); progress.notify(); };
      component = factory({ terminal: { rows: 400 }, requestRender: progress.notify }, theme, {}, finish);
      overlayOptions = typeof options.overlayOptions === 'function' ? options.overlayOptions() : options.overlayOptions;
      mounted();
    });
  } });
  let opened: Promise<void> | undefined;
  const text = () => {
    assert.ok(component, 'the public command must open one custom popup');
    return component.render(1000).map(stripVTControlCharacters)
      .map(row => row.startsWith('│') ? row.slice(1, -1).trimEnd() : row).join('\n');
  };
  const settle = () => progress.until(() => {
    if (closed) return true;
    // A hidden outcome does not mean the filesystem action finished.
    const rendered = text(), busy = Reflect.get(component!, 'busy');
    assert.equal(typeof busy, 'boolean', 'SDK probe must observe the real pending-action flag');
    return !busy && !/Loading saved code theme…/u.test(rendered);
  });
  const key = async (data: string) => { text(); component!.handleInput?.(data); await settle(); text(); };
  try {
    opened = handler('', ctx);
    await awaitFixture(Promise.race([popup, opened]), 5000);
    await settle();
    await drive({ text, key, width() {
      assert.equal(typeof overlayOptions?.width, 'number');
      return overlayOptions!.width as number;
    }, input(data) { text(); component!.handleInput?.(data); }, async select(label: string) {
      for (let i = 0; i < 100; i++) {
        const rows = text().split('\n'), current = rows.findIndex(row => row.startsWith('→ '));
        if (rows[current]?.slice(2).startsWith(label)) { await key('\r'); return; }
        const target = rows.findIndex(row => row.startsWith(`  ${label}`));
        await key(target >= 0 && target < current ? '\x1b[A' : '\x1b[B');
      }
      assert.fail(`Missing popup item ${label}: ${text()}`);
    } });
    return text();
  } finally {
    try { component?.handleInput?.('\x03'); }
    finally {
      finish?.();
      try { if (finish && opened) await awaitFixture(opened, 5000); }
      finally {
        if (descriptor) Object.defineProperty(ctx.ui, 'custom', descriptor); else Reflect.deleteProperty(ctx.ui, 'custom');
      }
    }
  }
}

export async function menuPage(handler: Parameters<typeof withMenu>[0], ctx: ExtensionContext, path: string[] = []): Promise<string> {
  return withMenu(handler, ctx, async menu => { for (const label of path) await menu.select(label); });
}

/** Requested-state controls used by pre-existing ownership regressions. */
export async function setAppearance(handler: Parameters<typeof withMenu>[0], ctx: ExtensionContext, enabled: boolean): Promise<string> {
  return withMenu(handler, ctx, async menu => {
    const value = menu.text().split('\n').find(row => /Tidy UI appearance/u.test(row))!;
    if (value.trimEnd().endsWith(enabled ? 'Off' : 'On')) await menu.select('Tidy UI appearance');
    else if (enabled) { await menu.select('Status & troubleshooting'); await menu.select('Reapply Tidy UI appearance'); }
  });
}

export async function setColors(handler: Parameters<typeof withMenu>[0], ctx: ExtensionContext, enabled: boolean): Promise<string> {
  return withMenu(handler, ctx, async menu => {
    const value = menu.text().split('\n').find(row => /Set terminal colors from Pi theme/u.test(row))!;
    if (value.trimEnd().endsWith(enabled ? 'Off' : 'On')) await menu.select('Set terminal colors from Pi theme');
    else if (enabled) { await menu.select('Status & troubleshooting'); await menu.select('Reapply terminal colors'); }
  });
}

export async function setLogging(handler: Parameters<typeof withMenu>[0], ctx: ExtensionContext, enabled: boolean): Promise<string> {
  return withMenu(handler, ctx, async menu => {
    await menu.select('Status & troubleshooting'); await menu.select('Diagnostic logs');
    const value = menu.text().split('\n').find(row => /Record diagnostic logs/u.test(row))!;
    if (value.trimEnd().endsWith(enabled ? 'Off' : 'On')) await menu.select('Record diagnostic logs');
    else if (enabled && /Retry recording/u.test(menu.text())) await menu.select('Retry recording');
  });
}
