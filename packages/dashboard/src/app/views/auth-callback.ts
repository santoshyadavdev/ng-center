import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SignInError, TeamService } from '../core/team.service';
import { CodeText } from '../shared/view-state';

/**
 * /auth/callback (team mode): GitHub redirects here with `?code=&state=`. Checks the state, trades the
 * code for a session through the team server, then goes to the overview.
 */
@Component({
  selector: 'app-auth-callback',
  imports: [RouterLink, CodeText],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Signing in</h1>
    @if (error(); as e) {
      <div class="notice notice-error" role="alert"><app-code-text [text]="e" /></div>
      <a class="btn btn-primary" routerLink="/">Back to sign-in</a>
    } @else {
      <p class="notice notice-loading" role="status" aria-live="polite">Finishing sign-in with GitHub…</p>
    }
  `,
})
export class AuthCallbackView {
  private readonly team = inject(TeamService);
  private readonly router = inject(Router);
  protected readonly error = signal<string | null>(null);

  constructor() {
    // The shell re-creates this view once the session is set; by then there is nothing left to do.
    if (this.team.signedIn()) {
      void this.router.navigateByUrl('/', { replaceUrl: true });
      return;
    }
    const q = inject(ActivatedRoute).snapshot.queryParamMap;
    this.team
      .completeSignIn({
        code: q.get('code'),
        state: q.get('state'),
        error: q.get('error'),
        errorDescription: q.get('error_description'),
      })
      .then(
        () => this.router.navigateByUrl('/', { replaceUrl: true }),
        (err: unknown) => this.error.set(err instanceof SignInError ? err.message : 'Sign-in failed. Sign in again.'),
      );
  }
}
