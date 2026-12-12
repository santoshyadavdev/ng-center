import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { ApiPrompt } from '../api.types';
import { agentLabel, formatDate, formatScore } from '../core/format';

/**
 * One prompt with its findings. Delete needs a second click to confirm, then emits the prompt id.
 * Team mode sets `deletable` to false: developers delete locally. The card never shows who wrote a prompt.
 */
@Component({
  selector: 'app-prompt-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="card prompt-card" [attr.aria-labelledby]="'p-' + prompt().id">
      <header class="prompt-meta">
        <h3 class="prompt-id" [id]="'p-' + prompt().id"><code>{{ prompt().shortId }}</code></h3>
        <span class="tag">{{ agent() }}</span>
        <time [attr.datetime]="prompt().timestamp">{{ date() }}</time>
        <span class="tag outcome-{{ prompt().outcome }}">{{ prompt().outcome }}</span>
        @if (prompt().interruptions; as n) {
          <span class="tag" title="Times you stopped the agent or rejected one of its actions">
            stopped {{ n }}×
          </span>
        }
        <span class="score" [class.score-zero]="prompt().score === 0" [class.score-bad]="prompt().score >= 4">
          Score <strong>{{ score() }}</strong>
        </span>
      </header>

      <p class="prompt-text">{{ prompt().text }}</p>

      @if (prompt().findings.length) {
        <ul class="findings" aria-label="Findings">
          @for (f of prompt().findings; track $index) {
            <li class="finding severity-{{ f.severity }}">
              <p>
                <span class="tag">{{ f.severity }}</span> <code>{{ f.ruleId }}</code> {{ f.message }}
                @if (f.evidence) {
                  <q class="evidence">{{ f.evidence }}</q>
                }
              </p>
              @if (f.guidance) {
                <p class="guidance">{{ f.guidance }}</p>
              }
            </li>
          }
        </ul>
      } @else {
        <p class="muted">No findings. Nothing to improve here.</p>
      }

      @if (prompt().rewrite; as rewrite) {
        <section class="rewrite" [attr.aria-labelledby]="'rw-' + prompt().id">
          <h4 class="rewrite-label" [id]="'rw-' + prompt().id">Try instead</h4>
          <p class="rewrite-text">{{ rewrite }}</p>
        </section>
      }

      @if (prompt().followUps.length) {
        <details class="follow-ups">
          <summary>{{ prompt().followUps.length }} follow-up{{ prompt().followUps.length === 1 ? '' : 's' }}</summary>
          <ol>
            @for (f of prompt().followUps; track $index) {
              <li>{{ f }}</li>
            }
          </ol>
        </details>
      }

      @if (deletable()) {
        <footer class="prompt-actions">
          @if (confirming()) {
            <span role="status">Delete this prompt for good?</span>
            <button type="button" class="btn btn-danger" (click)="confirm()" [disabled]="busy()">Yes, delete</button>
            <button type="button" class="btn" (click)="confirming.set(false)">Cancel</button>
          } @else {
            <button type="button" class="btn btn-quiet" (click)="confirming.set(true)" [disabled]="busy()">
              Delete<span class="visually-hidden"> prompt {{ prompt().shortId }}</span>
            </button>
          }
        </footer>
      }
    </article>
  `,
})
export class PromptCard {
  readonly prompt = input.required<ApiPrompt>();
  /** Set by the parent while the delete request is in flight. */
  readonly busy = input(false);
  readonly deletable = input(true);
  readonly delete = output<string>();

  protected readonly confirming = signal(false);
  protected readonly agent = computed(() => agentLabel(this.prompt().agent));
  protected readonly date = computed(() => formatDate(this.prompt().timestamp));
  protected readonly score = computed(() => formatScore(this.prompt().score));

  protected confirm(): void {
    this.confirming.set(false);
    this.delete.emit(this.prompt().id);
  }
}
