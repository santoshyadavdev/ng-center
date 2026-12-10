import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { debounceTime, distinctUntilChanged, map } from 'rxjs';
import { PromptPage } from '../api.types';
import { ApiService } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { TEAM_DELETE_NOTE, TEAM_SHARED_NOTE } from '../core/format';
import { PromptCard } from '../shared/prompt-card';
import { promptDeleter } from '../shared/prompt-deleter';
import { CodeText, ViewState } from '../shared/view-state';

export const SEARCH_DEBOUNCE_MS = 300;

@Component({
  selector: 'app-search',
  imports: [ViewState, CodeText, PromptCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Search</h1>
    @if (team()) {
      <div class="notice team-note">
        <p>{{ sharedNote }}</p>
        <p><app-code-text [text]="deleteNote" /></p>
      </div>
    }
    <form role="search" class="search" (submit)="$event.preventDefault()">
      <label for="search-input">{{ team() ? 'Search shared prompts and follow-ups' : 'Search your prompts and follow-ups' }}</label>
      <input
        id="search-input"
        type="search"
        autocomplete="off"
        placeholder="e.g. migrate signals"
        [value]="query()"
        (input)="query.set($any($event.target).value)"
      />
    </form>

    @if (deleter.error(); as e) {
      <p class="notice notice-error" role="alert"><app-code-text [text]="e" /></p>
    }

    @if (!term()) {
      <p class="notice notice-empty">Type to search. The last word matches as a prefix.</p>
    } @else {
      <app-view-state
        [loading]="results.isLoading() && !results.hasValue()"
        [error]="results.error()"
        [empty]="!items().length"
        emptyText="No prompts match that search."
      >
        <p class="muted" aria-live="polite">{{ total() }} match{{ total() === 1 ? '' : 'es' }}@if (total() > items().length) {, showing the first {{ items().length }}}</p>
        <ul class="prompt-list">
          @for (p of items(); track p.id) {
            <li><app-prompt-card [prompt]="p" [busy]="deleter.busyId() === p.id" [deletable]="!team()" (delete)="deleter.deleteOne($event)" /></li>
          }
        </ul>
      </app-view-state>
    }
  `,
})
export class SearchView {
  private readonly api = inject(ApiService);
  /** Team mode: shared prompts only, no deletes. */
  protected readonly team = inject(ConfigService).isTeam;
  protected readonly sharedNote = TEAM_SHARED_NOTE;
  protected readonly deleteNote = TEAM_DELETE_NOTE;

  readonly query = signal('');
  /** The query after the user stops typing for a moment. */
  protected readonly term = toSignal(
    toObservable(this.query).pipe(
      debounceTime(SEARCH_DEBOUNCE_MS),
      map((q) => q.trim()),
      distinctUntilChanged(),
    ),
    { initialValue: '' },
  );

  protected readonly results = httpResource<PromptPage>(() => {
    const q = this.term();
    return q ? this.api.request('prompts', { q, limit: 50 }) : undefined;
  });
  protected readonly items = computed(() => (this.results.hasValue() ? this.results.value().items : []));
  protected readonly total = computed(() => (this.results.hasValue() ? this.results.value().total : 0));

  protected readonly deleter = promptDeleter(() => this.results.reload());
}
