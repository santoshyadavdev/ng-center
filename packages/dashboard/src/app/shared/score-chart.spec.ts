import { TestBed } from '@angular/core/testing';
import { ScoreChart, niceCeil } from './score-chart';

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
    expect(el.querySelector('svg')?.getAttribute('aria-label')).toContain('lower is better');
    expect(el.textContent).toContain('Score (lower is better)');
  });

  it('shows an empty state with no data or only empty buckets', async () => {
    let el = await render([]);
    expect(el.querySelector('svg')).toBeNull();
    expect(el.textContent).toContain('nothing to chart');

    el = await render([{ start: '2026-12-01', prompts: 0, averageScore: 0 }]);
    expect(el.querySelector('svg')).toBeNull();
  });

  it('rounds the y axis up to a readable value', () => {
    expect(niceCeil(0)).toBe(1);
    expect(niceCeil(3.2)).toBe(5);
    expect(niceCeil(12)).toBe(20);
  });
});
