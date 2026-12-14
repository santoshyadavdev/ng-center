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

  const usage = {
    first: { input: 0, output: 32_000, cacheWrite: 0, cacheRead: 0 },
    corrections: { input: 0, output: 52_000, cacheWrite: 0, cacheRead: 0 },
  };
  const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();

  it('shows tokens used, split into first answer and corrections, and no dollars', async () => {
    const { el } = await setup({ usage });
    const section = el.querySelector('section.usage')!;
    expect(text(section.querySelector('.usage-line'))).toBe('84k tokens 52k on corrections');
    expect(text(section.querySelector('.usage-legend'))).toBe('First answer 32k Corrections 52k');
    expect(section.querySelector('.usage-bar')?.getAttribute('aria-hidden')).toBe('true');
    expect(el.textContent).not.toContain('$');

    const none = await setup();
    expect(none.el.querySelector('section.usage')).toBeNull();
  });

  it('puts the prompt as asked next to the rewrite, with what it used and the likely saving', async () => {
    const { el } = await setup({ usage, rewrite: 'Fix the failing test in src/app/auth.guard.spec.ts.' });
    expect(el.querySelector('section.usage')).toBeNull();
    expect(el.querySelector('details.follow-ups')).toBeNull();
    const before = el.querySelector('.ba-before')!;
    expect([...before.querySelectorAll('.ba-follow-ups li')].map(text)).toEqual(['still broken', 'try again']);
    expect(text(before.querySelector('.ba-figure'))).toBe('84k tokens');
    const after = el.querySelector('.ba-after')!;
    expect(text(after.querySelector('.rewrite-text'))).toBe('Fix the failing test in src/app/auth.guard.spec.ts.');
    expect(text(after.querySelector('.ba-figure'))).toBe('~32k tokens');
    expect(text(after.querySelector('.ba-save'))).toBe('Could save ~52k tokens (62%): what the corrections used');
    expect(el.textContent).not.toContain('$');

    const noCorrections = await setup({ followUps: [], usage: { ...usage, corrections: { ...usage.corrections, output: 0 } }, rewrite: 'x' });
    expect(noCorrections.el.querySelector('.ba-save')).toBeNull();
    expect(noCorrections.el.textContent).toContain('This prompt needed no corrections');

    // Corrections whose responses recorded no tokens are not "no corrections".
    const unrecorded = await setup({ usage: { ...usage, corrections: { ...usage.corrections, output: 0 } }, rewrite: 'x' });
    expect(unrecorded.el.querySelector('.ba-save')).toBeNull();
    expect(unrecorded.el.textContent).toContain('No tokens were recorded for its corrections');
  });
});
