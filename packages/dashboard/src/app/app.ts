import { DOCUMENT, Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { NAV } from './app.routes';
import { ConfigService } from './core/config.service';
import { CALLBACK_PATH, TeamService } from './core/team.service';
import { ViewState } from './shared/view-state';
import { SignInView } from './views/sign-in';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ViewState, SignInView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly settings = inject(ConfigService);
  protected readonly team = inject(TeamService);
  protected readonly nav = NAV;

  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly doc = inject(DOCUMENT);

  /** The current path without query, starting from the browser location before the first navigation ends. */
  private readonly path = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.location.path()),
    ),
    { initialValue: this.location.path() },
  );
  /** Team mode, signed out: the GitHub callback route renders instead of the sign-in page. */
  protected readonly onCallback = computed(() => this.path().split(/[?#]/)[0].replace(/^\/+/, '') === CALLBACK_PATH);

  protected readonly repoItems = computed(() => (this.team.repos.hasValue() ? this.team.repos.value().items : []));
  protected readonly noReposText = computed(() => {
    const server = this.settings.config()?.apiBase.replace(/\/+$/, '') || this.doc.location.origin;
    return (
      'No repos on this team server yet. Each developer starts syncing from their clone of the repo with ' +
      `\`askright init --team ${server}\`, then signs in with \`askright login\`.`
    );
  });
}
