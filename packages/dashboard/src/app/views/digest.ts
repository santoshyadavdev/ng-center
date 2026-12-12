import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Digest } from '../api.types';
import { ApiService } from '../core/api.service';
import { TREND_TEXT, formatDate, formatScore } from '../core/format';
import { ViewState } from '../shared/view-state';

export const DIGEST_WINDOWS = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
] as const;

@Component({
  selector: 'app-digest',
  imports: [ViewState, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Digest</h1>

    <div class="filters">
      <fieldset class="segmented">
        <legend>Window</legend>
        @for (w of windows; track w.value) {
          <button type="button" [attr.aria-pressed]="since() === w.value" (click)="since.set(w.value)">{{ w.label }}</button>
        }
      </fieldset>
    </div>

    <app-view-state [loading]="digest.isLoading() && !digest.hasValue()" [error]="digest.error()">
      @if (digest.hasValue()) {
        @let d = digest.value();
        <section class="card" aria-labelledby="trend-h">
          <h2 id="trend-h">Trend</h2>
          <p class="muted small">{{ fmtDate(d.from) }} to {{ fmtDate(d.to) }}</p>
          <p class="trend trend-{{ d.trend }}"><strong>{{ trendText[d.trend] }}</strong></p>
          <dl class="stats">
            <div class="stat"><dt>Prompts</dt><dd>{{ d.prompts }}</dd></div>
            <div class="stat"><dt>Average score <small>(lower is better)</small></dt><dd>{{ fmt(d.averageScore) }}</dd></div>
            <div class="stat"><dt>Previous period</dt><dd>{{ d.previous.prompts }} <small>prompts, avg {{ fmt(d.previous.averageScore) }}</small></dd></div>
          </dl>
        </section>

        <section class="card" aria-labelledby="dm-h">
          <h2 id="dm-h">Top mistakes</h2>
          @if (d.topMistakes.length) {
            <ol class="plain-list">
              @for (m of d.topMistakes; track m.ruleId) {
                <li>
                  <code>{{ m.ruleId }}</code> <span class="muted">× {{ m.count }}</span>
                  @if (m.guidance) {
                    <p class="guidance">{{ m.guidance }}</p>
                  }
                </li>
              }
            </ol>
          } @else {
            <p class="notice notice-empty">No mistakes in this window.</p>
          }
        </section>

        <section class="card" aria-labelledby="hints-h">
          <h2 id="hints-h">Hints</h2>
          @if (d.hints.length) {
            <ul class="plain-list">
              @for (h of d.hints; track $index) {
                <li>{{ h.text }} <span class="muted small">({{ fmtDate(h.createdAt) }})</span></li>
              }
            </ul>
          } @else {
            <p class="notice notice-empty">
              No hints yet. Run <code>/askright:review</code> in Claude Code to get personal hints from your recent prompts.
            </p>
          }
        </section>

        <section class="card" aria-labelledby="sugg-h">
          <h2 id="sugg-h">Pending suggestions</h2>
          @if (d.pendingSuggestions > 0) {
            <p>
              <a routerLink="/suggestions">{{ d.pendingSuggestions }} suggested <code>AGENTS.md</code> line{{ d.pendingSuggestions === 1 ? '' : 's' }}</a>
              {{ d.pendingSuggestions === 1 ? 'is' : 'are' }} waiting for your approval.
            </p>
          } @else {
            <p class="notice notice-empty">
              No suggestions waiting. <code>/askright:review</code> proposes <code>AGENTS.md</code> lines when it spots a pattern.
              <a routerLink="/suggestions">See all suggestions</a>.
            </p>
          }
        </section>
      }
    </app-view-state>
  `,
})
export class DigestView {
  private readonly api = inject(ApiService);
  protected readonly windows = DIGEST_WINDOWS;
  readonly since = signal<string>('24h');
  protected readonly digest = httpResource<Digest>(() => this.api.request('digest', { since: this.since() }));
  protected readonly trendText = TREND_TEXT;
  protected readonly fmt = formatScore;
  protected readonly fmtDate = formatDate;
}
