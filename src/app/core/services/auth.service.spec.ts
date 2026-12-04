import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

describe('AuthService', () => {
  let authCallback: ((event: string, session: unknown) => void) | null = null;
  let getSessionMock: ReturnType<typeof vi.fn>;
  let getUserMock: ReturnType<typeof vi.fn>;
  let signInWithPasswordMock: ReturnType<typeof vi.fn>;
  let signOutMock: ReturnType<typeof vi.fn>;
  let maybeSingleMock: ReturnType<typeof vi.fn>;
  let router: Router;

  function setupService() {
    authCallback = null;
    getSessionMock = vi.fn().mockResolvedValue({ data: { session: null }, error: null });
    getUserMock = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    signInWithPasswordMock = vi.fn();
    signOutMock = vi.fn().mockResolvedValue({ error: null });
    maybeSingleMock = vi.fn().mockResolvedValue({ data: null, error: null });

    const mockSupabase = {
      client: {
        auth: {
          getSession: getSessionMock,
          getUser: getUserMock,
          signInWithPassword: signInWithPasswordMock,
          signOut: signOutMock,
          onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
            authCallback = cb;
            return { data: { subscription: { unsubscribe: vi.fn() } } };
          }),
        },
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: maybeSingleMock,
            })),
          })),
        })),
      },
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SupabaseService, useValue: mockSupabase },
      ],
    });

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    return TestBed.inject(AuthService);
  }

  it('denies access when there is no active session', async () => {
    const service = setupService();
    const result = await service.verifyAdminSession();

    expect(result.authenticated).toBe(false);
    expect(result.isAdmin).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.userRole()).toBeNull();
  });

  it('never trusts user_metadata.rol when usuarios table says cliente', async () => {
    const service = setupService();
    const fakeUser = {
      id: 'user-cliente-1',
      email: 'cliente@example.com',
      user_metadata: { rol: 'admin', role: 'admin' },
    };

    getSessionMock.mockResolvedValue({
      data: { session: { user: fakeUser } },
      error: null,
    });
    getUserMock.mockResolvedValue({
      data: { user: fakeUser },
      error: null,
    });
    maybeSingleMock.mockResolvedValue({
      data: { rol: 'cliente' },
      error: null,
    });

    const result = await service.verifyAdminSession();

    expect(result.authenticated).toBe(true);
    expect(result.role).toBe('cliente');
    expect(result.isAdmin).toBe(false);
    expect(service.userRole()).toBe('cliente');
    expect(service.isAdmin()).toBe(false);
  });

  it('grants admin access only when Supabase session and usuarios.rol === admin are valid', async () => {
    const service = setupService();
    const adminUser = {
      id: 'user-admin-1',
      email: 'admin@example.com',
      user_metadata: {},
    };

    getSessionMock.mockResolvedValue({
      data: { session: { user: adminUser } },
      error: null,
    });
    getUserMock.mockResolvedValue({
      data: { user: adminUser },
      error: null,
    });
    maybeSingleMock.mockResolvedValue({
      data: { rol: 'admin' },
      error: null,
    });

    const result = await service.verifyAdminSession();

    expect(result.authenticated).toBe(true);
    expect(result.role).toBe('admin');
    expect(result.isAdmin).toBe(true);
    expect(service.userRole()).toBe('admin');
    expect(service.isAdmin()).toBe(true);
  });

  it('does not default to admin when querying usuarios table fails', async () => {
    const service = setupService();
    const user = { id: 'user-err-1', email: 'test@example.com' };

    getSessionMock.mockResolvedValue({
      data: { session: { user } },
      error: null,
    });
    getUserMock.mockResolvedValue({
      data: { user },
      error: null,
    });
    maybeSingleMock.mockResolvedValue({
      data: null,
      error: { message: 'RLS denied' },
    });

    const result = await service.verifyAdminSession();

    expect(result.authenticated).toBe(true);
    expect(result.isAdmin).toBe(false);
    expect(result.role).toBeNull();
    expect(result.error).toBeTruthy();
    expect(service.userRole()).toBeNull();
  });

  it('rejects tampered local sessions when getUser() fails server validation', async () => {
    const service = setupService();
    const tamperedUser = { id: 'forged-user', email: 'forged@example.com' };

    getSessionMock.mockResolvedValue({
      data: { session: { user: tamperedUser } },
      error: null,
    });
    getUserMock.mockResolvedValue({
      data: { user: null },
      error: { message: 'Invalid JWT' },
    });

    const result = await service.verifyAdminSession();

    expect(result.authenticated).toBe(false);
    expect(result.isAdmin).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.userRole()).toBeNull();
  });

  it('clears both currentUser and userRole on logout', async () => {
    const service = setupService();
    const adminUser = { id: 'user-admin-1', email: 'admin@example.com' };

    getSessionMock.mockResolvedValue({
      data: { session: { user: adminUser } },
      error: null,
    });
    getUserMock.mockResolvedValue({
      data: { user: adminUser },
      error: null,
    });
    maybeSingleMock.mockResolvedValue({
      data: { rol: 'admin' },
      error: null,
    });

    await service.verifyAdminSession();
    expect(service.userRole()).toBe('admin');

    await service.logout();

    expect(service.currentUser()).toBeNull();
    expect(service.userRole()).toBeNull();
    expect(service.isAdmin()).toBe(false);
    expect(router.navigate).toHaveBeenCalledWith(['/home']);
  });

  it('clears userRole when SIGNED_OUT auth event arrives', async () => {
    const service = setupService();
    const adminUser = { id: 'user-admin-1', email: 'admin@example.com' };

    getSessionMock.mockResolvedValue({
      data: { session: { user: adminUser } },
      error: null,
    });
    getUserMock.mockResolvedValue({
      data: { user: adminUser },
      error: null,
    });
    maybeSingleMock.mockResolvedValue({
      data: { rol: 'admin' },
      error: null,
    });

    await service.verifyAdminSession();
    expect(service.userRole()).toBe('admin');

    authCallback?.('SIGNED_OUT', null);

    expect(service.currentUser()).toBeNull();
    expect(service.userRole()).toBeNull();
  });
});
