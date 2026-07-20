/**
 * Turn a raw `location` frontmatter value into a friendly one-line label for
 * display on a calendar event. A `[[wikilink]]` shows its alias, or the
 * basename of its target when no alias is given; free-text locations are shown
 * verbatim. Never returns an empty string for a non-empty input, so a lone
 * location icon with no text is impossible.
 */
export function formatLocationLabel(raw: string): string {
  const trimmed = raw.trim();
  const wikilink = trimmed.match(/^\[\[(.+?)\]\]$/);
  if (!wikilink) {
    return trimmed;
  }
  const inner = wikilink[1].trim();
  const pipe = inner.indexOf('|');
  const label = pipe !== -1 ? inner.slice(pipe + 1).trim() : (inner.split('/').pop() ?? '').trim();
  // Fall back through inner target then the raw value so we never render blank.
  return label || inner || trimmed;
}
