import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { adminGuard } from './admin.guard';
import { AuthService, AuthVerificationResult } from '../services/auth.service';

describe('adminGuard', () => {
  let verifyAdminSessionMock: ReturnType<typeof vi.fn>;
  let router: Router;

  const mockRoute = {} as ActivatedRouteSnapshot;
  const mockState = { url: '/admin/products' } as RouterStateSnapshot;

  function setupGuard(result: AuthVerificationResult | Error) {
    verifyAdminSessionMock =
      result instanceof Error
        ? vi.fn().mockRejectedValue(result)
        : vi.fn().mockResolvedValue(result);

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { verifyAdminSession: verifyAdminSessionMock },
        },
      ],
    });

    router = TestBed.inject(Router);
  }

  it('redirects unauthenticated visitors to /login', async () => {
    setupGuard({
      authenticated: false,
      user: null,
      role: null,
      isAdmin: false,
      error: null,
    });

    const outcome = await TestBed.runInInjectionContext(() =>
      adminGuard(mockRoute, mockState)
    );

    expect(outcome instanceof UrlTree).toBe(true);
    expect(router.serializeUrl(outcome as UrlTree)).toBe('/login');
  });

  it('redirects authenticated cliente users to /home', async () => {
    setupGuard({
      authenticated: true,
      user: { id: 'client-1' } as never,
      role: 'cliente',
      isAdmin: false,
      error: null,
    });

    const outcome = await TestBed.runInInjectionContext(() =>
      adminGuard(mockRoute, mockState)
    );

    expect(outcome instanceof UrlTree).toBe(true);
    expect(router.serializeUrl(outcome as UrlTree)).toBe('/home');
  });

  it('redirects authenticated users with profile error to /home (never grants admin)', async () => {
    setupGuard({
      authenticated: true,
      user: { id: 'user-err' } as never,
      role: null,
      isAdmin: false,
      error: 'Error querying usuarios',
    });

    const outcome = await TestBed.runInInjectionContext(() =>
      adminGuard(mockRoute, mockState)
    );

    expect(outcome instanceof UrlTree).toBe(true);
    expect(router.serializeUrl(outcome as UrlTree)).toBe('/home');
  });

  it('allows access exclusively when user is verified as admin', async () => {
    setupGuard({
      authenticated: true,
      user: { id: 'admin-1' } as never,
      role: 'admin',
      isAdmin: true,
      error: null,
    });

    const outcome = await TestBed.runInInjectionContext(() =>
      adminGuard(mockRoute, mockState)
    );

    expect(outcome).toBe(true);
  });

  it('redirects to /login on unexpected verification errors', async () => {
    setupGuard(new Error('Network failure'));

    const outcome = await TestBed.runInInjectionContext(() =>
      adminGuard(mockRoute, mockState)
    );

    expect(outcome instanceof UrlTree).toBe(true);
    expect(router.serializeUrl(outcome as UrlTree)).toBe('/login');
  });
});
