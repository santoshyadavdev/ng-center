import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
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
  host: { class: 'score-chart', '(document:keydown.escape)': 'dismiss()' },
  template: `
    @if (hasData()) {
      <div
        class="plot"
        tabindex="0"
        role="group"
        aria-roledescription="chart"
        [attr.aria-label]="summary() + ' Use the left and right arrow keys to read each day.'"
        (pointermove)="onPointerMove($event)"
        (pointerleave)="onPointerLeave()"
        (focus)="onFocus()"
        (blur)="active.set(-1)"
        (keydown)="onKeydown($event)"
      >
        <svg
          [attr.viewBox]="'0 0 ' + width() + ' ' + height()"
          aria-hidden="true"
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
          @if (current(); as c) {
            <line class="crosshair" [attr.x1]="c.x" [attr.x2]="c.x" [attr.y1]="pad.top" [attr.y2]="height() - pad.bottom" />
          }
          @for (p of plotted(); track p.start; let i = $index) {
            <circle class="point" [class.active]="i === active()" [attr.cx]="p.x" [attr.cy]="p.y"
              [attr.r]="i === active() ? (compact() ? 5 : 6) : compact() ? 3 : 4" />
          }
          @for (l of xLabels(); track l.x) {
            <text class="tick" [attr.x]="l.x" [attr.y]="height() - 10" [attr.text-anchor]="l.anchor">{{ l.text }}</text>
          }
        </svg>
        @if (current(); as c) {
          <div
            class="chart-tip"
            [class.edge-start]="c.x / width() < 0.15"
            [class.edge-end]="c.x / width() > 0.85"
            [style.left.%]="(c.x / width()) * 100"
            [style.top.%]="(c.y / height()) * 100"
          >
            <span class="tip-day">{{ c.label }}</span>
            <span><strong>{{ c.score }}</strong> average over {{ c.prompts }} prompt{{ c.prompts === 1 ? '' : 's' }}</span>
            @if (c.change; as ch) {
              <span class="tip-change" [class.worse]="ch.direction === 'up'" [class.better]="ch.direction === 'down'">
                {{ ch.text }}
              </span>
            }
          </div>
        }
      </div>
      <p class="visually-hidden" aria-live="polite">{{ announcement() }}</p>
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
        ? [{ start: p.start, x: this.x(i), y: this.y(p.averageScore), prompts: p.prompts, value: p.averageScore, score: formatScore(p.averageScore), label: formatDay(p.start) }]
        : [],
    ),
  );

  /** Index into plotted() of the point being read, or -1 when none is. */
  protected readonly active = signal(-1);

  /** The point being read, with its change from the previous point that has data. */
  protected readonly current = computed(() => {
    const pts = this.plotted();
    const i = this.active();
    const p = pts[i];
    if (!p) return null;
    const prev = pts[i - 1];
    return { ...p, change: prev ? describeChange(p.value, prev.value, prev.label) : null };
  });

  protected readonly announcement = computed(() => {
    const c = this.current();
    if (!c) return '';
    const base = `${c.label}: average ${c.score} over ${c.prompts} prompt${c.prompts === 1 ? '' : 's'}.`;
    return c.change ? `${base} ${c.change.text}.` : base;
  });

  protected onPointerMove(event: PointerEvent): void {
    // Over the readout (or the gap above the point): keep the day being read.
    if ((event.target as Element | null)?.closest?.('.chart-tip')) return;
    const pts = this.plotted();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (!pts.length || !box.width) return;
    const mx = ((event.clientX - box.left) * this.width()) / box.width;
    let best = 0;
    pts.forEach((p, i) => {
      if (Math.abs(p.x - mx) < Math.abs(pts[best].x - mx)) best = i;
    });
    this.active.set(best);
  }

  protected onPointerLeave(): void {
    // Keep the readout while the chart has keyboard focus.
    if (document.activeElement?.classList.contains('plot')) return;
    this.active.set(-1);
  }

  /** Escape closes the readout from anywhere, whether hover or focus opened it (WCAG 1.4.13). */
  protected dismiss(): void {
    if (this.active() >= 0) this.active.set(-1);
  }

  protected onFocus(): void {
    if (this.active() < 0) this.active.set(this.plotted().length - 1);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const last = this.plotted().length - 1;
    const from = this.active() < 0 ? last : this.active();
    const next: Record<string, number> = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last };
    if (!(event.key in next)) return;
    event.preventDefault();
    this.active.set(Math.max(0, Math.min(last, next[event.key])));
  }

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

/** "↑ 0.5 from 0.2 (Dec 13)". Up means worse, since a lower score is better. */
export function describeChange(score: number, previous: number, previousLabel: string) {
  const diff = score - previous;
  const direction: 'up' | 'down' | 'same' = formatScore(Math.abs(diff)) === '0.0' || diff === 0 ? 'same' : diff > 0 ? 'up' : 'down';
  const text =
    direction === 'same'
      ? `No change from ${previousLabel}`
      : `${direction === 'up' ? '↑' : '↓'} ${formatScore(Math.abs(diff))} from ${formatScore(previous)} (${previousLabel})`;
  return { direction, text };
}

/** Rounds up to 1, 2, 2.5, 5 or 10 times a power of ten, so axis labels stay readable. */
export function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (value <= m * pow) return m * pow;
  return 10 * pow;
}
