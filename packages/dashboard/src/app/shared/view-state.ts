import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ConfigService } from '../core/config.service';
import { codeParts, describeError } from '../core/format';

/** Renders text, turning `backtick` spans into <code>. */
@Component({
  selector: 'app-code-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (part of parts(); track $index) {@if (part.code) {<code>{{ part.text }}</code>} @else {{{ part.text }}}}`,
})
export class CodeText {
  readonly text = input.required<string>();
  protected readonly parts = computed(() => codeParts(this.text()));
}

/**
 * Loading / error / empty wrapper used by every view. Projected content is shown only when there
 * is data. `error` takes anything a resource or HttpClient call can throw.
 */
@Component({
  selector: 'app-view-state',
  imports: [CodeText],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error()) {
      <div class="notice notice-error" role="alert">
        <app-code-text [text]="message()" />
      </div>
    } @else if (loading()) {
      <p class="notice notice-loading" role="status" aria-live="polite">{{ loadingText() }}</p>
    } @else if (empty()) {
      <div class="notice notice-empty">
        <app-code-text [text]="emptyText()" />
        <ng-content select="[empty]" />
      </div>
    } @else {
      <ng-content />
    }
  `,
})
export class ViewState {
  readonly loading = input(false);
  readonly error = input<unknown>(undefined);
  readonly empty = input(false);
  readonly emptyText = input('Nothing here yet.');
  readonly loadingText = input('Loading…');
  private readonly config = inject(ConfigService);
  protected readonly message = computed(() => describeError(this.error(), this.config.isTeam() ? 'team' : 'local'));
}
