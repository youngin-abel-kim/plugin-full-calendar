import { showNotice } from '../../utils/showNotice';

import { DateTime } from 'luxon';
import { EventApi, EventClickArg } from '@fullcalendar/core';
import { PluginState } from '../../core/PluginState';
import { FullCalendarSettings } from '../../types/settings';
import type {
  RecurringInstanceState,
  RecurringInstanceStateProvider
} from '../../providers/Provider';
import { t } from '../../features/i18n/i18n';
import { dateEndpointsToFrontmatter, fromEventApi } from '../../core/interop';
import { ViewContext } from './ViewContext';
import { LinkedNoteIndex } from '../../providers/utils/LinkedNoteIndex';
import { OFCEvent } from '../../types';

const getEventDate = (eventApi: EventApi): string | null =>
  eventApi.start ? DateTime.fromJSDate(eventApi.start).toISODate() : null;

export class ViewEventInteractionHandler {
  constructor(private ctx: ViewContext) {}

  public async getRecurringTaskInstanceState(
    eventApi: EventApi
  ): Promise<RecurringInstanceState | null> {
    const eventId = eventApi.id;
    const eventDetails = PluginState.getCache().store.getEventDetails(eventId);
    if (!eventDetails) return null;

    const { event, calendarId } = eventDetails;
    const provider = PluginState.getProviderRegistry().getInstance(calendarId);
    const isRecurringSystem =
      event.type === 'recurring' || event.type === 'rrule' || !!event.recurringEventId;
    if (!provider || !isRecurringSystem || !eventApi.start) {
      return null;
    }

    if (
      'getRecurringInstanceState' in provider &&
      typeof provider.getRecurringInstanceState === 'function'
    ) {
      const instanceDate = DateTime.fromJSDate(eventApi.start).toISODate();
      if (!instanceDate) {
        return null;
      }

      return await (
        provider as unknown as RecurringInstanceStateProvider
      ).getRecurringInstanceState(event, instanceDate);
    }

    return null;
  }

  public async handleEventClick(info: EventClickArg): Promise<void> {
    try {
      const instanceDate = info.event.start
        ? DateTime.fromJSDate(info.event.start).toISODate() || undefined
        : undefined;

      if (info.jsEvent.getModifierState('Control') || info.jsEvent.getModifierState('Meta')) {
        const eventDetails = PluginState.getCache().store.getEventDetails(info.event.id);
        if (eventDetails) {
          const { calendarId, event } = eventDetails;
          const provider = PluginState.getProviderRegistry().getInstance(calendarId);
          if (provider && 'linkedNoteIndex' in provider && provider.linkedNoteIndex) {
            const linkedFile = (provider.linkedNoteIndex as LinkedNoteIndex).getFileForEvent(
              event.uid || '',
              instanceDate
            );
            if (linkedFile) {
              const leaf = this.ctx.app.workspace.getLeaf(true);
              await leaf.openFile(linkedFile);
              return;
            }
          }
        }
        const { openFileForEvent } = await import('../../utils/eventActions');
        await openFileForEvent(PluginState.getCache(), this.ctx.app, info.event.id);
        return;
      }

      if (!PluginState.getCache().isEventEditable(info.event.id)) {
        const { launchEventDetailsModal } = await import('../modals/event_modal');
        launchEventDetailsModal(this.ctx.plugin, info.event.id, instanceDate);
        return;
      }

      const eventDetails = PluginState.getCache().store.getEventDetails(info.event.id);
      if (!eventDetails) return;

      const { calendarId } = eventDetails;
      const capabilities = PluginState.getProviderRegistry().getCapabilities(calendarId);

      if (capabilities?.hasCustomEditUI) {
        const provider = PluginState.getProviderRegistry().getInstance(calendarId);
        if (
          provider &&
          'editInProviderUI' in provider &&
          typeof provider.editInProviderUI === 'function'
        ) {
          await (
            provider as unknown as { editInProviderUI: (id: string) => Promise<void> }
          ).editInProviderUI(info.event.id);
        } else {
          console.error(
            `Provider for ${calendarId} claims hasCustomEditUI but method is not implemented.`
          );
          const { launchEditModal } = await import('../modals/event_modal');
          launchEditModal(this.ctx.plugin, info.event.id, instanceDate);
        }
      } else {
        const { launchEditModal } = await import('../modals/event_modal');
        launchEditModal(this.ctx.plugin, info.event.id, instanceDate);
      }
    } catch (e) {
      if (e instanceof Error) {
        console.warn(e);
        showNotice(e.message);
      }
    }
  }

  public async handleSelect(
    start: Date,
    end: Date,
    allDay: boolean,
    viewType: string
  ): Promise<void> {
    if (allDay) {
      end.setDate(end.getDate() - 1);
    }
    const config = this.ctx.viewEnhancer
      ? (this.ctx.viewEnhancer.getCalendarConfig() as FullCalendarSettings)
      : PluginState.getSettings();

    const displayZone = config.displayTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const partialEvent = dateEndpointsToFrontmatter(start, end, allDay, displayZone);
    try {
      if (config.clickToCreateEventFromMonthView || viewType !== 'dayGridMonth') {
        const { launchCreateModal } = await import('../modals/event_modal');
        launchCreateModal(this.ctx.plugin, partialEvent);
      } else {
        this.ctx.fullCalendarView?.changeView('timeGridDay');
        this.ctx.fullCalendarView?.gotoDate(start);
      }
    } catch (e) {
      if (e instanceof Error) {
        console.error(e);
        showNotice(e.message);
      }
    }
  }

  public async handleModifyEvent(
    newEvent: EventApi,
    oldEvent: EventApi,
    newResource?: string
  ): Promise<boolean> {
    try {
      const config = this.ctx.viewEnhancer
        ? (this.ctx.viewEnhancer.getCalendarConfig() as FullCalendarSettings)
        : PluginState.getSettings();

      const originalEvent = PluginState.getCache().getEventById(oldEvent.id);
      if (!originalEvent) {
        throw new Error('Original event not found in cache.');
      }

      const editedInstance = fromEventApi(newEvent, config, newResource);

      // Dragging/resizing any occurrence of a series (a master occurrence or an existing exception):
      // prompt for the scope; the engine resolves the master from the clicked event id.
      const isSeriesOccurrence =
        originalEvent.type === 'rrule' ||
        originalEvent.type === 'recurring' ||
        (originalEvent.type === 'single' &&
          !!(originalEvent.recurringEventId || originalEvent.recurrenceId));
      if (isSeriesOccurrence) {
        const instanceDate = originalEvent.recurrenceId ?? getEventDate(oldEvent);
        if (instanceDate) {
          await this.promptRecurringScope(oldEvent.id, instanceDate, editedInstance);
          return false;
        }
      }

      const didModify = await PluginState.getCache().updateEventWithId(oldEvent.id, editedInstance);
      return !!didModify;
    } catch (e: unknown) {
      console.error(e);
      if (e instanceof Error) {
        showNotice(e.message);
      } else {
        showNotice(t('ui.view.errors.modifyEventFailed'));
      }
      return false;
    }
  }

  /**
   * Opens the scope picker for a recurring drag/resize and routes the chosen scope to the single
   * engine entry point. All per-scope behaviour lives in the engine; this just supplies the inputs.
   */
  private async promptRecurringScope(
    masterId: string,
    instanceDate: string,
    editedInstance: OFCEvent
  ): Promise<void> {
    const { RecurringScopeModal } = await import('../modals/RecurringScopeModal');
    new RecurringScopeModal(
      this.ctx.app,
      scope => {
        void PluginState.getCache().applyScopedRecurringEdit(
          masterId,
          instanceDate,
          editedInstance,
          scope
        );
      },
      instanceDate,
      'move'
    ).open();
  }

  public async handleToggleTask(eventApi: EventApi, isDone: boolean): Promise<boolean> {
    const eventId = eventApi.id;
    const eventDetails = PluginState.getCache().store.getEventDetails(eventId);
    if (!eventDetails) return false;

    const { event, calendarId } = eventDetails;
    const provider = PluginState.getProviderRegistry().getInstance(calendarId);

    const isRecurringSystem =
      event.type === 'recurring' || event.type === 'rrule' || event.recurringEventId;

    if (provider && isRecurringSystem && eventApi.start) {
      const instanceDate = DateTime.fromJSDate(eventApi.start).toISODate();
      if (instanceDate) {
        if (
          'getRecurringInstanceState' in provider &&
          typeof provider.getRecurringInstanceState === 'function' &&
          'setRecurringInstanceState' in provider &&
          typeof provider.setRecurringInstanceState === 'function'
        ) {
          const recurringProvider = provider as unknown as RecurringInstanceStateProvider;
          const currentState = (await recurringProvider.getRecurringInstanceState(
            event,
            instanceDate
          )) ?? {
            completed: false,
            skipped: false
          };

          return await recurringProvider.setRecurringInstanceState(event, instanceDate, {
            ...currentState,
            completed: isDone
          });
        }
      }
    }

    if (provider && provider.toggleComplete) {
      return await provider.toggleComplete(eventId, isDone);
    }

    if (!isRecurringSystem) {
      const { toggleTask } = await import('../../types/tasks');
      await PluginState.getCache().updateEventWithId(eventId, toggleTask(event, isDone));
      return true;
    }

    if (!eventApi.start) return false;

    const instanceDate = DateTime.fromJSDate(eventApi.start).toISODate();
    if (!instanceDate) return false;

    try {
      await PluginState.getCache().toggleRecurringInstance(eventId, instanceDate, isDone);
      return true;
    } catch (e) {
      if (e instanceof Error) {
        showNotice(e.message);
      }
      return false;
    }
  }

  public async handleDrop(taskId: string, date: Date, allDay: boolean): Promise<void> {
    try {
      if (!PluginState.getCache()) {
        throw new Error('Event cache not available');
      }

      const validation = await PluginState.getCache().validateTaskSchedule(taskId, date);
      if (!validation.isValid) {
        showNotice(validation.reason || 'This task cannot be scheduled on this date.');
        return;
      }

      await PluginState.getCache().scheduleTask(taskId, date, allDay);
      showNotice(t('ui.view.success.taskScheduled'));

      PluginState.getProviderRegistry().refreshBacklogViews();
    } catch (error) {
      console.error('Failed to schedule task:', error);
      const message = error instanceof Error ? error.message : 'Unknown error occurred';
      showNotice(t('ui.view.errors.taskScheduleFailed', { message }));
    }
  }

  public async handleEventDragStop(eventApi: EventApi, mouseEvent: MouseEvent): Promise<void> {
    const target = mouseEvent.view?.document.elementFromPoint(
      mouseEvent.clientX,
      mouseEvent.clientY
    );
    if (!target?.instanceOf(Element) || !target.closest('.tasks-backlog-view')) {
      return;
    }

    try {
      if (!PluginState.getCache()) {
        throw new Error('Event cache not available');
      }

      await PluginState.getCache().unscheduleTaskEvent(eventApi.id);
      showNotice('Task returned to backlog');
    } catch (error) {
      console.error('Failed to return task to backlog:', error);
      const message = error instanceof Error ? error.message : 'Unknown error occurred';
      showNotice(`Failed to return task to backlog: ${message}`);
    }
  }
}
