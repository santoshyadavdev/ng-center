import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ScoreSeries } from '../api.types';
import { ApiService } from '../core/api.service';
import { formatDay, formatScore } from '../core/format';
import { ScoreChart } from '../shared/score-chart';
import { ViewState } from '../shared/view-state';

@Component({
  selector: 'app-scores',
  imports: [ViewState, ScoreChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Score over time</h1>
    <p class="muted">
      Average weakness score of your prompts. <strong>Lower is better</strong>: 0 means nothing to improve.
    </p>

    <div class="filters">
      <fieldset class="segmented">
        <legend>Group by</legend>
        <button type="button" [attr.aria-pressed]="bucket() === 'day'" (click)="bucket.set('day')">Day</button>
        <button type="button" [attr.aria-pressed]="bucket() === 'week'" (click)="bucket.set('week')">Week</button>
      </fieldset>
      <fieldset class="segmented">
        <legend>Window</legend>
        <button type="button" [attr.aria-pressed]="since() === '30d'" (click)="since.set('30d')">30 days</button>
        <button type="button" [attr.aria-pressed]="since() === '90d'" (click)="since.set('90d')">90 days</button>
      </fieldset>
    </div>

    <section class="card">
      <app-view-state [loading]="scores.isLoading() && !scores.hasValue()" [error]="scores.error()">
        <app-score-chart [points]="points()" />
        @if (rows().length) {
          <details>
            <summary>Show the data as a table</summary>
            <table>
              <caption class="visually-hidden">Average score per {{ bucket() }}</caption>
              <thead><tr><th scope="col">{{ bucket() === 'day' ? 'Day' : 'Week of' }}</th><th scope="col">Prompts</th><th scope="col">Average score</th></tr></thead>
              <tbody>
                @for (r of rows(); track r.start) {
                  <tr><td>{{ r.label }}</td><td>{{ r.prompts }}</td><td>{{ r.score }}</td></tr>
                }
              </tbody>
            </table>
          </details>
        }
      </app-view-state>
    </section>
  `,
})
export class ScoresView {
  private readonly api = inject(ApiService);
  readonly bucket = signal<'day' | 'week'>('day');
  readonly since = signal<'30d' | '90d'>('30d');

  protected readonly scores = httpResource<ScoreSeries>(() =>
    this.api.request('scores', { bucket: this.bucket(), since: this.since() }),
  );
  protected readonly points = computed(() => (this.scores.hasValue() ? this.scores.value().points : []));
  protected readonly rows = computed(() =>
    this.points()
      .filter((p) => p.prompts > 0)
      .map((p) => ({ start: p.start, label: formatDay(p.start), prompts: p.prompts, score: formatScore(p.averageScore) })),
  );
}
