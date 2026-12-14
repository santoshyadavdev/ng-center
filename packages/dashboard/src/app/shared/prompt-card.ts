import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { ApiPrompt } from '../api.types';
import { agentLabel, formatDate, formatScore, formatTokens, formatUsd, tokensOf } from '../core/format';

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

      @let u = use();
      @if (prompt().rewrite; as rewrite) {
        @if (u) {
          <section class="before-after" [attr.aria-labelledby]="'ba-' + prompt().id">
            <h4 class="visually-hidden" [id]="'ba-' + prompt().id">Before and after</h4>
            <div class="ba-before">
              <h5 class="ba-label">As you asked it</h5>
              @if (prompt().followUps.length) {
                <p class="ba-sub">Follow-ups it needed</p>
                <ol class="ba-follow-ups">
                  @for (f of prompt().followUps; track $index) {
                    <li>{{ f }}</li>
                  }
                </ol>
              } @else {
                <p class="ba-sub">No follow-ups needed.</p>
              }
              <div class="ba-foot">
                <p class="ba-sub">Actually used</p>
                <p class="ba-figure">{{ u.tokens }} tokens</p>
                @if (u.cost) {
                  <p class="ba-cost">{{ u.cost }} at API prices</p>
                }
              </div>
            </div>
            <div class="ba-after">
              <h5 class="ba-label">Try instead</h5>
              <p class="rewrite-text">{{ rewrite }}</p>
              <div class="ba-foot">
                <p class="ba-sub">Likely needed</p>
                <p class="ba-figure">~{{ u.firstTokens }} tokens</p>
                @if (u.firstCost) {
                  <p class="ba-cost">{{ u.firstCost }} at API prices</p>
                }
                @if (u.hasCorrections) {
                  <p class="ba-save">
                    Could save ~{{ u.corrTokens }} tokens ({{ u.savePct }}%)@if (u.corrCost) {, {{ u.corrCost }}}: what the corrections used
                  </p>
                } @else {
                  <p class="ba-sub">This prompt needed no corrections, so there's no measured saving.</p>
                }
              </div>
            </div>
            <p class="ba-note">"Likely needed" is an estimate: what the first answer used, since the rewrite was never run.</p>
          </section>
        } @else {
          <section class="rewrite" [attr.aria-labelledby]="'rw-' + prompt().id">
            <h4 class="rewrite-label" [id]="'rw-' + prompt().id">Try instead</h4>
            <p class="rewrite-text">{{ rewrite }}</p>
          </section>
        }
      } @else if (u) {
        <section class="usage" [attr.aria-labelledby]="'u-' + prompt().id">
          <h4 class="visually-hidden" [id]="'u-' + prompt().id">Tokens used</h4>
          <p class="usage-line">
            <span [title]="u.breakdown">{{ u.tokens }} tokens</span>
            @if (u.cost) {
              &ngsp;<span class="muted">· {{ u.cost }} at API prices</span>
            }
            @if (u.hasCorrections) {
              &ngsp;<span class="usage-corr">{{ u.corrTokens }} on corrections</span>
            }
          </p>
          @if (u.hasCorrections) {
            <div class="usage-bar" aria-hidden="true">
              <span class="u-first" [style.flex-grow]="u.firstRaw"></span>
              <span class="u-corr" [style.flex-grow]="u.corrRaw"></span>
            </div>
            <p class="usage-legend">
              <span><span class="swatch u-first" aria-hidden="true"></span> First answer {{ u.firstTokens }}</span>
              &ngsp;<span><span class="swatch u-corr" aria-hidden="true"></span> Corrections {{ u.corrTokens }}</span>
            </p>
          }
        </section>
      }

      @if (prompt().followUps.length && !(prompt().rewrite && u)) {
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
  /** Usage, ready to show. `cost` fields are '' when the model has no known price. */
  protected readonly use = computed(() => {
    const u = this.prompt().usage;
    if (!u) return null;
    const firstRaw = tokensOf(u.first);
    const corrRaw = tokensOf(u.corrections);
    const total = firstRaw + corrRaw;
    const priced = u.first.costUsd !== null && u.corrections.costUsd !== null;
    const usd = (n: number | null) => (priced && n !== null ? formatUsd(n) : '');
    const sum = (k: 'input' | 'output' | 'cacheWrite' | 'cacheRead') => u.first[k] + u.corrections[k];
    return {
      tokens: formatTokens(total),
      cost: usd(priced ? u.first.costUsd! + u.corrections.costUsd! : null),
      firstRaw,
      corrRaw,
      firstTokens: formatTokens(firstRaw),
      firstCost: usd(u.first.costUsd),
      corrTokens: formatTokens(corrRaw),
      corrCost: usd(u.corrections.costUsd),
      hasCorrections: corrRaw > 0,
      savePct: total ? Math.round((corrRaw / total) * 100) : 0,
      breakdown: `Input ${formatTokens(sum('input'))} · output ${formatTokens(sum('output'))} · cache writes ${formatTokens(sum('cacheWrite'))} · cache reads ${formatTokens(sum('cacheRead'))}`,
    };
  });

  protected confirm(): void {
    this.confirming.set(false);
    this.delete.emit(this.prompt().id);
  }
}
