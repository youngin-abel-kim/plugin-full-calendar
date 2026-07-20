/**
 * @file recurringEdit.ts
 * @brief Pure helpers for Google-Calendar-style recurring edits.
 *
 * @description
 * A recurring edit is modelled as a single value: the new data for one occurrence
 * (`editedInstance`) of the series originally at `instanceDate`, applied at a chosen `scope`.
 * These pure functions turn a master + edited occurrence into the primitives the engine needs:
 * a baseline projection, the set of changed content fields, and a way to apply that change.
 * All scope-specific behaviour lives in RecurringEventManager; this file has no side effects.
 *
 * @license See LICENSE.md
 */

import { OFCEvent } from '../../types';

export type RecurringEditScope = 'this' | 'thisAndFollowing' | 'all';

/** Content/time fields that a change to one occurrence can propagate to the rest of the series. */
export type ContentDelta = Partial<
  Pick<
    OFCEvent,
    | 'title'
    | 'category'
    | 'subCategory'
    | 'location'
    | 'description'
    | 'url'
    | 'display'
    | 'notify'
    | 'alarms'
  >
> & { allDay?: boolean; startTime?: string; endTime?: string | null };

const SIMPLE_FIELDS = [
  'title',
  'category',
  'subCategory',
  'location',
  'description',
  'url',
  'display'
] as const;

/** Fields that determine a note's filename, so children get them via rename, not direct delta. */
const FILENAME_FIELDS: (keyof ContentDelta)[] = ['title', 'category', 'subCategory'];

const timeOf = (e: OFCEvent): { startTime?: string; endTime?: string | null } =>
  e.allDay ? {} : { startTime: e.startTime, endTime: e.endTime };

/**
 * Projects a recurring master into the single occurrence on `instanceDate` — the baseline an edit
 * or drag starts from. Content/time fields are inherited from the master; the date is the instance.
 */
export function projectOccurrence(master: OFCEvent, instanceDate: string): OFCEvent {
  return {
    title: master.title,
    category: master.category,
    subCategory: master.subCategory,
    location: master.location,
    description: master.description,
    url: master.url,
    timezone: master.timezone,
    notify: master.notify,
    alarms: master.alarms,
    display: master.display,
    ...timeOf(master),
    allDay: master.allDay,
    type: 'single',
    date: instanceDate,
    endDate: null,
    completed: null
  } as OFCEvent;
}

/**
 * The content/time fields that changed from `baseline` to `edited`. Recurrence, date and identity
 * fields are deliberately excluded — "All events" changes content, not the schedule's shape or dates.
 */
export function contentDelta(baseline: OFCEvent, edited: OFCEvent): ContentDelta {
  const delta: Record<string, unknown> = {};
  for (const f of SIMPLE_FIELDS) {
    if (edited[f] !== baseline[f]) delta[f] = edited[f];
  }
  if (JSON.stringify(edited.notify) !== JSON.stringify(baseline.notify)) {
    delta.notify = edited.notify;
  }
  if (JSON.stringify(edited.alarms) !== JSON.stringify(baseline.alarms)) {
    delta.alarms = edited.alarms;
  }

  const bt = timeOf(baseline);
  const et = timeOf(edited);
  if (edited.allDay !== baseline.allDay) {
    delta.allDay = edited.allDay;
    if (!edited.allDay) {
      delta.startTime = et.startTime;
      delta.endTime = et.endTime;
    }
  } else if (!edited.allDay) {
    if (et.startTime !== bt.startTime) delta.startTime = et.startTime;
    if (et.endTime !== bt.endTime) delta.endTime = et.endTime;
  }
  return delta;
}

/** Applies a content delta to any event, keeping the allDay/time invariant consistent. */
export function applyContentDelta(event: OFCEvent, delta: ContentDelta): OFCEvent {
  const next: Record<string, unknown> = { ...event, ...delta };
  if (delta.allDay === true) {
    delete next.startTime;
    delete next.endTime;
  }
  return next as OFCEvent;
}

/**
 * The subset of a delta safe to apply directly to a child override note. Filename-defining fields
 * (title/category) are dropped because the master's rename path already propagates them to children.
 */
export function childSafeDelta(delta: ContentDelta): ContentDelta {
  const next: ContentDelta = { ...delta };
  for (const f of FILENAME_FIELDS) delete next[f];
  return next;
}

export const isEmptyDelta = (delta: ContentDelta): boolean => Object.keys(delta).length === 0;
