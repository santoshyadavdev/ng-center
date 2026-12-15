import { TestBed } from '@angular/core/testing';
import { ScoreChart, describeChange, niceCeil } from './score-chart';

describe('ScoreChart', () => {
  async function render(points: Array<{ start: string; prompts: number; averageScore: number }>) {
    const fixture = TestBed.createComponent(ScoreChart);
    fixture.componentRef.setInput('points', points);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('draws a point per bucket with prompts and leaves empty buckets as gaps', async () => {
    const el = await render([
      { start: '2026-12-01', prompts: 3, averageScore: 2 },
      { start: '2026-12-02', prompts: 1, averageScore: 4 },
      { start: '2026-12-03', prompts: 0, averageScore: 0 },
      { start: '2026-12-04', prompts: 2, averageScore: 1 },
    ]);
    expect(el.querySelectorAll('circle.point').length).toBe(3);
    // Two runs: days 1-2 form a line, day 4 stands alone (point only).
    expect(el.querySelectorAll('path.line').length).toBe(1);
    expect(el.querySelector('.plot')?.getAttribute('aria-label')).toContain('lower is better');
    expect(el.textContent).toContain('Score (lower is better)');
  });

  it('shows an empty state with no data or only empty buckets', async () => {
    let el = await render([]);
    expect(el.querySelector('svg')).toBeNull();
    expect(el.textContent).toContain('nothing to chart');

    el = await render([{ start: '2026-12-01', prompts: 0, averageScore: 0 }]);
    expect(el.querySelector('svg')).toBeNull();
  });

  it('reads each day with the arrow keys and closes on Escape', async () => {
    const fixture = TestBed.createComponent(ScoreChart);
    fixture.componentRef.setInput('points', [
      { start: '2026-12-01T00:00:00Z', prompts: 3, averageScore: 0.2 },
      { start: '2026-12-02T00:00:00Z', prompts: 0, averageScore: 0 },
      { start: '2026-12-03T00:00:00Z', prompts: 1, averageScore: 0.7 },
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const plot = el.querySelector<HTMLElement>('.plot')!;
    const key = async (k: string) => {
      plot.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      await fixture.whenStable();
    };

    plot.dispatchEvent(new FocusEvent('focus'));
    await fixture.whenStable();
    // Focus starts on the latest day, which is worse than the one before.
    let tip = el.querySelector('.chart-tip')!;
    expect(tip.textContent).toContain('0.7');
    expect(tip.textContent).toContain('1 prompt');
    expect(tip.querySelector('.tip-change.worse')?.textContent).toContain('↑ 0.5 from 0.2');
    expect(el.querySelectorAll('circle.point.active').length).toBe(1);
    expect(el.querySelector('[aria-live]')?.textContent).toContain('average 0.7');

    // Left skips the empty day.
    await key('ArrowLeft');
    tip = el.querySelector('.chart-tip')!;
    expect(tip.textContent).toContain('0.2');
    expect(tip.querySelector('.tip-change')).toBeNull();

    await key('Escape');
    expect(el.querySelector('.chart-tip')).toBeNull();
  });

  it('opens on hover, holds while the pointer is on the readout, and closes on Escape from anywhere', async () => {
    const fixture = TestBed.createComponent(ScoreChart);
    fixture.componentRef.setInput('points', [
      { start: '2026-12-01T00:00:00Z', prompts: 3, averageScore: 0.2 },
      { start: '2026-12-02T00:00:00Z', prompts: 1, averageScore: 0.7 },
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const plot = el.querySelector<HTMLElement>('.plot')!;
    // The plot is drawn 1:1 with the 640-wide viewBox.
    plot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 220 }) as DOMRect;
    const move = async (target: Element, clientX: number) => {
      target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX }));
      await fixture.whenStable();
    };

    await move(plot, 40); // nearest the first day
    expect(el.querySelector('.chart-tip')?.textContent).toContain('Dec 1');

    // Moving across the readout (here far to the right) keeps the same day.
    await move(el.querySelector('.chart-tip')!, 630);
    expect(el.querySelector('.chart-tip')?.textContent).toContain('Dec 1');

    // Escape anywhere closes it, even though the chart never had focus.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(el.querySelector('.chart-tip')).toBeNull();
  });

  it('describes a change in score, where up is worse', () => {
    expect(describeChange(0.7, 0.2, 'Dec 1')).toEqual({ direction: 'up', text: '↑ 0.5 from 0.2 (Dec 1)' });
    expect(describeChange(0.2, 0.7, 'Dec 1').direction).toBe('down');
    expect(describeChange(0.42, 0.4, 'Dec 1')).toEqual({ direction: 'same', text: 'No change from Dec 1' });
  });

  it('rounds the y axis up to a readable value', () => {
    expect(niceCeil(0)).toBe(1);
    expect(niceCeil(3.2)).toBe(5);
    expect(niceCeil(12)).toBe(20);
  });
});
