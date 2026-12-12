import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Digest, LatestReview, Mistakes, Overview, ScoreSeries } from '../api.types';
import { ApiService } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { TREND_TEXT, agentLabel, formatDate, formatScore } from '../core/format';
import { ScoreChart } from '../shared/score-chart';
import { ViewState } from '../shared/view-state';

@Component({
  selector: 'app-overview',
  imports: [ViewState, ScoreChart, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Overview</h1>

    <section aria-labelledby="totals-h">
      <h2 id="totals-h" class="visually-hidden">Totals</h2>
      <app-view-state [loading]="overview.isLoading()" [error]="overview.error()">
        @if (overview.hasValue()) {
          @let o = overview.value();
          <p class="muted">Repo <code>{{ o.repo }}</code> · last prompt {{ fmtDate(o.lastPromptAt) }}</p>
          <dl class="stats">
            <div class="stat"><dt>Prompts</dt><dd>{{ o.prompts }}</dd></div>
            <div class="stat"><dt>To improve</dt><dd>{{ o.toImprove }}</dd></div>
            <div class="stat"><dt>Average score <small>(lower is better)</small></dt><dd>{{ fmt(o.averageScore) }}</dd></div>
            @if (!team()) {
              <div class="stat"><dt>Deleted</dt><dd>{{ o.deleted }}</dd></div>
            }
          </dl>
          @if (agents().length) {
            <p class="muted">
              By agent:
              @for (a of agents(); track a.name; let last = $last) {
                {{ a.label }} {{ a.count }}@if (!last) {,}
              }
            </p>
          }
        }
      </app-view-state>
    </section>

    <div class="grid-2">
      <section class="card" aria-labelledby="chart-h">
        <h2 id="chart-h">Score, last 30 days</h2>
        <p class="muted small">Average weakness score per day. Lower is better.</p>
        <app-view-state [loading]="scores.isLoading()" [error]="scores.error()">
          <app-score-chart [points]="scores.hasValue() ? scores.value().points : []" [compact]="true" />
        </app-view-state>
        <a routerLink="/scores">More on score over time</a>
      </section>

      <section class="card" aria-labelledby="digest-h">
        <h2 id="digest-h">Last 24 hours</h2>
        <app-view-state [loading]="digest.isLoading()" [error]="digest.error()">
          @if (digest.hasValue()) {
            @let d = digest.value();
            <p class="trend trend-{{ d.trend }}"><strong>{{ trendText(d) }}</strong></p>
            <p>
              {{ d.prompts }} prompt{{ d.prompts === 1 ? '' : 's' }}, average {{ fmt(d.averageScore) }}
              (previous 24 hours: {{ d.previous.prompts }}, average {{ fmt(d.previous.averageScore) }}).
            </p>
          }
        </app-view-state>
        <a routerLink="/digest">Open the digest</a>
      </section>
    </div>

    <!-- /api/review is local only: the team server has no reviews. -->
    @if (!team()) {
      <section class="card" aria-labelledby="review-h">
        <h2 id="review-h">Latest review</h2>
        <app-view-state [loading]="review.isLoading()" [error]="review.error()">
          @if ((review.hasValue() ? review.value().latest : null); as r) {
            <p class="muted small">{{ fmtDate(r.createdAt) }}</p>
            <p>{{ r.summary }}</p>
            @if (r.hints.length) {
              <ul class="plain-list">
                @for (h of r.hints; track $index) {
                  <li>{{ h.text }}</li>
                }
              </ul>
            }
          } @else {
            <p class="notice notice-empty">
              No review yet. Run <code>/askright:review</code> in Claude Code for a summary and personal hints.
            </p>
          }
        </app-view-state>
      </section>
    }

    <section class="card" aria-labelledby="top-h">
      <h2 id="top-h">Top mistakes</h2>
      <app-view-state
        [loading]="mistakes.isLoading()"
        [error]="mistakes.error()"
        [empty]="!topMistakes().length"
        emptyText="No recurring mistakes. Nice."
      >
        <ol class="plain-list">
          @for (m of topMistakes(); track m.ruleId) {
            <li>
              <code>{{ m.ruleId }}</code> <span class="muted">× {{ m.count }}</span>
              @if (m.guidance) {
                <p class="guidance">{{ m.guidance }}</p>
              }
            </li>
          }
        </ol>
      </app-view-state>
      <a routerLink="/mistakes">All recurring mistakes</a>
    </section>
  `,
})
export class OverviewView {
  private readonly api = inject(ApiService);

  protected readonly overview = httpResource<Overview>(() => this.api.request('overview'));
  protected readonly scores = httpResource<ScoreSeries>(() => this.api.request('scores', { bucket: 'day', since: '30d' }));
  protected readonly mistakes = httpResource<Mistakes>(() => this.api.request('mistakes'));
  protected readonly digest = httpResource<Digest>(() => this.api.request('digest', { since: '24h' }));

  protected readonly team = inject(ConfigService).isTeam;
  protected readonly review = httpResource<LatestReview>(() => (this.team() ? undefined : this.api.request('review')));

  // value() throws while a resource is in error, so check hasValue() first and let ViewState show the error.
  protected readonly topMistakes = computed(() => (this.mistakes.hasValue() ? this.mistakes.value().items.slice(0, 3) : []));
  protected readonly agents = computed(() =>
    Object.entries(this.overview.hasValue() ? this.overview.value().byAgent : {}).map(([name, count]) => ({ name, count, label: agentLabel(name) })),
  );

  protected readonly fmt = formatScore;
  protected readonly fmtDate = formatDate;
  protected trendText(d: Digest): string {
    return TREND_TEXT[d.trend];
  }
}
