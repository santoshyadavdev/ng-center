import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ApiSuggestion, DecideResult, Suggestions, TeamDecideResult } from '../api.types';
import { ApiService } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { TeamService } from '../core/team.service';
import { describeError, formatDate } from '../core/format';
import { CodeText, ViewState } from '../shared/view-state';

export const SUGGESTIONS_EMPTY =
  'No suggestions yet. Run `/askright:review` in Claude Code, or keep using askright: rules that keep firing become suggestions.';

export const APPROVED_MESSAGE = 'Added to `AGENTS.md`. Review the change and commit `AGENTS.md`.';
export const ALREADY_MESSAGE = 'That line is already in `AGENTS.md`, so nothing was added. Marked as approved.';

export const TEAM_SUGGESTIONS_EMPTY =
  'No team suggestions yet. A line becomes a team suggestion when two or more developers of this repo have it in their local suggestions.';
export const PR_OPENED_MESSAGE = 'Pull request opened.';
export const TEAM_ALREADY_MESSAGE = 'That line is already in `AGENTS.md`, so no pull request was opened.';
export const TEAM_APPROVE_NOTE =
  'Approving opens a pull request under your GitHub account that adds this line, instead of writing `AGENTS.md` directly.';

@Component({
  selector: 'app-suggestions',
  imports: [ViewState, CodeText],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Suggestions</h1>
    @if (team()) {
      <p class="muted">
        Lines that several developers of this repo have in their suggestions. Approving opens a pull request under your
        GitHub account; nothing changes until it is merged.
      </p>
    } @else {
      <p class="muted">Lines askright suggests adding to this repo's <code>AGENTS.md</code>. Nothing is written until you approve.</p>
    }

    @if (error(); as e) {
      <p class="notice notice-error" role="alert"><app-code-text [text]="e" /></p>
    }
    @if (message(); as m) {
      <p class="notice" role="status">
        <app-code-text [text]="m" />
        @if (prUrl(); as url) {
          <a [href]="url" target="_blank" rel="noopener noreferrer">View the pull request<span class="visually-hidden"> (opens in a new tab)</span></a>
        }
      </p>
    }

    <app-view-state
      [loading]="list.isLoading() && !list.hasValue()"
      [error]="list.error()"
      [empty]="!pending().length && !decided().length"
      [emptyText]="team() ? teamEmptyText : emptyText"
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
                  <span class="muted small" [id]="'note-' + s.id">
                    @if (team()) {
                      <app-code-text [text]="teamApproveNote" />
                    } @else {
                      Approving writes this line to <code>AGENTS.md</code>.
                    }
                  </span>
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
  private readonly teamService = inject(TeamService);
  /** Team mode: approve opens a pull request instead of writing AGENTS.md. */
  protected readonly team = inject(ConfigService).isTeam;

  protected readonly list = httpResource<Suggestions>(() => this.api.request('suggestions'));
  private readonly items = computed(() => (this.list.hasValue() ? this.list.value().items : []));
  protected readonly pending = computed(() => this.items().filter((s) => s.status === 'pending'));
  protected readonly decided = computed(() => this.items().filter((s) => s.status !== 'pending'));

  protected readonly busyId = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  /** Team mode: the pull request an approve opened. */
  protected readonly prUrl = signal<string | null>(null);
  protected readonly emptyText = SUGGESTIONS_EMPTY;
  protected readonly teamEmptyText = TEAM_SUGGESTIONS_EMPTY;
  protected readonly teamApproveNote = TEAM_APPROVE_NOTE;
  protected readonly fmtDate = formatDate;

  protected sourceText(s: ApiSuggestion): string {
    return s.source === 'rule' ? `rule ${s.ruleId ?? ''}`.trim() : '/askright:review';
  }

  decide(s: ApiSuggestion, decision: 'approve' | 'reject'): void {
    this.busyId.set(s.id);
    this.error.set(null);
    this.message.set(null);
    this.prUrl.set(null);
    const mode = this.team() ? 'team' : 'local';
    // Team mode: the answer belongs to the repo picked when the request started.
    const repo = this.teamService.repo();
    const stale = () => this.team() && this.teamService.repo() !== repo;
    this.api.decideSuggestion(s.id, decision).subscribe({
      next: (res: DecideResult | TeamDecideResult) => {
        this.busyId.set(null);
        if (stale()) return;
        this.message.set(decideMessage(res, this.team()));
        if (res.status === 'pr-opened' && 'url' in res && isHttpUrl(res.url)) this.prUrl.set(res.url);
        this.list.reload();
      },
      error: (err: unknown) => {
        this.busyId.set(null);
        if (stale()) return;
        if (err instanceof HttpErrorResponse && err.status === 409) {
          // Decided elsewhere (another tab, the CLI): show the current state.
          this.message.set(`${describeError(err, mode)} The list has been refreshed.`);
          this.list.reload();
        } else {
          this.error.set(describeError(err, mode));
        }
      },
    });
  }
}

function decideMessage(res: DecideResult | TeamDecideResult, team: boolean): string {
  switch (res.status) {
    case 'approved':
      return APPROVED_MESSAGE;
    case 'pr-opened':
      return PR_OPENED_MESSAGE;
    case 'already-in-file':
      return team ? TEAM_ALREADY_MESSAGE : ALREADY_MESSAGE;
    default:
      return 'Suggestion rejected.';
  }
}

/** Only link to http(s) URLs from the server. */
function isHttpUrl(url: string | undefined): url is string {
  return !!url && /^https?:\/\//i.test(url);
}
