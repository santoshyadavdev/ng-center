import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Mistakes } from '../api.types';
import { ApiService } from '../core/api.service';
import { ViewState } from '../shared/view-state';

@Component({
  selector: 'app-mistakes',
  imports: [ViewState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Recurring mistakes</h1>
    <p class="muted">The rules your prompts trip most often, most frequent first.</p>

    <app-view-state
      [loading]="mistakes.isLoading()"
      [error]="mistakes.error()"
      [empty]="!items().length"
      emptyText="No recurring mistakes yet. Keep prompting and check back."
    >
      <ol class="ranked">
        @for (m of items(); track m.ruleId) {
          <li class="card">
            <div class="ranked-head">
              <h2><code>{{ m.ruleId }}</code></h2>
              <span class="tag">{{ m.severity }}</span>
              <span class="count">{{ m.count }} time{{ m.count === 1 ? '' : 's' }}</span>
            </div>
            <div class="bar" aria-hidden="true"><span [style.width.%]="m.pct"></span></div>
            @if (m.guidance) {
              <p class="guidance">{{ m.guidance }}</p>
            }
            @if (m.example) {
              <p class="example"><span class="muted">Example:</span> <q>{{ m.example }}</q></p>
            }
          </li>
        }
      </ol>
    </app-view-state>
  `,
})
export class MistakesView {
  private readonly api = inject(ApiService);
  protected readonly mistakes = httpResource<Mistakes>(() => this.api.request('mistakes'));
  protected readonly items = computed(() => {
    const items = this.mistakes.hasValue() ? this.mistakes.value().items : [];
    const max = Math.max(1, ...items.map((m) => m.count));
    return items.map((m) => ({ ...m, pct: Math.round((m.count / max) * 100) }));
  });
}
