// Compare persisted JSON, not VM prototypes, undefined properties or object key order.
export function normalize(value, root) {
  const result = JSON.parse(JSON.stringify(value).replaceAll(`${root}/`, '/project/'));
  for (const entry of result.details?.classifications ?? []) {
    if (typeof entry.backup_id === 'string' && /^backup-\d+$/.test(entry.backup_id)) entry.backup_id = 'backup-<id>';
  }
  for (const block of result.content ?? []) {
    if (block.type === 'text') block.text = block.text.replace(/^op_id: op-\d+-[0-9a-f]+$/gm, 'op_id: op-<id>');
  }
  return result;
}

// Bound diagnostics even for megabyte patches. A mismatch never updates the baseline.
export function compare(expected, actual, field = 'result') {
  if (Object.is(expected, actual)) return;
  if (expected && actual && typeof expected === 'object' && typeof actual === 'object' && Array.isArray(expected) === Array.isArray(actual)) {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const path = `${field}.${key}`;
      if (!Object.hasOwn(expected, key)) throw Error(`${path}: unexpected`);
      if (!Object.hasOwn(actual, key)) throw Error(`${path}: missing`);
      compare(expected[key], actual[key], path);
    }
    return;
  }
  if (typeof expected === 'string' && typeof actual === 'string') {
    let at = 0;
    while (expected[at] === actual[at]) at++;
    const excerpt = text => JSON.stringify(text.slice(Math.max(0, at - 16), at + 32));
    throw Error(`${field} at offset ${at}: expected ${excerpt(expected)}, received ${excerpt(actual)}`);
  }
  const show = value => value && typeof value === 'object' ? (Array.isArray(value) ? 'array' : 'object') : JSON.stringify(value)?.slice(0, 100);
  throw Error(`${field}: expected ${show(expected)}, received ${show(actual)}`);
}
