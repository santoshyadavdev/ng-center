import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ApiSuggestion, DecideResult, Suggestions } from '../api.types';
import { ApiService } from '../core/api.service';
import { describeError, formatDate } from '../core/format';
import { CodeText, ViewState } from '../shared/view-state';

export const SUGGESTIONS_EMPTY =
  'No suggestions yet. Run `/ngcoach:review` in Claude Code, or keep using ngcoach: rules that keep firing become suggestions.';

export const APPROVED_MESSAGE = 'Added to `AGENTS.md`. Review the change and commit `AGENTS.md`.';
export const ALREADY_MESSAGE = 'That line is already in `AGENTS.md`, so nothing was added. Marked as approved.';

@Component({
  selector: 'app-suggestions',
  imports: [ViewState, CodeText],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Suggestions</h1>
    <p class="muted">Lines ngcoach suggests adding to this repo's <code>AGENTS.md</code>. Nothing is written until you approve.</p>

    @if (error(); as e) {
      <p class="notice notice-error" role="alert"><app-code-text [text]="e" /></p>
    }
    @if (message(); as m) {
      <p class="notice" role="status"><app-code-text [text]="m" /></p>
    }

    <app-view-state
      [loading]="list.isLoading() && !list.hasValue()"
      [error]="list.error()"
      [empty]="!pending().length && !decided().length"
      [emptyText]="emptyText"
    >
      <section aria-labelledby="pending-h">
        <h2 id="pending-h">Pending ({{ pending().length }})</h2>
        @if (pending().length) {
          <ul class="prompt-list">
            @for (s of pending(); track s.id) {
              <li class="card suggestion">
                <pre class="suggestion-line"><code>{{ s.line }}</code></pre>
                <p>{{ s.reason }}</p>
                <p class="muted small">
                  From {{ sourceText(s) }} · {{ fmtDate(s.createdAt) }}
                </p>
                <div class="prompt-actions">
                  <span class="muted small" [id]="'note-' + s.id">Approving writes this line to <code>AGENTS.md</code>.</span>
                  <button type="button" class="btn" [disabled]="busyId() !== null" (click)="decide(s, 'reject')">
                    Reject
                  </button>
                  <button
                    type="button"
                    class="btn btn-primary"
                    [disabled]="busyId() !== null"
                    [attr.aria-describedby]="'note-' + s.id"
                    (click)="decide(s, 'approve')"
                  >
                    Approve
                  </button>
                </div>
              </li>
            }
          </ul>
        } @else {
          <p class="notice notice-empty">Nothing waiting for a decision.</p>
        }
      </section>

      @if (decided().length) {
        <details class="card">
          <summary>Decided ({{ decided().length }})</summary>
          <ul class="plain-list decided">
            @for (s of decided(); track s.id) {
              <li>
                <span class="tag" [class.tag-accent]="s.status === 'approved'">{{ s.status }}</span>
                <code>{{ s.line }}</code>
                <span class="muted small">({{ sourceText(s) }}@if (s.decidedAt) {, {{ fmtDate(s.decidedAt) }}})</span>
              </li>
            }
          </ul>
        </details>
      }
    </app-view-state>
  `,
})
export class SuggestionsView {
  private readonly api = inject(ApiService);

  protected readonly list = httpResource<Suggestions>(() => this.api.request('suggestions'));
  private readonly items = computed(() => (this.list.hasValue() ? this.list.value().items : []));
  protected readonly pending = computed(() => this.items().filter((s) => s.status === 'pending'));
  protected readonly decided = computed(() => this.items().filter((s) => s.status !== 'pending'));

  protected readonly busyId = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  protected readonly emptyText = SUGGESTIONS_EMPTY;
  protected readonly fmtDate = formatDate;

  protected sourceText(s: ApiSuggestion): string {
    return s.source === 'rule' ? `rule ${s.ruleId ?? ''}`.trim() : '/ngcoach:review';
  }

  decide(s: ApiSuggestion, decision: 'approve' | 'reject'): void {
    this.busyId.set(s.id);
    this.error.set(null);
    this.message.set(null);
    this.api.decideSuggestion(s.id, decision).subscribe({
      next: (res: DecideResult) => {
        this.busyId.set(null);
        this.message.set(
          res.status === 'approved' ? APPROVED_MESSAGE : res.status === 'already-in-file' ? ALREADY_MESSAGE : 'Suggestion rejected.',
        );
        this.list.reload();
      },
      error: (err: unknown) => {
        this.busyId.set(null);
        if (err instanceof HttpErrorResponse && err.status === 409) {
          // Decided elsewhere (another tab, the CLI): show the current state.
          this.message.set(`${describeError(err)} The list has been refreshed.`);
          this.list.reload();
        } else {
          this.error.set(describeError(err));
        }
      },
    });
  }
}
