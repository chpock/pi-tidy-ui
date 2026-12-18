const marker = '/project/';
const isTemplatePath = path => typeof path === 'string' && path.startsWith(marker);

function bindAt(text, start, root) {
  return text.slice(0, start) + root + '/' + text.slice(start + marker.length);
}

function mapLines(text, map) {
  return text.replace(/[^\n]+/g, (line, start) => {
    if (line.endsWith('\r') && text[start + line.length] === '\n') return map(line.slice(0, -1)) + '\r';
    return map(line);
  });
}

export function bindArguments(args, mode, root) {
  const bound = structuredClone(args);
  if (mode === 'default' && isTemplatePath(bound?.path)) bound.path = bindAt(bound.path, 0, root);
  if (mode === 'hashline' && typeof bound?.patch === 'string') {
    bound.patch = mapLines(bound.patch, line => /^\[\/project\/[^\n]+#[0-9a-fA-F]{4}\]$/.test(line)
      ? bindAt(line, 1, root) : line);
  }
  return bound;
}

const diagnosticPaths = [
  /^file not found: (.*)$/ds,
  /^symbol '.*' not found in (.*)$/ds,
  /^edit_match: no files matched glob '(.*)'$/ds,
  /^edit_match: '.*' not found in any files matching '(.*)'$/ds,
  /^edit_match \(glob\): replacement would leave \d+ of \d+ file\(s\) syntax-invalid; rolled back\. Affected: (.*)$/ds,
];

function bindDiagnostic(text, root) {
  for (const form of diagnosticPaths) {
    const match = form.exec(text);
    // The quoted user string can contain both the marker and a copy of the separator.
    if (match) return isTemplatePath(match[1]) ? bindAt(text, match.indices[1][0], root) : text;
  }
  return text;
}

export function bindExpected(expected, root) {
  const bound = structuredClone(expected);
  if (typeof bound.error === 'string') bound.error = bindDiagnostic(bound.error, root);

  const reportPrefixes = [];
  const tagLines = new Set();
  for (const entry of bound.details?.classifications ?? []) {
    const { requested_path: path, role, final_tag: tag } = entry;
    if (!isTemplatePath(path)) continue;
    if (role === 'primary' || role === 'mv_source') reportPrefixes.push(`${role} ${path}: `);
    if (typeof tag === 'string' && /^[0-9a-fA-F]{4}$/.test(tag)) tagLines.add(`[${path}#${tag}]`);
    entry.requested_path = bindAt(path, 0, root);
  }
  if (reportPrefixes.length || tagLines.size) {
    for (const block of bound.content ?? []) {
      if (block.type !== 'text' || typeof block.text !== 'string') continue;
      block.text = mapLines(block.text, line => {
        if (tagLines.has(line)) return bindAt(line, 1, root);
        if (reportPrefixes.some(prefix => line.startsWith(prefix))) return bindAt(line, line.indexOf(' ') + 1, root);
        return line;
      });
    }
  }

  const headings = new Set();
  for (const file of bound.details?.files ?? []) {
    const { sourcePath, path, additions, deletions } = file;
    if (!isTemplatePath(sourcePath)) continue;
    if (typeof path === 'string' && Number.isInteger(additions) && Number.isInteger(deletions)) {
      headings.add(`${sourcePath} → ${path} (+${additions}/-${deletions})`);
    }
    file.sourcePath = bindAt(sourcePath, 0, root);
  }
  if (headings.size && typeof bound.details.diff === 'string') {
    bound.details.diff = mapLines(bound.details.diff, line => headings.has(line) ? bindAt(line, 0, root) : line);
  }
  return bound;
}
