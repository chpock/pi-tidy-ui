import * as ai from '@earendil-works/pi-ai';

type Method = (this: object, ...args: unknown[]) => unknown;
type Stamp = { generation: object; value: string };

/** An identity for a decoded string, not for a tool call or a provider delta. */
export function observeHashlineArguments() {
  const snapshots = new WeakMap<object, Stamp | null>();
  const generations = new WeakMap<object, object>();
  const read = (args: Record<string, unknown>): object | undefined => {
    const stamp = snapshots.get(args);
    try { return stamp && Object.getOwnPropertyDescriptor(args, 'patch')?.value === stamp.value ? stamp.generation : undefined; }
    catch { snapshots.delete(args); return undefined; }
  };
  let owned = false;
  let restore = () => {};
  try {
    const prototype = (ai as { StreamingJsonParser?: { prototype: object } }).StreamingJsonParser?.prototype;
    if (!prototype) return { read, restore };
    const append = Object.getOwnPropertyDescriptor(prototype, 'append');
    const snapshot = Object.getOwnPropertyDescriptor(prototype, 'snapshot');
    if (!append?.writable || !snapshot?.writable || typeof append.value !== 'function' || typeof snapshot.value !== 'function')
      return { read, restore };
    const nativeAppend = append.value as Method, nativeSnapshot = snapshot.value as Method;
    const current = () => owned && Object.getOwnPropertyDescriptor(prototype, 'append')?.value === appended
      && Object.getOwnPropertyDescriptor(prototype, 'snapshot')?.value === snapped;
    const appended: Method = function (...args) {
      let changes: unknown;
      try { changes = nativeAppend.apply(this, args); }
      catch (error) { generations.delete(this); throw error; }
      if (!current()) { generations.delete(this); return changes; }
      try {
        if (!Array.isArray(changes)) generations.delete(this);
        else for (const change of changes) {
          if (!Array.isArray(change?.path) || change.path.length === 0) generations.delete(this);
          else if (change.path[0] === 'patch') {
            if (change.path.length === 1 && change.kind === 'set') generations.set(this, {});
            else if (change.path.length !== 1 || change.kind !== 'append') generations.delete(this);
          }
        }
      } catch { generations.delete(this); }
      return changes;
    };
    const snapped: Method = function (...args) {
      const value = nativeSnapshot.apply(this, args);
      if (!current() || !value || typeof value !== 'object' || snapshots.has(value)) return value;
      try {
        const generation = generations.get(this);
        const patch: unknown = Object.getOwnPropertyDescriptor(value, 'patch')?.value;
        // Borrow the live snapshot's string so an in-place replacement cannot inherit its stamp.
        snapshots.set(value, generation && typeof patch === 'string' ? { generation, value: patch } : null);
      } catch { generations.delete(this); }
      return value;
    };
    restore = () => {
      owned = false;
      if (Object.getOwnPropertyDescriptor(prototype, 'snapshot')?.value === snapped)
        Object.defineProperty(prototype, 'snapshot', snapshot);
      if (Object.getOwnPropertyDescriptor(prototype, 'append')?.value === appended)
        Object.defineProperty(prototype, 'append', append);
    };
    Object.defineProperty(prototype, 'append', { ...append, value: appended });
    Object.defineProperty(prototype, 'snapshot', { ...snapshot, value: snapped });
    owned = true;
    return { read: (args: Record<string, unknown>) => current() ? read(args) : undefined, restore };
  } catch { restore(); }
  return { read, restore };
}
