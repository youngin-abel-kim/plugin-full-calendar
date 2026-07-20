import { PluginState } from '../../core/PluginState';
/**
 * @file RecurringEventManager.test.ts
 * @brief Tests for RecurringEventManager bug fixes
 */

import { OFCEvent } from '../../types';
import { RecurringEventManager } from './RecurringEventManager';
import EventCache from '../../core/EventCache';
import { CalendarProvider } from '../../providers/Provider';
import { DEFAULT_SETTINGS, FullCalendarSettings } from '../../types/settings';
import FullCalendarPlugin from '../../main';
import type { ProviderRegistry } from '../../providers/ProviderRegistry';

const mockOpenDeleteRecurringModal = jest.fn();
const mockDeleteRecurringModalConstructor = jest.fn();

// Mock Obsidian
jest.mock(
  'obsidian',
  () => ({
    Modal: class {},
    Notice: class {},
    Plugin: class {},
    TFile: class {},
    TFolder: class {},
    TAbstractFile: class {},
    normalizePath: (path: string) => path.replace(/\\/g, '/')
  }),
  { virtual: true }
);

// Mock dependencies
jest.mock('../../core/EventCache');
jest.mock('../../ui/modals/DeleteRecurringModal', () => ({
  DeleteRecurringModal: jest.fn().mockImplementation((...args: unknown[]) => {
    mockDeleteRecurringModalConstructor(...args);
    return { open: mockOpenDeleteRecurringModal };
  })
}));

describe('RecurringEventManager', () => {
  let manager: RecurringEventManager;
  let mockCache: jest.Mocked<EventCache>;
  let mockProvider: jest.Mocked<CalendarProvider<unknown>>;

  const mockPlugin = {
    app: {},
    settings: DEFAULT_SETTINGS,
    providerRegistry: {
      getSource: jest.fn(),
      getInstance: jest.fn()
    }
  } as unknown as FullCalendarPlugin;

  const setPluginStateFromMock = (plugin: unknown) => {
    const state = plugin as {
      settings: FullCalendarSettings;
      providerRegistry: ProviderRegistry;
    };

    PluginState.setSettings(state.settings);
    PluginState.setProviderRegistry(state.providerRegistry);
  };

  beforeEach(() => {
    setPluginStateFromMock(mockPlugin);
    (PluginState.getProviderRegistry().getSource as jest.Mock).mockClear();
    (PluginState.getProviderRegistry().getInstance as jest.Mock)?.mockClear();

    // Create mock calendar
    mockProvider = {
      type: 'test',
      displayName: 'Test Provider',
      getCapabilities: jest.fn(() => ({
        canCreate: true,
        canEdit: true,
        canDelete: true
      })),
      getEventHandle: jest.fn((event: OFCEvent) => ({ persistentId: event.title }))
    } as unknown as jest.Mocked<CalendarProvider<unknown>>;

    // Create mock cache
    mockCache = {
      getEventById: jest.fn(),
      updateEventWithId: jest.fn(),
      deleteEvent: jest.fn(),
      processEvent: jest.fn(),
      addEvent: jest.fn(),
      flushUpdateQueue: jest.fn(),
      getSessionId: jest.fn(),
      getGlobalIdentifier: jest.fn(
        (event: OFCEvent, calendarId: string) => `${calendarId}::${event.title}`
      ),
      updateQueue: {
        toRemove: new Set<string>(),
        toAdd: new Map()
      },
      generateId: jest.fn().mockReturnValue('override-session-id'),
      enhancer: {
        enhance: jest.fn((event: OFCEvent) => event),
        prepareForStorage: jest.fn((event: OFCEvent) => event)
      },
      store: {
        getEventDetails: jest.fn(),
        getAllEvents: jest.fn().mockReturnValue([]),
        add: jest.fn(),
        delete: jest.fn()
      },
      calendars: new Map([['test-calendar', mockProvider]]),
      plugin: mockPlugin
    } as unknown as jest.Mocked<EventCache>;

    manager = new RecurringEventManager(mockCache, mockPlugin);
    mockOpenDeleteRecurringModal.mockClear();
    mockDeleteRecurringModalConstructor.mockClear();
  });

  describe('handleDelete', () => {
    beforeEach(() => {
      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'local',
        id: 'test-calendar',
        directory: 'events'
      });
      (PluginState.getProviderRegistry().getInstance as jest.Mock).mockReturnValue(mockProvider);
    });

    it('does not show recurring delete options for single standalone events', async () => {
      const event: OFCEvent = {
        type: 'single',
        title: 'One-off',
        date: '2026-06-08',
        endDate: null,
        allDay: true
      };
      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'event-id',
        calendarId: 'test-calendar',
        event,
        location: null
      });

      await expect(manager.handleDelete('event-id', event)).resolves.toBe(false);
      expect(mockOpenDeleteRecurringModal).not.toHaveBeenCalled();
    });

    it('shows recurring delete options for recurring masters even without child overrides', async () => {
      const event: OFCEvent = {
        type: 'recurring',
        title: 'Daily standup',
        daysOfWeek: ['M', 'T', 'W', 'R', 'F'],
        endDate: null,
        allDay: false,
        startTime: '09:00',
        endTime: '09:30',
        skipDates: []
      };
      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'master-id',
        calendarId: 'test-calendar',
        event,
        location: null
      });

      await expect(manager.handleDelete('master-id', event)).resolves.toBe(true);
      expect(mockOpenDeleteRecurringModal).toHaveBeenCalledTimes(1);
      expect(mockDeleteRecurringModalConstructor).toHaveBeenCalledWith(
        mockPlugin.app,
        expect.any(Function),
        expect.any(Function),
        undefined,
        undefined,
        false
      );
    });

    it('deletes CalDAV recurrence overrides through the provider when deleting only one instance', async () => {
      const masterEvent: OFCEvent = {
        type: 'rrule',
        title: 'Daily standup',
        uid: 'series-1',
        startDate: '2026-06-01',
        endDate: null,
        rrule: 'FREQ=DAILY',
        skipDates: [],
        allDay: false,
        startTime: '09:00',
        endTime: '09:30'
      };
      const overrideEvent: OFCEvent = {
        type: 'single',
        title: 'Daily standup moved',
        uid: 'series-1',
        recurrenceId: '2026-06-08T09:00:00.000+02:00',
        date: '2026-06-08',
        endDate: null,
        allDay: false,
        startTime: '10:00',
        endTime: '10:30'
      };

      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'caldav',
        id: 'test-calendar'
      });
      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'override-id',
        calendarId: 'test-calendar',
        event: overrideEvent,
        location: null
      });
      (mockCache.store.getAllEvents as jest.Mock).mockReturnValue([
        {
          id: 'master-id',
          calendarId: 'test-calendar',
          event: masterEvent,
          location: null
        }
      ]);

      await expect(manager.handleDelete('override-id', overrideEvent)).resolves.toBe(true);
      const constructorCalls = mockDeleteRecurringModalConstructor.mock.calls as unknown as Array<
        [unknown, unknown, unknown, () => void]
      >;
      const deleteInstance = constructorCalls[0][3];
      deleteInstance();
      await Promise.resolve();

      const cacheMocks = mockCache as unknown as { deleteEvent: jest.Mock };
      expect(cacheMocks.deleteEvent).toHaveBeenCalledWith('override-id', {
        silent: true,
        force: true
      });
    });
  });

  describe('modifyRecurringInstance', () => {
    const masterEvent: OFCEvent = {
      type: 'rrule',
      title: 'Weekly Remote Meeting',
      uid: 'remote-master',
      startDate: '2026-06-01',
      endDate: null,
      rrule: 'FREQ=WEEKLY',
      skipDates: [],
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      notify: { value: 15 },
      alarms: [{ minutesBefore: 15, action: 'DISPLAY' }]
    };

    const overrideEvent: OFCEvent = {
      type: 'single',
      title: 'Weekly Remote Meeting moved',
      uid: 'remote-master',
      date: '2026-06-08',
      endDate: null,
      allDay: false,
      startTime: '11:00',
      endTime: '12:00'
    };

    it('updates native provider masters in cache without rewriting the master event', async () => {
      (mockProvider.getCapabilities as jest.Mock).mockReturnValue({
        canCreate: true,
        canEdit: true,
        canDelete: true,
        ownsRecurringInstanceOverrides: true
      });
      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'caldav',
        id: 'test-calendar'
      });
      (PluginState.getProviderRegistry().getInstance as jest.Mock).mockReturnValue(mockProvider);
      (
        PluginState.getProviderRegistry() as unknown as {
          createInstanceOverrideInProvider: jest.Mock;
        }
      ).createInstanceOverrideInProvider = jest.fn().mockResolvedValue([overrideEvent, null]);

      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'master-session-id',
        calendarId: 'test-calendar',
        event: masterEvent,
        location: null
      });

      await manager.modifyRecurringInstance('master-session-id', '2026-06-08', overrideEvent);

      expect(
        (
          PluginState.getProviderRegistry() as unknown as {
            createInstanceOverrideInProvider: jest.Mock;
          }
        ).createInstanceOverrideInProvider
      ).toHaveBeenCalledWith(
        'test-calendar',
        masterEvent,
        '2026-06-08',
        expect.objectContaining({
          notify: { value: 15 },
          alarms: [{ minutesBefore: 15, action: 'DISPLAY' }]
        })
      );
      const cacheMocks = mockCache as unknown as {
        processEvent: jest.Mock;
        flushUpdateQueue: jest.Mock;
        store: {
          delete: jest.Mock;
          add: jest.Mock;
        };
      };
      expect(cacheMocks.processEvent).not.toHaveBeenCalled();
      expect(cacheMocks.flushUpdateQueue).not.toHaveBeenCalled();
      expect(cacheMocks.store.delete).toHaveBeenCalledWith('master-session-id');
      expect(cacheMocks.store.add).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'master-session-id',
          calendarId: 'test-calendar',
          event: expect.objectContaining({ skipDates: ['2026-06-08'] }) as OFCEvent
        })
      );
      expect(mockCache.updateQueue.toRemove.has('master-session-id')).toBe(true);
      expect(mockCache.updateQueue.toAdd.get('override-session-id')).toMatchObject({
        event: overrideEvent,
        calendarId: 'test-calendar'
      });
    });

    it('stamps recurrenceId on local overrides so they stay linked to the series', async () => {
      (mockProvider.getCapabilities as jest.Mock).mockReturnValue({
        canCreate: true,
        canEdit: true,
        canDelete: true
        // no ownsRecurringInstanceOverrides -> local emulation path
      });
      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'local',
        id: 'test-calendar',
        directory: 'events'
      });
      (PluginState.getProviderRegistry().getInstance as jest.Mock).mockReturnValue(mockProvider);
      const createInstanceOverrideInProvider = jest.fn().mockResolvedValue([overrideEvent, null]);
      (
        PluginState.getProviderRegistry() as unknown as {
          createInstanceOverrideInProvider: jest.Mock;
        }
      ).createInstanceOverrideInProvider = createInstanceOverrideInProvider;

      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'master-session-id',
        calendarId: 'test-calendar',
        event: masterEvent,
        location: null
      });

      await manager.modifyRecurringInstance('master-session-id', '2026-06-08', overrideEvent);

      expect(createInstanceOverrideInProvider).toHaveBeenCalledWith(
        'test-calendar',
        masterEvent,
        '2026-06-08',
        expect.objectContaining({ recurrenceId: '2026-06-08' })
      );
      // Local path writes the master's skipDate to disk via processEvent.
      const cacheMocks = mockCache as unknown as { processEvent: jest.Mock };
      expect(cacheMocks.processEvent).toHaveBeenCalledWith(
        'master-session-id',
        expect.any(Function),
        { silent: true }
      );
    });

    it('updates an existing override in place instead of creating a duplicate (upsert)', async () => {
      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'local',
        id: 'test-calendar',
        directory: 'events'
      });
      (PluginState.getProviderRegistry().getInstance as jest.Mock).mockReturnValue(mockProvider);
      const createInstanceOverrideInProvider = jest.fn();
      (
        PluginState.getProviderRegistry() as unknown as {
          createInstanceOverrideInProvider: jest.Mock;
        }
      ).createInstanceOverrideInProvider = createInstanceOverrideInProvider;

      const existingOverride = {
        id: 'existing-override',
        calendarId: 'test-calendar',
        location: null,
        event: {
          type: 'single',
          title: 'Weekly Remote Meeting moved',
          uid: 'remote-master',
          recurringEventId: 'remote-master',
          recurrenceId: '2026-06-08',
          date: '2026-06-08',
          endDate: null,
          allDay: false,
          startTime: '10:00',
          endTime: '11:00'
        } as OFCEvent
      };

      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'master-session-id',
        calendarId: 'test-calendar',
        event: masterEvent,
        location: null
      });
      (mockCache.store.getAllEvents as jest.Mock).mockReturnValue([existingOverride]);

      await manager.modifyRecurringInstance('master-session-id', '2026-06-08', overrideEvent);

      const cacheMocks = mockCache as unknown as { updateEventWithId: jest.Mock };
      expect(cacheMocks.updateEventWithId).toHaveBeenCalledWith('existing-override', overrideEvent);
      expect(createInstanceOverrideInProvider).not.toHaveBeenCalled();
    });
  });

  describe('applyThisAndFollowing', () => {
    const masterEvent: OFCEvent = {
      type: 'recurring',
      title: 'Weekly Meeting',
      daysOfWeek: ['M'],
      startRecur: '2026-06-01',
      endRecur: undefined,
      endDate: null,
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      skipDates: ['2026-06-15', '2026-07-06']
    };

    const childBefore = {
      id: 'child-before',
      calendarId: 'test-calendar',
      location: null,
      event: {
        type: 'single',
        title: 'Weekly Meeting',
        date: '2026-06-08',
        recurrenceId: '2026-06-08',
        recurringEventId: 'Weekly Meeting',
        endDate: null,
        allDay: false,
        startTime: '09:00',
        endTime: '10:00'
      } as OFCEvent
    };

    const childAfter = {
      id: 'child-after',
      calendarId: 'test-calendar',
      location: null,
      event: {
        type: 'single',
        title: 'Weekly Meeting',
        date: '2026-06-29',
        recurrenceId: '2026-06-29',
        recurringEventId: 'Weekly Meeting',
        endDate: null,
        allDay: false,
        startTime: '09:00',
        endTime: '10:00'
      } as OFCEvent
    };

    const modifiedInstance: OFCEvent = {
      type: 'single',
      title: 'Weekly Meeting',
      date: '2026-06-22',
      endDate: null,
      allDay: false,
      startTime: '10:30',
      endTime: '11:30'
    };

    let createEventInProvider: jest.Mock;

    beforeEach(() => {
      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'local',
        id: 'test-calendar',
        directory: 'events'
      });
      (PluginState.getProviderRegistry().getInstance as jest.Mock).mockReturnValue(mockProvider);

      createEventInProvider = jest
        .fn()
        .mockResolvedValue([
          masterEvent,
          { file: { path: 'events/(Every M) Weekly Meeting-_-_-1.md' } }
        ]);
      (
        PluginState.getProviderRegistry() as unknown as { createEventInProvider: jest.Mock }
      ).createEventInProvider = createEventInProvider;

      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'master-session-id',
        calendarId: 'test-calendar',
        event: masterEvent,
        location: { path: 'events/(Every M) Weekly Meeting.md', lineNumber: undefined }
      });
      (mockCache.store.getAllEvents as jest.Mock).mockReturnValue([childBefore, childAfter]);
    });

    it('creates a forward master starting on the split date with the edited timing', async () => {
      await manager.applyThisAndFollowing('master-session-id', '2026-06-22', modifiedInstance);

      expect(createEventInProvider).toHaveBeenCalledTimes(1);
      const [calId, forward] = createEventInProvider.mock.calls[0] as [string, OFCEvent];
      expect(calId).toBe('test-calendar');
      expect(forward).toMatchObject({
        type: 'recurring',
        daysOfWeek: ['M'],
        startRecur: '2026-06-22',
        skipDates: ['2026-07-06'], // only the EXDATE on/after the split moves forward
        allDay: false,
        startTime: '10:30',
        endTime: '11:30'
      });
    });

    it('truncates the original master to end the day before the split', async () => {
      await manager.applyThisAndFollowing('master-session-id', '2026-06-22', modifiedInstance);

      const calls = (mockCache as unknown as { processEvent: jest.Mock }).processEvent.mock
        .calls as Array<[string, (e: OFCEvent) => OFCEvent, unknown]>;
      const masterCall = calls.find(c => c[0] === 'master-session-id');
      expect(masterCall).toBeDefined();
      const truncated = masterCall![1](masterEvent);
      expect(truncated).toMatchObject({
        endRecur: '2026-06-21',
        skipDates: ['2026-06-15'] // only the earlier EXDATE stays
      });
    });

    it('relinks only overrides on/after the split to the new master', async () => {
      await manager.applyThisAndFollowing('master-session-id', '2026-06-22', modifiedInstance);

      const calls = (mockCache as unknown as { processEvent: jest.Mock }).processEvent.mock
        .calls as Array<[string, (e: OFCEvent) => OFCEvent, unknown]>;
      const afterCall = calls.find(c => c[0] === 'child-after');
      const beforeCall = calls.find(c => c[0] === 'child-before');

      expect(afterCall).toBeDefined();
      expect(beforeCall).toBeUndefined();
      const relinked = afterCall![1](childAfter.event);
      expect(relinked.recurringEventId).toBe('(Every M) Weekly Meeting-_-_-1.md');
    });
  });

  describe('applyToAllEvents', () => {
    const masterEvent: OFCEvent = {
      type: 'recurring',
      title: 'Weekly Meeting',
      daysOfWeek: ['M'],
      startRecur: '2026-06-01',
      endDate: null,
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      skipDates: ['2026-06-15', '2026-06-22']
    };

    const makeChild = (id: string, date: string, title: string) => ({
      id,
      calendarId: 'test-calendar',
      location: null,
      event: {
        type: 'single',
        title,
        date,
        recurrenceId: date,
        recurringEventId: 'Weekly Meeting',
        endDate: null,
        allDay: false,
        startTime: '09:00',
        endTime: '10:00'
      } as OFCEvent
    });

    const child1 = makeChild('child-1', '2026-06-15', 'Custom title'); // customised exception
    const child2 = makeChild('child-2', '2026-06-22', 'Weekly Meeting');

    beforeEach(() => {
      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'local',
        id: 'test-calendar',
        directory: 'events'
      });
      (PluginState.getProviderRegistry().getInstance as jest.Mock).mockReturnValue(mockProvider);
      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'master-session-id',
        calendarId: 'test-calendar',
        event: masterEvent,
        location: { path: 'events/(Every M) Weekly Meeting.md', lineNumber: undefined }
      });
      (mockCache.store.getAllEvents as jest.Mock).mockReturnValue([child1, child2]);
    });

    it('applies a time change to the master AND every existing exception', async () => {
      const edited: OFCEvent = {
        type: 'single',
        title: 'Weekly Meeting',
        date: '2026-06-08',
        endDate: null,
        allDay: false,
        startTime: '11:00',
        endTime: '12:00'
      };

      await manager.applyToAllEvents('master-session-id', '2026-06-08', edited);

      const updates = (mockCache as unknown as { updateEventWithId: jest.Mock }).updateEventWithId
        .mock.calls as Array<[string, OFCEvent]>;

      const master = updates.find(c => c[0] === 'master-session-id');
      expect(master?.[1]).toMatchObject({
        type: 'recurring',
        startTime: '11:00',
        endTime: '12:00'
      });

      const c1 = updates.find(c => c[0] === 'child-1');
      const c2 = updates.find(c => c[0] === 'child-2');
      // Both exceptions get the new time...
      expect(c1?.[1]).toMatchObject({ startTime: '11:00', endTime: '12:00' });
      expect(c2?.[1]).toMatchObject({ startTime: '11:00', endTime: '12:00' });
      // ...but an exception's own customised title is preserved (only changed fields propagate).
      expect(c1?.[1].title).toBe('Custom title');
    });

    it('is a no-op when nothing propagatable changed (only the date moved)', async () => {
      const edited: OFCEvent = {
        type: 'single',
        title: 'Weekly Meeting',
        date: '2026-06-09',
        endDate: null,
        allDay: false,
        startTime: '09:00',
        endTime: '10:00'
      };

      await manager.applyToAllEvents('master-session-id', '2026-06-08', edited);

      expect(
        (mockCache as unknown as { updateEventWithId: jest.Mock }).updateEventWithId
      ).not.toHaveBeenCalled();
    });

    it('diffs an exception edit against the exception, not the master, so it cannot clobber others', async () => {
      const masterWithLoc: OFCEvent = { ...masterEvent, location: 'Main room' };
      const exception = {
        id: 'child-1',
        calendarId: 'test-calendar',
        location: null,
        event: {
          type: 'single',
          title: 'Weekly Meeting',
          location: 'Side room',
          date: '2026-06-15',
          recurrenceId: '2026-06-15',
          recurringEventId: 'Weekly Meeting',
          endDate: null,
          allDay: false,
          startTime: '09:00',
          endTime: '10:00'
        } as OFCEvent
      };
      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        id: 'master-session-id',
        calendarId: 'test-calendar',
        event: masterWithLoc,
        location: { path: 'events/(Every M) Weekly Meeting.md', lineNumber: undefined }
      });
      (mockCache.store.getAllEvents as jest.Mock).mockReturnValue([exception]);

      // User edits the exception on 2026-06-15: keeps its 'Side room', changes only the time.
      const edited: OFCEvent = {
        type: 'single',
        title: 'Weekly Meeting',
        location: 'Side room',
        date: '2026-06-15',
        endDate: null,
        allDay: false,
        startTime: '11:00',
        endTime: '12:00'
      };
      await manager.applyToAllEvents('master-session-id', '2026-06-15', edited);

      const updates = (mockCache as unknown as { updateEventWithId: jest.Mock }).updateEventWithId
        .mock.calls as Array<[string, OFCEvent]>;
      const master = updates.find(c => c[0] === 'master-session-id');
      expect(master?.[1]).toMatchObject({ startTime: '11:00' });
      // The exception's own 'Side room' must NOT leak onto the master (its 'Main room' is kept).
      expect(master?.[1].location).toBe('Main room');
    });
  });

  describe('applyScopedEdit', () => {
    it('resolves the master from an exception id and dispatches the scope to the series', async () => {
      const masterStored = {
        id: 'master-1',
        calendarId: 'test-calendar',
        location: { path: 'events/(Every M) Weekly Meeting.md', lineNumber: undefined },
        event: {
          type: 'recurring',
          title: 'Weekly Meeting',
          uid: 'Weekly Meeting',
          daysOfWeek: ['M'],
          startRecur: '2026-06-01',
          endDate: null,
          allDay: false,
          startTime: '09:00',
          endTime: '10:00',
          skipDates: ['2026-06-15']
        } as OFCEvent
      };
      const override = {
        id: 'override-1',
        calendarId: 'test-calendar',
        location: null,
        event: {
          type: 'single',
          title: 'Weekly Meeting',
          recurringEventId: 'Weekly Meeting',
          recurrenceId: '2026-06-15',
          date: '2026-06-15',
          endDate: null,
          allDay: false,
          startTime: '09:00',
          endTime: '10:00'
        } as OFCEvent
      };
      (mockCache.store.getEventDetails as jest.Mock).mockImplementation((id: string) =>
        id === 'master-1' ? masterStored : id === 'override-1' ? override : undefined
      );
      (mockCache.store.getAllEvents as jest.Mock).mockReturnValue([override, masterStored]);

      const edited: OFCEvent = {
        type: 'single',
        title: 'Weekly Meeting',
        date: '2026-06-15',
        endDate: null,
        allDay: false,
        startTime: '11:00',
        endTime: '12:00'
      };
      await manager.applyScopedEdit('override-1', '2026-06-15', edited, 'all');

      const updates = (mockCache as unknown as { updateEventWithId: jest.Mock }).updateEventWithId
        .mock.calls as Array<[string, OFCEvent]>;
      // The RESOLVED master (master-1) is updated — not the clicked override treated as a master.
      expect(updates.find(c => c[0] === 'master-1')?.[1]).toMatchObject({ startTime: '11:00' });
    });
  });

  describe('toggleRecurringInstance - undoing completed task', () => {
    beforeEach(() => {
      // Mock the provider registry to return our test provider and config
      (PluginState.getProviderRegistry().getSource as jest.Mock).mockReturnValue({
        type: 'test',
        config: { directory: 'events' }
      });
      // The getProviderAndConfig helper now uses getInstance, so we mock that.
      (PluginState.getProviderRegistry().getInstance as jest.Mock).mockReturnValue(mockProvider);
    });

    const masterEvent: OFCEvent = {
      type: 'recurring',
      title: 'Weekly Meeting',
      daysOfWeek: ['M'],
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      isTask: true,
      skipDates: ['2023-11-20'],
      endDate: null
    };

    const originalOverrideEvent: OFCEvent = {
      type: 'single',
      title: 'Weekly Meeting',
      date: '2023-11-20',
      endDate: null,
      allDay: false,
      startTime: '09:00',
      endTime: '10:00',
      completed: '2023-11-20T10:00:00.000Z',
      recurringEventId: 'Weekly Meeting'
    };

    const modifiedTimingOverrideEvent: OFCEvent = {
      type: 'single',
      title: 'Weekly Meeting',
      date: '2023-11-20',
      endDate: null,
      allDay: false,
      startTime: '10:00', // Modified from 09:00
      endTime: '11:00', // Modified from 10:00
      completed: '2023-11-20T11:00:00.000Z',
      recurringEventId: 'Weekly Meeting'
    };

    it('should delete override when timing is unchanged from original', async () => {
      // Setup: child override has original timing
      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        event: originalOverrideEvent,
        calendarId: 'test-calendar',
        location: { path: 'test.md', lineNumber: 1 }
      });

      // Act: undo completion
      await manager.toggleRecurringInstance('child-event-id', '2023-11-20', false);

      // Assert: should delete the override
      const safeMockCache = mockCache as unknown as {
        deleteEvent: jest.Mock;
        updateEventWithId: jest.Mock;
      };
      expect(safeMockCache.deleteEvent).toHaveBeenCalledWith('child-event-id');
      expect(safeMockCache.updateEventWithId).not.toHaveBeenCalled();
    });

    it('should preserve override and change completion status when timing is modified', async () => {
      // Setup: child override has modified timing
      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        event: modifiedTimingOverrideEvent,
        calendarId: 'test-calendar',
        location: { path: 'test.md', lineNumber: 1 }
      });

      // Mock getting the master event session ID and the master event itself
      mockCache.getSessionId.mockResolvedValue('master-event-id');
      mockCache.getEventById.mockReturnValue(masterEvent);

      // Act: undo completion
      await manager.toggleRecurringInstance('child-event-id', '2023-11-20', false);

      // Assert: should preserve override but change completion status
      const safeMockCache = mockCache as unknown as {
        deleteEvent: jest.Mock;
        updateEventWithId: jest.Mock;
      };
      expect(safeMockCache.deleteEvent).not.toHaveBeenCalled();
      expect(safeMockCache.updateEventWithId).toHaveBeenCalledWith(
        'child-event-id',
        expect.objectContaining({
          completed: false
        })
      );
    });

    it('should preserve override when endDate is modified', async () => {
      const modifiedEndDateOverride: OFCEvent = {
        ...originalOverrideEvent,
        endDate: '2023-11-21', // Multi-day event
        completed: '2023-11-20T10:00:00.000Z'
      };

      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        event: modifiedEndDateOverride,
        calendarId: 'test-calendar',
        location: { path: 'test.md', lineNumber: 1 }
      });

      // Mock getting the master event session ID and the master event itself
      mockCache.getSessionId.mockResolvedValue('master-event-id');
      mockCache.getEventById.mockReturnValue(masterEvent);

      // Act: undo completion
      await manager.toggleRecurringInstance('child-event-id', '2023-11-20', false);

      // Assert: should preserve override
      const safeMockCache = mockCache as unknown as {
        deleteEvent: jest.Mock;
        updateEventWithId: jest.Mock;
      };
      expect(safeMockCache.deleteEvent).not.toHaveBeenCalled();
      expect(safeMockCache.updateEventWithId).toHaveBeenCalledWith(
        'child-event-id',
        expect.objectContaining({
          completed: false
        })
      );
    });

    it('should preserve override when allDay status is changed', async () => {
      const modifiedAllDayOverride: OFCEvent = {
        type: 'single',
        title: 'Weekly Meeting',
        date: '2023-11-20',
        endDate: null,
        allDay: true, // Changed from false
        completed: '2023-11-20T10:00:00.000Z',
        recurringEventId: 'Weekly Meeting'
      };

      (mockCache.store.getEventDetails as jest.Mock).mockReturnValue({
        event: modifiedAllDayOverride,
        calendarId: 'test-calendar',
        location: { path: 'test.md', lineNumber: 1 }
      });

      // Mock getting the master event session ID and the master event itself
      mockCache.getSessionId.mockResolvedValue('master-event-id');
      mockCache.getEventById.mockReturnValue(masterEvent);

      // Act: undo completion
      await manager.toggleRecurringInstance('child-event-id', '2023-11-20', false);

      // Assert: should preserve override
      const safeMockCache = mockCache as unknown as {
        deleteEvent: jest.Mock;
        updateEventWithId: jest.Mock;
      };
      expect(safeMockCache.deleteEvent).not.toHaveBeenCalled();
      expect(safeMockCache.updateEventWithId).toHaveBeenCalledWith(
        'child-event-id',
        expect.objectContaining({
          completed: false
        })
      );
    });
  });
});
