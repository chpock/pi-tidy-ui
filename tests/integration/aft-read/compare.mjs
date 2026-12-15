// Compare persisted JSON, not VM prototypes, undefined properties or object key order.
import { sep } from 'node:path';

function normalizedPath(path, root) {
  return path === root || path.startsWith(root + sep) ? `/project${path.slice(root.length)}` : path;
}

function normalizeHeader(text, actualPath, tag, root) {
  if (typeof text !== 'string' || typeof actualPath !== 'string' || typeof tag !== 'string') return text;
  const header = `[${actualPath}#${tag}]`;
  if (!text.startsWith(header)) return text;
  const rest = text.slice(header.length);
  if (rest && !rest.startsWith('\n') && !rest.startsWith('\r\n')) return text;
  return `[${normalizedPath(actualPath, root)}#${tag}]${rest}`;
}

export function normalize(result, root) {
  const value = JSON.parse(JSON.stringify(result));
  const details = value?.details;
  if (!details || typeof details !== 'object') return value;
  const actualPath = details.requested_path;
  const tag = details.hashline_tag;
  if (typeof actualPath === 'string') details.requested_path = normalizedPath(actualPath, root);
  for (const key of ['content', 'text']) {
    if (typeof details[key] === 'string') details[key] = normalizeHeader(details[key], actualPath, tag, root);
  }
  for (const part of value.content ?? []) {
    if (part.type === 'text' && typeof part.text === 'string') {
      part.text = normalizeHeader(part.text, actualPath, tag, root);
    }
  }
  return value;
}

// Array order and object field presence are part of the saved result contract.
export function compare(expected, actual, field = 'result') {
  if (Object.is(expected, actual)) return;
  if (expected && actual && typeof expected === 'object' && typeof actual === 'object' && Array.isArray(expected) === Array.isArray(actual)) {
    if (Array.isArray(expected)) {
      if (expected.length !== actual.length) throw Error(`${field}.length: expected ${expected.length}, received ${actual.length}`);
      for (let index = 0; index < expected.length; index++) compare(expected[index], actual[index], `${field}[${index}]`);
      return;
    }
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
  const show = value => value && typeof value === 'object'
    ? (Array.isArray(value) ? 'array' : 'object') : JSON.stringify(value) ?? String(value);
  throw Error(`${field}: expected ${show(expected)}, received ${show(actual)}`);
}
