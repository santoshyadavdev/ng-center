import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ScoreSeries } from '../api.types';
import { formatDay, formatScore } from '../core/format';

type Point = ScoreSeries['points'][number];

const PAD = { top: 16, right: 16, bottom: 32, left: 44 };

/**
 * Hand-written SVG line chart of average weakness score per bucket. Lower is better.
 * Buckets with no prompts are drawn as gaps, not as 0 (0 would read as a perfect score).
 */
@Component({
  selector: 'app-score-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'score-chart' },
  template: `
    @if (hasData()) {
      <svg
        [attr.viewBox]="'0 0 ' + width() + ' ' + height()"
        role="img"
        [attr.aria-label]="summary()"
        preserveAspectRatio="xMidYMid meet"
      >
        <g class="grid">
          @for (t of yTicks(); track t.value) {
            <line [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="t.y" [attr.y2]="t.y" />
            <text class="tick" [attr.x]="pad.left - 6" [attr.y]="t.y" text-anchor="end" dominant-baseline="middle">
              {{ t.label }}
            </text>
          }
        </g>
        @if (!compact()) {
          <text class="axis-label" [attr.x]="12" [attr.y]="height() / 2" text-anchor="middle"
            [attr.transform]="'rotate(-90 12 ' + height() / 2 + ')'">Score (lower is better)</text>
        }
        @for (area of areas(); track $index) {
          <path class="area" [attr.d]="area" />
        }
        @for (seg of segments(); track $index) {
          <path class="line" [attr.d]="seg" />
        }
        @for (p of plotted(); track p.start) {
          <circle class="point" [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="compact() ? 3 : 4">
            <title>{{ p.label }}: average {{ p.score }} over {{ p.prompts }} prompt{{ p.prompts === 1 ? '' : 's' }}</title>
          </circle>
        }
        @for (l of xLabels(); track l.x) {
          <text class="tick" [attr.x]="l.x" [attr.y]="height() - 10" [attr.text-anchor]="l.anchor">{{ l.text }}</text>
        }
      </svg>
    } @else {
      <p class="notice notice-empty">No prompts in this window yet, so there is nothing to chart.</p>
    }
  `,
})
export class ScoreChart {
  readonly points = input<Point[]>([]);
  readonly compact = input(false);

  protected readonly width = computed(() => 640);
  protected readonly pad = PAD;
  protected readonly height = computed(() => (this.compact() ? 220 : 280));

  protected readonly hasData = computed(() => this.points().some((p) => p.prompts > 0));

  private readonly maxY = computed(() => {
    const max = Math.max(0, ...this.points().filter((p) => p.prompts > 0).map((p) => p.averageScore));
    return niceCeil(max);
  });

  private x(i: number): number {
    const n = this.points().length;
    const inner = this.width() - PAD.left - PAD.right;
    return n <= 1 ? PAD.left + inner / 2 : PAD.left + (inner * i) / (n - 1);
  }

  private y(score: number): number {
    const inner = this.height() - PAD.top - PAD.bottom;
    return PAD.top + inner - (inner * score) / this.maxY();
  }

  protected readonly plotted = computed(() =>
    this.points().flatMap((p, i) =>
      p.prompts > 0
        ? [{ start: p.start, x: this.x(i), y: this.y(p.averageScore), prompts: p.prompts, score: formatScore(p.averageScore), label: formatDay(p.start) }]
        : [],
    ),
  );

  /** One path per run of consecutive buckets that have prompts. */
  protected readonly segments = computed(() => {
    const segs: string[] = [];
    let current: string[] = [];
    this.points().forEach((p, i) => {
      if (p.prompts > 0) {
        current.push(`${current.length ? 'L' : 'M'}${this.x(i).toFixed(1)},${this.y(p.averageScore).toFixed(1)}`);
      } else if (current.length) {
        segs.push(current.join(' '));
        current = [];
      }
    });
    if (current.length) segs.push(current.join(' '));
    return segs.filter((s) => s.includes('L'));
  });

  /** The same runs closed down to the zero line, for a soft fill under the line. */
  protected readonly areas = computed(() => {
    const base = this.y(0).toFixed(1);
    return this.segments().map((seg) => {
      const xs = [...seg.matchAll(/[ML]([\d.]+),/g)].map((m) => m[1]);
      return `${seg} L${xs[xs.length - 1]},${base} L${xs[0]},${base} Z`;
    });
  });

  protected readonly yTicks = computed(() => {
    const max = this.maxY();
    return [0, max / 2, max].map((value) => ({ value, y: this.y(value), label: formatScore(value) }));
  });

  protected readonly xLabels = computed(() => {
    const pts = this.points();
    if (!pts.length) return [];
    const idx = pts.length === 1 ? [0] : [0, pts.length - 1];
    return idx.map((i, k) => ({
      x: this.x(i),
      text: formatDay(pts[i].start),
      anchor: pts.length === 1 ? 'middle' : k === 0 ? 'start' : 'end',
    }));
  });

  protected readonly summary = computed(() => {
    const pts = this.plotted();
    if (!pts.length) return 'No data';
    const first = pts[0];
    const last = pts[pts.length - 1];
    return `Average weakness score, lower is better. ${pts.length} data points, from ${first.score} on ${first.label} to ${last.score} on ${last.label}.`;
  });
}

/** Rounds up to 1, 2, 2.5, 5 or 10 times a power of ten, so axis labels stay readable. */
export function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (value <= m * pow) return m * pow;
  return 10 * pow;
}
