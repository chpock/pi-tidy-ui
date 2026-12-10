import { renderUserCard } from '../rendering/messages/user-card.ts';
import type { CardTheme } from '../rendering/frame/card-theme.ts';
import type { RenderCache, CacheEntry } from './cache/render-cache.ts';
import { diagnose, type DiagnosticSink } from '../diagnostics/diagnostics.ts';
import type { PresentationConstructionObserver } from './tool-sessions.ts';

export interface UserPresentationLayout<NativeRows extends readonly string[]> {
  rows: NativeRows | string[];
  framed?: boolean;
  native?: boolean;
}

export type NativeUserRender<Owner extends object, NativeRows extends readonly string[]> = (this: Owner, width: number) => NativeRows;

type ReminderStamp = { owned?: string; colors?: CardTheme['colors'] };

export class UserPresenter<Owner extends object, NativeRows extends readonly string[]> {
  private layouts = new WeakMap<Owner, { signature: unknown[]; reminder?: ReminderStamp; entry: CacheEntry<UserPresentationLayout<NativeRows>> }>();

  private readonly cache: RenderCache;
  private readonly diagnostic: DiagnosticSink | undefined;
  private readonly constructionObserver: PresentationConstructionObserver | undefined;

  private readonly ownedReminder: () => string | undefined;

  constructor(cache: RenderCache, diagnostic?: DiagnosticSink, constructionObserver?: PresentationConstructionObserver, ownedReminder = (): string | undefined => undefined) {
    this.ownedReminder = ownedReminder;
    this.cache = cache;
    this.diagnostic = diagnostic;
    this.constructionObserver = constructionObserver;
  }

  forget(owner: Owner): void {
    this.cache.drop(this.layouts.get(owner)?.entry);
    this.layouts.delete(owner);
  }

  clear(): void {
    this.layouts = new WeakMap();
  }

  layout(owner: Owner, width: number, theme: CardTheme, padding: number, text: string, outputPad: number,
    markdown: unknown, markdownTheme: object, transformers: unknown[], renderNative: NativeUserRender<Owner, NativeRows>): UserPresentationLayout<NativeRows> {
    const signature = [width, theme, theme.fg, theme.bg, padding, text, outputPad, markdown, markdownTheme, transformers];
    const state = this.layouts.get(owner);
    if (state && signature.every((value, index) => value === state.signature[index])
      && (!state.reminder || state.reminder.owned === this.ownedReminder() && state.reminder.colors === theme.colors)) {
      const value = this.cache.get(state.entry); if (value) return value;
    } else { this.cache.drop(state?.entry); this.cache.get(undefined); }
    let reminder: ReminderStamp | undefined;
    const value = renderUserCard(owner, width, outputPad, theme, renderNative, padding, { source: text, transformed: transformers.length > 0, ownedForeground: () => {
      reminder = { owned: this.ownedReminder(), colors: theme.colors };
      return reminder.owned;
    } });
    this.layouts.set(owner, { signature, reminder, entry: this.cache.put(value, value.rows, 'user') });
    this.constructionObserver?.('plan');
    diagnose(this.diagnostic, 'DEBUG', 'cache', 'User layout built around Pi-owned Markdown; no content logged',
      { width, padding, rows: value.rows.length });
    return value;
  }
}
