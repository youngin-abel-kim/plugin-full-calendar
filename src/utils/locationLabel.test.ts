import { formatLocationLabel } from './locationLabel';

describe('formatLocationLabel', () => {
  it('returns free text verbatim', () => {
    expect(formatLocationLabel('16층 대회의실')).toBe('16층 대회의실');
    expect(formatLocationLabel('1601')).toBe('1601');
  });

  it('trims surrounding whitespace', () => {
    expect(formatLocationLabel('  Room 5  ')).toBe('Room 5');
  });

  it('shows the basename of a wikilink target', () => {
    expect(formatLocationLabel('[[Locations/Room 1601]]')).toBe('Room 1601');
    expect(formatLocationLabel('[[Room 1601]]')).toBe('Room 1601');
  });

  it('shows the alias of a piped wikilink', () => {
    expect(formatLocationLabel('[[Locations/Room 1601|Main Hall]]')).toBe('Main Hall');
  });

  it('never returns an empty label for a non-empty input', () => {
    expect(formatLocationLabel('[[Locations/]]')).not.toBe('');
    expect(formatLocationLabel('[[|]]')).not.toBe('');
  });

  it('does not treat inline (non-anchored) brackets as a wikilink', () => {
    expect(formatLocationLabel('see [[Room 5]] map')).toBe('see [[Room 5]] map');
  });
});
