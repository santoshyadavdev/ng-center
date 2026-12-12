import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ServerMeta } from '../api.types';
import { ApiService } from '../core/api.service';
import { SESSION_ENDED_MESSAGE, TeamService } from '../core/team.service';
import { ViewState } from '../shared/view-state';

/** Team mode, no session: explains sign-in and starts the GitHub web flow. */
@Component({
  selector: 'app-sign-in',
  imports: [ViewState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main id="main" class="auth-page" tabindex="-1">
      <p class="brand"><svg class="brand-logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#17181b"/><path d="M8.5 10.5l5 5.5-5 5.5" fill="none" stroke="#ecedef" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16.5 18.5l2.6 2.6 5.6-7.2" fill="none" stroke="#a3b1ff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span><span class="brand-mark">ask</span>right</span></p>
      <h1>Team dashboard</h1>
      @if (team.ended() === 'expired') {
        <p class="notice" role="status">{{ endedMessage }}</p>
      } @else if (team.ended() === 'signed-out') {
        <p class="notice" role="status">You are signed out.</p>
      }
      <p>Sign in with GitHub to see your team's prompt coaching for the repos you can access.</p>
      <app-view-state [loading]="meta.isLoading()" [error]="meta.error()" loadingText="Contacting the team server…">
        @if (meta.hasValue()) {
          @let m = meta.value();
          @if (m.orgs.length) {
            <p class="muted">
              You need to be a member of {{ m.orgs.length === 1 ? 'the GitHub organization' : 'one of the GitHub organizations' }}
              @for (org of m.orgs; track org; let last = $last) {<strong>{{ org }}</strong>@if (!last) {, }}.
            </p>
          }
          <button type="button" class="btn btn-primary btn-large" (click)="team.startSignIn(m)">Sign in with GitHub</button>
          <p class="muted small">
            GitHub asks you to grant <code>read:org</code> (to check your organization membership) and <code>repo</code>
            (to read the repos you pick and open pull requests for approved suggestions). The session lasts until you sign
            out or close this tab.
          </p>
        }
      </app-view-state>
    </main>
  `,
})
export class SignInView {
  private readonly api = inject(ApiService);
  protected readonly team = inject(TeamService);
  protected readonly meta = httpResource<ServerMeta>(() => this.api.v1Request('meta'));
  protected readonly endedMessage = SESSION_ENDED_MESSAGE;
}
