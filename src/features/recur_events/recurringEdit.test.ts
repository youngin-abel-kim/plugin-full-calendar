import { OFCEvent } from '../../types';
import {
  projectOccurrence,
  contentDelta,
  applyContentDelta,
  childSafeDelta,
  isEmptyDelta
} from './recurringEdit';

const master: OFCEvent = {
  type: 'recurring',
  title: 'Standup',
  location: 'Room 1',
  daysOfWeek: ['M'],
  startRecur: '2026-06-01',
  endDate: null,
  allDay: false,
  startTime: '09:00',
  endTime: '10:00',
  skipDates: []
};

describe('projectOccurrence', () => {
  it('projects the master into a single occurrence on the instance date', () => {
    const occ = projectOccurrence(master, '2026-06-15');
    expect(occ.type).toBe('single');
    expect(occ.title).toBe('Standup');
    expect(occ.location).toBe('Room 1');
    expect(occ.allDay).toBe(false);
    const timed = occ as Extract<OFCEvent, { allDay: false }>;
    expect(timed.startTime).toBe('09:00');
    expect(timed.endTime).toBe('10:00');
    const single = occ as Extract<OFCEvent, { type: 'single' }>;
    expect(single.date).toBe('2026-06-15');
  });
});

describe('contentDelta', () => {
  const baseline = projectOccurrence(master, '2026-06-15');

  it('captures only the changed time fields', () => {
    const edited: OFCEvent = { ...baseline, startTime: '11:00', endTime: '12:00' } as OFCEvent;
    expect(contentDelta(baseline, edited)).toEqual({ startTime: '11:00', endTime: '12:00' });
  });

  it('captures a title change but not unchanged fields', () => {
    const edited: OFCEvent = { ...baseline, title: 'Standup v2' };
    expect(contentDelta(baseline, edited)).toEqual({ title: 'Standup v2' });
  });

  it('is empty when nothing propagatable changed (e.g. only the date moved)', () => {
    const edited: OFCEvent = { ...baseline, date: '2026-06-22' } as OFCEvent;
    expect(isEmptyDelta(contentDelta(baseline, edited))).toBe(true);
  });

  it('captures an all-day toggle with its times', () => {
    const edited: OFCEvent = { ...baseline, allDay: true };
    expect(contentDelta(baseline, edited)).toEqual({ allDay: true });
  });
});

describe('applyContentDelta', () => {
  it('overlays the delta and clears times when switching to all-day', () => {
    const result = applyContentDelta(master, { allDay: true });
    expect(result.allDay).toBe(true);
    expect('startTime' in result).toBe(false);
  });

  it('preserves recurrence/identity fields not in the delta', () => {
    const result = applyContentDelta(master, { startTime: '11:00' }) as Extract<
      OFCEvent,
      { type: 'recurring' }
    >;
    expect(result.type).toBe('recurring');
    expect(result.daysOfWeek).toEqual(['M']);
    expect((result as Extract<OFCEvent, { allDay: false }>).startTime).toBe('11:00');
  });
});

describe('childSafeDelta', () => {
  it('drops filename-defining fields so children are relinked by rename instead', () => {
    expect(childSafeDelta({ title: 'X', location: 'Y', startTime: '11:00' })).toEqual({
      location: 'Y',
      startTime: '11:00'
    });
  });
});
