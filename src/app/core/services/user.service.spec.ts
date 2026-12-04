import { TestBed } from '@angular/core/testing';
import { UserService } from './user.service';
import { SupabaseService } from './supabase.service';

describe('UserService', () => {
  let rpcMock: ReturnType<typeof vi.fn>;
  let updateMock: ReturnType<typeof vi.fn>;
  let fromMock: ReturnType<typeof vi.fn>;

  function setupService() {
    rpcMock = vi.fn().mockResolvedValue({ error: null });
    updateMock = vi.fn(() => ({
      eq: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn().mockResolvedValue({ data: { id: 'u1', nombre: 'Test' }, error: null }),
        })),
      })),
    }));
    fromMock = vi.fn(() => ({
      update: updateMock,
    }));

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: {
              rpc: rpcMock,
              from: fromMock,
            },
          },
        },
      ],
    });

    return TestBed.inject(UserService);
  }

  it('updates user role exclusively through admin_set_user_role RPC', async () => {
    const service = setupService();

    await service.updateUserRole('user-123', 'admin');

    expect(rpcMock).toHaveBeenCalledWith('admin_set_user_role', {
      target_user_id: 'user-123',
      new_role: 'admin',
    });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('throws when admin_set_user_role RPC returns an error', async () => {
    const service = setupService();
    const rpcError = { message: 'Only admins can change roles' };
    rpcMock.mockResolvedValue({ error: rpcError });

    await expect(service.updateUserRole('user-123', 'cliente')).rejects.toEqual(rpcError);
  });

  it('strips rol from updateUser payload to prevent direct role updates', async () => {
    const service = setupService();

    await service.updateUser('u1', { nombre: 'Ana', rol: 'admin' } as never);

    expect(updateMock).toHaveBeenCalledWith({ nombre: 'Ana' });
  });
});
