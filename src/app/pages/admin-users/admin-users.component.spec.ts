import { signal, computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AdminUsersComponent } from './admin-users.component';
import { UserService } from '../../core/services/user.service';
import { AuthService, UserRole } from '../../core/services/auth.service';
import { AppUser } from '../../core/models/user.model';

describe('AdminUsersComponent role labels', () => {
  const sampleUsers: AppUser[] = [
    {
      id: '11111111-1111-1111-1111-111111111111',
      email: 'admin@gmail.com',
      nombre: 'Laura',
      apellidos: 'Admin',
      rol: 'admin',
      telefono: '70000001',
      creado_en: '2026-01-10T10:00:00Z',
    },
    {
      id: '22222222-2222-2222-2222-222222222222',
      email: 'carlos@gmail.com',
      nombre: 'Carlos',
      apellidos: 'Perez',
      rol: 'cliente',
      telefono: '70000002',
      creado_en: '2026-01-11T10:00:00Z',
    },
  ];

  async function setupComponent() {
    const currentUser = signal<{ id: string } | null>({ id: 'admin-1' });
    const userRole = signal<UserRole | null>('admin');
    const isLoading = signal(false);
    const isLoggingOut = signal(false);
    const isAdmin = computed(() => currentUser() !== null && userRole() === 'admin');

    const userServiceMock = {
      getUsers: vi.fn().mockResolvedValue(sampleUsers),
      updateUserRole: vi.fn().mockResolvedValue(undefined),
      updateUser: vi.fn().mockResolvedValue(sampleUsers[1]),
      deleteUser: vi.fn().mockResolvedValue(true),
    };

    const authServiceMock = {
      currentUser,
      userRole,
      isLoading,
      isLoggingOut,
      isAdmin,
      verifyAdminSession: vi.fn().mockResolvedValue({
        authenticated: true,
        user: currentUser(),
        role: 'admin',
        isAdmin: true,
        error: null,
      }),
    };

    await TestBed.configureTestingModule({
      imports: [AdminUsersComponent],
      providers: [
        provideRouter([]),
        { provide: UserService, useValue: userServiceMock },
        { provide: AuthService, useValue: authServiceMock },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(AdminUsersComponent);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
    fixture.detectChanges();

    return { fixture, component: fixture.componentInstance, userServiceMock };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays cliente visually as Usuario and admin as Administrador in the table', async () => {
    const { fixture, component } = await setupComponent();
    const el: HTMLElement = fixture.nativeElement;

    expect(component.getRoleLabel('cliente')).toBe('Usuario');
    expect(component.getRoleLabel('admin')).toBe('Administrador');

    const tableText = el.querySelector('table')?.textContent || '';
    expect(tableText).toContain('Administrador');
    expect(tableText).toContain('Usuario');
    expect(tableText.toLowerCase()).not.toContain('cliente');
  });

  it('shows visual role labels in confirm dialog while preserving internal values in Supabase RPC', async () => {
    const { component, userServiceMock } = await setupComponent();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

    // Toggle admin -> cliente (visual label: Usuario, internal value: cliente)
    await component.toggleRole(sampleUsers[0]);
    expect(confirmSpy).toHaveBeenCalledWith('¿Cambiar el rol de Laura a Usuario?');
    expect(userServiceMock.updateUserRole).toHaveBeenCalledWith(sampleUsers[0].id, 'cliente');

    // Toggle cliente -> admin (visual label: Administrador, internal value: admin)
    await component.toggleRole(sampleUsers[1]);
    expect(confirmSpy).toHaveBeenCalledWith('¿Cambiar el rol de Carlos a Administrador?');
    expect(userServiceMock.updateUserRole).toHaveBeenCalledWith(sampleUsers[1].id, 'admin');
  });
});
