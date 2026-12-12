import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Repos } from '../api.types';
import { ApiService } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { formatScore } from '../core/format';
import { ViewState } from '../shared/view-state';

@Component({
  selector: 'app-repos',
  imports: [ViewState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Repos</h1>
    <p class="muted">{{ team() ? 'Repos on this team server that you can see.' : 'Repos this machine has captured prompts for.' }}</p>

    <app-view-state
      [loading]="repos.isLoading()"
      [error]="repos.error()"
      [empty]="!items().length"
      [emptyText]="team() ? teamEmpty : localEmpty"
    >
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Repo</th>
              <th scope="col">Initialized</th>
              <th scope="col" class="num">Prompts</th>
              <th scope="col" class="num">Average score <small>(lower is better)</small></th>
            </tr>
          </thead>
          <tbody>
            @for (r of items(); track r.repo) {
              <tr [class.current]="r.current" [attr.aria-current]="r.current ? 'true' : null">
                <th scope="row">
                  <code>{{ r.repo }}</code>
                  @if (r.current) {
                    <span class="tag tag-accent">current</span>
                  }
                </th>
                <td>{{ r.initialized ? 'Yes' : 'No' }}</td>
                <td class="num">{{ r.initialized ? r.prompts : '—' }}</td>
                <td class="num">{{ r.initialized ? fmt(r.averageScore) : '—' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </app-view-state>
  `,
})
export class ReposView {
  private readonly api = inject(ApiService);
  protected readonly team = inject(ConfigService).isTeam;
  protected readonly localEmpty = 'No repos yet. Run `askright init` in a repo to start.';
  protected readonly teamEmpty = 'No repos on this team server yet.';
  protected readonly repos = httpResource<Repos>(() => this.api.request('repos'));
  protected readonly items = computed(() => (this.repos.hasValue() ? this.repos.value().items : []));
  protected readonly fmt = formatScore;
}
