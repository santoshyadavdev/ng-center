import { TestBed } from '@angular/core/testing';
import { ApiPrompt } from '../api.types';
import { PromptCard } from './prompt-card';

const prompt: ApiPrompt = {
  id: 'abcdef1234567890',
  shortId: 'abcdef12',
  agent: 'claude-code',
  sessionId: 's1',
  timestamp: '2026-12-09T10:00:00Z',
  repo: 'ng-center',
  text: 'fix it',
  followUps: ['still broken', 'try again'],
  outcome: 'retried',
  score: 3,
  findings: [
    { ruleId: 'vague-reference', severity: 'warn', message: 'Says "it" without saying what.', evidence: 'fix it', guidance: 'Name the file and the error.' },
  ],
};

describe('PromptCard', () => {
  async function setup(over: Partial<ApiPrompt> = {}) {
    const fixture = TestBed.createComponent(PromptCard);
    fixture.componentRef.setInput('prompt', { ...prompt, ...over });
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows stops and the suggested rewrite only when there are some', async () => {
    const plain = await setup();
    expect(plain.el.querySelector('.rewrite')).toBeNull();
    expect(plain.el.textContent).not.toContain('stopped');

    const { el } = await setup({ interruptions: 2, rewrite: 'Fix the redirect loop in src/app/auth.guard.ts.' });
    expect(el.textContent).toContain('stopped 2×');
    const rewrite = el.querySelector('section.rewrite') as HTMLElement;
    expect(rewrite.querySelector('h4')?.textContent).toBe('Try instead');
    expect(rewrite.getAttribute('aria-labelledby')).toBe(rewrite.querySelector('h4')?.id);
    expect(rewrite.querySelector('.rewrite-text')?.textContent).toBe('Fix the redirect loop in src/app/auth.guard.ts.');
  });

  it('shows the text, meta, findings with guidance and collapsed follow-ups', async () => {
    const { el } = await setup();
    expect(el.textContent).toContain('fix it');
    expect(el.textContent).toContain('abcdef12');
    expect(el.textContent).toContain('Claude Code');
    expect(el.textContent).toContain('retried');
    expect(el.querySelector('.finding')?.textContent).toContain('vague-reference');
    expect(el.querySelector('.guidance')?.textContent).toContain('Name the file and the error.');
    const details = el.querySelector('details.follow-ups') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelectorAll('li').length).toBe(2);
  });

  it('emits delete only after the confirm step', async () => {
    const { fixture, el } = await setup();
    const emitted: string[] = [];
    fixture.componentInstance.delete.subscribe((id) => emitted.push(id));

    (el.querySelector('.prompt-actions button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(emitted).toEqual([]);

    const yes = [...el.querySelectorAll('.prompt-actions button')].find((b) => b.textContent?.includes('Yes, delete')) as HTMLButtonElement;
    yes.click();
    await fixture.whenStable();
    expect(emitted).toEqual([prompt.id]);
  });
});
