import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { PromptPage } from '../api.types';
import { ApiService } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { AGENT_LABELS, TEAM_DELETE_NOTE, TEAM_SHARED_NOTE } from '../core/format';
import { DeleteAllDialog } from '../shared/delete-all-dialog';
import { PromptCard } from '../shared/prompt-card';
import { promptDeleter } from '../shared/prompt-deleter';
import { CodeText, ViewState } from '../shared/view-state';

export const PAGE_SIZE = 20;

export const SINCE_OPTIONS = [
  { value: '', label: 'All time' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
];

@Component({
  selector: 'app-history',
  imports: [ViewState, CodeText, PromptCard, DeleteAllDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <h1>History</h1>
      @if (!team()) {
        <app-delete-all-dialog [busy]="deleter.busyId() !== null" (confirmed)="deleter.deleteAll()" />
      }
    </div>
    @if (team()) {
      <div class="notice team-note">
        <p>{{ sharedNote }}</p>
        <p><app-code-text [text]="deleteNote" /></p>
      </div>
    }

    <form class="filters" aria-label="Filter prompts" (submit)="$event.preventDefault()">
      <label>
        Agent
        <select [value]="agent()" (change)="agent.set($any($event.target).value)">
          <option value="">All agents</option>
          @for (a of agents; track a.value) {
            <option [value]="a.value">{{ a.label }}</option>
          }
        </select>
      </label>
      <label>
        Since
        <select [value]="since()" (change)="since.set($any($event.target).value)">
          @for (s of sinceOptions; track s.value) {
            <option [value]="s.value">{{ s.label }}</option>
          }
        </select>
      </label>
      <fieldset class="segmented">
        <legend>Show</legend>
        <button type="button" [attr.aria-pressed]="!improve()" (click)="improve.set(false)">All prompts</button>
        <button type="button" [attr.aria-pressed]="improve()" (click)="improve.set(true)">To improve</button>
      </fieldset>
      <fieldset class="segmented">
        <legend>Sort by</legend>
        <button type="button" [attr.aria-pressed]="sort() === 'recent'" (click)="sort.set('recent')">Most recent</button>
        <button type="button" [attr.aria-pressed]="sort() === 'score'" (click)="sort.set('score')">Highest score</button>
      </fieldset>
    </form>

    @if (deleter.error(); as e) {
      <p class="notice notice-error" role="alert"><app-code-text [text]="e" /></p>
    }
    @if (deleter.message(); as m) {
      <p class="notice" role="status">{{ m }}</p>
    }

    <app-view-state
      [loading]="prompts.isLoading() && !prompts.hasValue()"
      [error]="prompts.error()"
      [empty]="!items().length"
      [emptyText]="team() ? teamEmpty : localEmpty"
    >
      <p class="muted" aria-live="polite">Showing {{ rangeText() }} of {{ total() }}</p>
      <ul class="prompt-list">
        @for (p of items(); track p.id) {
          <li><app-prompt-card [prompt]="p" [busy]="deleter.busyId() === p.id" [deletable]="!team()" (delete)="deleter.deleteOne($event)" /></li>
        }
      </ul>
      <nav class="pager" aria-label="Pages">
        <button type="button" class="btn" [disabled]="offset() === 0" (click)="offset.set(offset() - pageSize)">Previous</button>
        <span>Page {{ page() }} of {{ pages() }}</span>
        <button type="button" class="btn" [disabled]="offset() + pageSize >= total()" (click)="offset.set(offset() + pageSize)">Next</button>
      </nav>
    </app-view-state>
  `,
})
export class HistoryView {
  private readonly api = inject(ApiService);
  /** Team mode: shared prompts only, no deletes. */
  protected readonly team = inject(ConfigService).isTeam;
  protected readonly sharedNote = TEAM_SHARED_NOTE;
  protected readonly deleteNote = TEAM_DELETE_NOTE;
  protected readonly localEmpty = 'No prompts match these filters. Prompts appear here once the askright plugin captures them.';
  protected readonly teamEmpty = 'No shared prompts match these filters.';

  protected readonly agents = Object.entries(AGENT_LABELS).map(([value, label]) => ({ value, label }));
  protected readonly sinceOptions = SINCE_OPTIONS;
  protected readonly pageSize = PAGE_SIZE;

  /** `/history?improve=1&sort=score` (the Overview "To improve" card) opens with those filters set. */
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;

  readonly agent = signal('');
  readonly since = signal('');
  /** Only prompts with a score above 0: the ones Overview counts as "To improve". */
  readonly improve = signal(this.query.get('improve') === '1');
  readonly sort = signal<'recent' | 'score'>(this.query.get('sort') === 'score' ? 'score' : 'recent');
  /** Back to the first page whenever a filter changes. */
  readonly offset = linkedSignal(() => {
    this.agent();
    this.since();
    this.improve();
    this.sort();
    return 0;
  });

  protected readonly prompts = httpResource<PromptPage>(() =>
    this.api.request('prompts', {
      agent: this.agent(),
      since: this.since(),
      improve: this.improve() ? 1 : undefined,
      sort: this.sort(),
      limit: PAGE_SIZE,
      offset: this.offset(),
    }),
  );

  protected readonly items = computed(() => (this.prompts.hasValue() ? this.prompts.value().items : []));
  protected readonly total = computed(() => (this.prompts.hasValue() ? this.prompts.value().total : 0));
  protected readonly page = computed(() => Math.floor(this.offset() / PAGE_SIZE) + 1);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / PAGE_SIZE)));
  protected readonly rangeText = computed(() => `${this.offset() + 1}–${this.offset() + this.items().length}`);

  constructor() {
    // A later page can come back empty when prompts were deleted elsewhere (another tab, `askright delete`).
    // Move to the last page that still has prompts instead of showing an empty list with no pager.
    effect(() => {
      if (!this.prompts.hasValue() || this.prompts.isLoading()) return;
      const { items, total } = this.prompts.value();
      if (items.length === 0 && this.offset() > 0) this.offset.set(Math.max(0, Math.ceil(total / PAGE_SIZE) - 1) * PAGE_SIZE);
    });
  }

  protected readonly deleter = promptDeleter((all) => {
    // After "delete all", or when a delete empties a later page, go back a page (or to the start);
    // the offset change refetches. Otherwise reload in place.
    if (this.offset() > 0 && (all || this.items().length <= 1)) this.offset.set(all ? 0 : this.offset() - PAGE_SIZE);
    else this.prompts.reload();
  });
}
