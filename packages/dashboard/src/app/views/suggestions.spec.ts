import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiSuggestion, Suggestions } from '../api.types';
import { TOKEN_HEADER } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { SuggestionsView } from './suggestions';

const LIST = 'http://api/api/suggestions';

function suggestion(id: number, over: Partial<ApiSuggestion> = {}): ApiSuggestion {
  return {
    id, line: `- Always name the file (${id})`, reason: 'You often say "it".', source: 'rule', ruleId: 'vague-reference',
    status: 'pending', createdAt: '2026-12-09T10:00:00Z', decidedAt: null, ...over,
  };
}

const page: Suggestions = {
  items: [
    suggestion(1),
    suggestion(2, { source: 'review', ruleId: null }),
    suggestion(3, { status: 'approved', decidedAt: '2026-12-09T11:00:00Z' }),
  ],
};

describe('SuggestionsView', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    TestBed.inject(ConfigService).config.set({ mode: 'local', apiBase: 'http://api', token: 'tok' });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function setup(list: Suggestions = page) {
    const fixture = TestBed.createComponent(SuggestionsView);
    TestBed.tick();
    const req = http.expectOne(LIST);
    expect(req.request.headers.get(TOKEN_HEADER)).toBe('tok');
    req.flush(list);
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  function button(el: HTMLElement, cardIndex: number, label: string): HTMLButtonElement {
    const card = el.querySelectorAll('li.suggestion')[cardIndex];
    return [...card.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  }

  const text = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');

  it('lists pending suggestions with their source, and decided ones collapsed', async () => {
    const { el } = await setup();
    const cards = el.querySelectorAll('li.suggestion');
    expect(cards.length).toBe(2);
    expect(text(cards[0] as HTMLElement)).toContain('rule vague-reference');
    expect(text(cards[1] as HTMLElement)).toContain('/askright:review');
    expect(text(cards[0] as HTMLElement)).toContain('Approving writes this line to AGENTS.md');
    const details = el.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelectorAll('li').length).toBe(1);
  });

  it('shows the empty state', async () => {
    const { el } = await setup({ items: [] });
    expect(text(el)).toContain('No suggestions yet. Run /askright:review in Claude Code');
  });

  it('approves, tells the user to commit AGENTS.md, and reloads', async () => {
    const { fixture, el } = await setup();
    button(el, 0, 'Approve').click();
    const req = http.expectOne('http://api/api/suggestions/1/approve');
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get(TOKEN_HEADER)).toBe('tok');
    req.flush({ status: 'approved' });
    TestBed.tick();
    http.expectOne(LIST).flush({ items: [page.items[1], { ...page.items[0], status: 'approved' }, page.items[2]] });
    await fixture.whenStable();
    expect(text(el)).toContain('Review the change and commit AGENTS.md');
    expect(el.querySelectorAll('li.suggestion').length).toBe(1);
  });

  it('rejects and reloads', async () => {
    const { fixture, el } = await setup();
    button(el, 1, 'Reject').click();
    const req = http.expectOne('http://api/api/suggestions/2/reject');
    expect(req.request.method).toBe('POST');
    req.flush({ status: 'rejected' });
    TestBed.tick();
    http.expectOne(LIST).flush({ items: [page.items[0]] });
    await fixture.whenStable();
    expect(text(el)).toContain('Suggestion rejected.');
  });

  it('reloads the list on 409', async () => {
    const { fixture, el } = await setup();
    button(el, 0, 'Approve').click();
    http.expectOne('http://api/api/suggestions/1/approve').flush({ error: 'Already decided.' }, { status: 409, statusText: 'Conflict' });
    TestBed.tick();
    http.expectOne(LIST).flush({ items: [{ ...page.items[0], status: 'rejected' }] });
    await fixture.whenStable();
    expect(text(el)).toContain('Already decided. The list has been refreshed.');
    expect(el.querySelectorAll('li.suggestion').length).toBe(0);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });
});
