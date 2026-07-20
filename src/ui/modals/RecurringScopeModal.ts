import { App, ButtonComponent, Modal, Setting } from 'obsidian';
import { t } from '../../features/i18n/i18n';
import { RecurringEditScope } from '../../features/recur_events/recurringEdit';

/**
 * A Google-Calendar-style scope picker for recurring events. Offers three choices —
 * "This event", "This and following events", and "All events" — and reports the chosen scope
 * through a single callback. Shared by the click-to-edit dialog (`mode: 'edit'`) and the
 * drag/resize handler (`mode: 'move'`); the mode only affects the labels.
 */
export class RecurringScopeModal extends Modal {
  constructor(
    app: App,
    private onSelect: (scope: RecurringEditScope) => void,
    private instanceDate?: string,
    private mode: 'edit' | 'move' = 'edit'
  ) {
    super(app);
  }

  private addChoice(
    contentEl: HTMLElement,
    name: string,
    desc: string,
    button: string,
    scope: RecurringEditScope
  ) {
    new Setting(contentEl)
      .setName(name)
      .setDesc(desc)
      .addButton((btn: ButtonComponent) =>
        btn
          .setButtonText(button)
          .setCta()
          .onClick(() => {
            this.close();
            this.onSelect(scope);
          })
      );
  }

  onOpen() {
    this.modalEl.addClass('full-calendar-confirm-modal');
    const { contentEl } = this;
    const hasDate = !!this.instanceDate;

    const title =
      this.mode === 'move'
        ? t('modals.recurringScope.move.title')
        : t('modals.recurringScope.edit.title');
    const description =
      this.mode === 'move'
        ? t('modals.recurringScope.move.description')
        : t('modals.recurringScope.edit.description');

    contentEl.createEl('h2', { text: title });
    contentEl.createEl('p', { text: description });

    this.addChoice(
      contentEl,
      t('modals.recurringScope.thisEvent.name'),
      hasDate && this.instanceDate
        ? t('modals.recurringScope.thisEvent.description', { date: this.instanceDate })
        : t('modals.recurringScope.thisEvent.descriptionNoDate'),
      t('modals.recurringScope.thisEvent.button'),
      'this'
    );

    this.addChoice(
      contentEl,
      t('modals.recurringScope.thisAndFollowing.name'),
      hasDate && this.instanceDate
        ? t('modals.recurringScope.thisAndFollowing.description', { date: this.instanceDate })
        : t('modals.recurringScope.thisAndFollowing.descriptionNoDate'),
      t('modals.recurringScope.thisAndFollowing.button'),
      'thisAndFollowing'
    );

    this.addChoice(
      contentEl,
      t('modals.recurringScope.allEvents.name'),
      t('modals.recurringScope.allEvents.description'),
      t('modals.recurringScope.allEvents.button'),
      'all'
    );

    new Setting(contentEl).addButton((btn: ButtonComponent) =>
      btn.setButtonText(t('modals.recurringScope.cancel')).onClick(() => this.close())
    );
  }

  onClose() {
    this.contentEl.empty();
  }
}
