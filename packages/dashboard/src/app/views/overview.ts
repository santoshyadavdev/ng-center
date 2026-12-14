import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Digest, LatestReview, Mistakes, Overview, ScoreSeries } from '../api.types';
import { ApiService } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { TREND_TEXT, agentLabel, formatDate, formatScore, formatTokens, formatUsd } from '../core/format';
import { ScoreChart } from '../shared/score-chart';
import { ViewState } from '../shared/view-state';

@Component({
  selector: 'app-overview',
  imports: [ViewState, ScoreChart, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <div>
        @if (overview.hasValue()) {
          <p class="eyebrow">Repo <code>{{ overview.value().repo }}</code> · last prompt {{ fmtDate(overview.value().lastPromptAt) }}</p>
        }
        <h1>Overview</h1>
      </div>
    </div>

    <section aria-labelledby="totals-h">
      <h2 id="totals-h" class="visually-hidden">Totals</h2>
      <app-view-state [loading]="overview.isLoading()" [error]="overview.error()">
        @if (overview.hasValue()) {
          @let o = overview.value();
          <dl class="stats">
            <div class="stat"><dt>Prompts</dt><dd>{{ o.prompts }}</dd></div>
            <div class="stat stat-warn">
              <dt>
                <a class="card-link" routerLink="/history" [queryParams]="{ improve: 1, sort: 'score' }">To improve</a>
              </dt>
              <dd>{{ o.toImprove }}</dd>
              @if (o.toImprove) {
                <dd class="stat-hint" aria-hidden="true">Show them →</dd>
              }
            </div>
            <div class="stat"><dt>Average score <small>(lower is better)</small></dt><dd>{{ fmt(o.averageScore) }}</dd></div>
            @if (o.usage; as u) {
              <div class="stat">
                <dt>Tokens used</dt>
                <dd>{{ tokens(u.tokens) }}</dd>
                @if (u.prompts > u.unpriced) {
                  <dd class="stat-hint">{{ usd(u.costUsd) }} at API prices</dd>
                }
              </div>
              <div class="stat stat-warn">
                <dt>
                  <a class="card-link" routerLink="/history" [queryParams]="{ improve: 1, sort: 'score' }">Spent on corrections</a>
                </dt>
                <dd>{{ tokens(u.correctionTokens) }}</dd>
                <dd class="stat-hint">
                  {{ pct(u.correctionTokens, u.tokens) }}% of tokens@if (u.prompts > u.unpriced) { · {{ usd(u.correctionCostUsd) }}}
                </dd>
              </div>
            }
            @if (!team()) {
              <div class="stat"><dt>Deleted</dt><dd>{{ o.deleted }}</dd></div>
            }
            @if (agents().length) {
              <div class="stat">
                <dt>By agent</dt>
                <dd class="agent-bar" aria-hidden="true">
                  @for (a of agents(); track a.name) {
                    <span [class]="a.cls" [style.flex-grow]="a.count"></span>
                  }
                </dd>
                <dd class="agent-legend">
                  @for (a of agents(); track a.name; let last = $last) {
                    {{ a.label }} {{ a.count }}@if (!last) { · }
                  }
                </dd>
              </div>
            }
          </dl>
          @if (o.usage) {
            <p class="muted small stats-note">
              Token usage comes from Claude Code and Codex logs; subagent work isn't counted. Dollar figures are estimates at API
              prices, not what a subscription costs.
            </p>
          }
        }
      </app-view-state>
    </section>

    <div class="overview-grid">
      <div class="overview-main">
        <section class="card" aria-labelledby="chart-h">
          <div class="card-head">
            <h2 id="chart-h">Score, last 30 days</h2>
            <a routerLink="/scores">Score over time →</a>
          </div>
          <p class="muted small card-sub">Average weakness score per day. Lower is better.</p>
          <app-view-state [loading]="scores.isLoading()" [error]="scores.error()">
            <app-score-chart [points]="scores.hasValue() ? scores.value().points : []" [compact]="true" />
          </app-view-state>
        </section>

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
      </div>

      <div class="overview-aside">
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
          <a routerLink="/digest">Open the digest →</a>
        </section>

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
          <a routerLink="/mistakes">All recurring mistakes →</a>
        </section>
      </div>
    </div>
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
    Object.entries(this.overview.hasValue() ? this.overview.value().byAgent : {}).map(([name, count], i) => ({ name, count, label: agentLabel(name), cls: 'a' + (i % 3) })),
  );

  protected readonly fmt = formatScore;
  protected readonly tokens = formatTokens;
  protected readonly usd = formatUsd;
  protected pct(part: number, total: number): number {
    return total ? Math.round((part / total) * 100) : 0;
  }
  protected readonly fmtDate = formatDate;
  protected trendText(d: Digest): string {
    return TREND_TEXT[d.trend];
  }
}
