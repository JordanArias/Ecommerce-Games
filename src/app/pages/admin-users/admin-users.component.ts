import { Component, inject, signal, OnInit, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';

// Core
import { UserService } from '../../core/services/user.service';
import { AuthService } from '../../core/services/auth.service';
import { AppUser } from '../../core/models/user.model';
import { createClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';

/**
 * Componente administrativo para la gestión de usuarios.
 * Permite visualizar perfiles, cambiar roles, editar información y dar de alta nuevos usuarios.
 */
@Component({
  selector: 'app-admin-users',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, RouterLinkActive],
  templateUrl: './admin-users.component.html',
  styleUrl: './admin-users.component.css',
})
export class AdminUsersComponent implements OnInit {
  // --- Inyecciones ---
  private _userService = inject(UserService);
  private _authService = inject(AuthService);
  private _router = inject(Router);

  // --- Estado de Autorización y Datos ---
  /** Indica si el componente verificó activamente permisos reales de administrador */
  public isAuthorized = signal(false);
  /** Lista de perfiles de usuario registrados */
  public users = signal<AppUser[]>([]);
  /** Estado de carga general */
  public loading = signal(true);

  // --- Estado de Modal de Registro (Add User) ---
  public showAddModal = signal(false);
  public newEmail = signal('');
  public newPassword = signal('');
  public newNombre = signal('');
  public newApellidos = signal('');
  public addLoading = signal(false);
  public addError = signal<string | null>(null);

  // --- Estado de Modal de Edición (Edit User) ---
  public showEditModal = signal(false);
  public editUser = signal<AppUser | null>(null);
  public editNombre = signal('');
  public editApellidos = signal('');
  public editTelefono = signal('');

  // --- Ciclo de Vida ---
  constructor() {
    // Reaccionar si la sesión expira o el rol cambia mientras el panel está abierto
    effect(() => {
      const isLoading = this._authService.isLoading();
      const user = this._authService.currentUser();
      const role = this._authService.userRole();
      const loggingOut = this._authService.isLoggingOut();

      if (!this.isAuthorized() || isLoading || loggingOut) {
        return;
      }

      if (!user) {
        this._clearSensitiveState();
        void this._router.navigate(['/login']);
      } else if (role !== 'admin') {
        this._clearSensitiveState();
        void this._router.navigate(['/home']);
      }
    });
  }

  ngOnInit(): void {
    void this._initializeAdminData();
  }

  /**
   * Verifica permisos administrativos contra Supabase antes de cargar perfiles de usuario.
   * No asume autorización solo por haber llegado a la ruta.
   * @private
   */
  private async _initializeAdminData(): Promise<void> {
    this.loading.set(true);
    const hasAccess = await this._ensureAdminAccess();
    if (!hasAccess) {
      this.loading.set(false);
      return;
    }
    await this._loadUsers();
  }

  /**
   * Valida en Supabase que el usuario continúe autenticado y conserve el rol real `admin`.
   * Las políticas RLS de Supabase siguen siendo la barrera definitiva en el backend.
   * @private
   */
  private async _ensureAdminAccess(): Promise<boolean> {
    const verification = await this._authService.verifyAdminSession();

    if (!verification.authenticated) {
      this._clearSensitiveState();
      await this._router.navigate(['/login']);
      return false;
    }

    if (!verification.isAdmin) {
      this._clearSensitiveState();
      await this._router.navigate(['/home']);
      return false;
    }

    this.isAuthorized.set(true);
    return true;
  }

  /**
   * Limpia datos y modales sensibles si el usuario pierde autorización.
   * @private
   */
  private _clearSensitiveState(): void {
    this.isAuthorized.set(false);
    this.users.set([]);
    this.showAddModal.set(false);
    this.showEditModal.set(false);
    this.editUser.set(null);
  }

  /**
   * Carga la lista completa de usuarios desde el servicio.
   * @private
   */
  private async _loadUsers(): Promise<void> {
    try {
      this.loading.set(true);
      const data = await this._userService.getUsers();
      this.users.set(data);
    } catch (error) {
      console.error('Error al cargar usuarios:', error);
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Devuelve la etiqueta visual del rol sin alterar los valores internos almacenados en Supabase.
   * @param role Rol interno ('admin' | 'cliente').
   */
  public getRoleLabel(role: AppUser['rol']): string {
    return role === 'admin' ? 'Administrador' : 'Usuario';
  }

  /**
   * Alterna el rol de un usuario entre 'admin' y 'cliente'.
   * @param user Perfil del usuario a modificar.
   */
  public async toggleRole(user: AppUser): Promise<void> {
    if (!(await this._ensureAdminAccess())) return;

    const newRole: AppUser['rol'] = user.rol === 'admin' ? 'cliente' : 'admin';
    const newRoleLabel = this.getRoleLabel(newRole);
    if (confirm(`¿Cambiar el rol de ${user.nombre} a ${newRoleLabel}?`)) {
      try {
        await this._userService.updateUserRole(user.id, newRole);
        await this._loadUsers();
      } catch (error: any) {
        console.error('Error al actualizar rol:', error);
        alert('Error al actualizar el rol del usuario: ' + (error.message || JSON.stringify(error)));
      }
    }
  }

  // --- Gestión de Nuevo Usuario ---

  public openAddModal(): void {
    if (!this.isAuthorized()) return;
    this.newEmail.set('');
    this.newPassword.set('');
    this.newNombre.set('');
    this.newApellidos.set('');
    this.addError.set(null);
    this.showAddModal.set(true);
  }

  public closeAddModal(): void {
    this.showAddModal.set(false);
  }

  /**
   * Registra un nuevo usuario directamente desde el panel administrativo.
   */
  public async createUser(): Promise<void> {
    if (!(await this._ensureAdminAccess())) return;

    try {
      this.addLoading.set(true);
      this.addError.set(null);

      const emailValue = this.newEmail().trim().toLowerCase();
      if (!emailValue.endsWith('@gmail.com')) {
        throw new Error('Solo se permiten registrar cuentas de @gmail.com');
      }

      const passValue = this.newPassword();
      if (passValue.length < 6) {
        throw new Error('La contraseña debe tener al menos 6 caracteres');
      }

      // Usamos un cliente temporal sin persistencia para crear el usuario
      // Esto evita que el administrador actual cierre su sesión accidentalmente
      const tempClient = createClient(environment.supabaseUrl, environment.supabaseKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        }
      });

      const { error } = await tempClient.auth.signUp({
        email: this.newEmail(),
        password: this.newPassword(),
        options: {
          data: {
            nombre: this.newNombre(),
            apellidos: this.newApellidos()
          }
        }
      });

      if (error) throw error;

      this.closeAddModal();
      // Espera un segundo para que el trigger de BD procese el nuevo registro
      setTimeout(() => {
        if (this.isAuthorized()) {
          void this._loadUsers();
        }
      }, 1000);
    } catch (error: any) {
      this.addError.set(error.message || 'Error al crear el usuario');
    } finally {
      this.addLoading.set(false);
    }
  }

  // --- Gestión de Edición de Perfil ---

  public openEditModal(user: AppUser): void {
    if (!this.isAuthorized()) return;
    this.editUser.set(user);
    this.editNombre.set(user.nombre);
    this.editApellidos.set(user.apellidos);
    this.editTelefono.set(user.telefono || '');
    this.showEditModal.set(true);
  }

  public closeEditModal(): void {
    this.showEditModal.set(false);
  }

  /**
   * Guarda los cambios en el perfil del usuario editado.
   */
  public async saveUser(): Promise<void> {
    const user = this.editUser();
    if (!user) return;
    if (!(await this._ensureAdminAccess())) return;

    try {
      await this._userService.updateUser(user.id, {
        nombre: this.editNombre(),
        apellidos: this.editApellidos(),
        telefono: this.editTelefono() || null
      });
      this.closeEditModal();
      await this._loadUsers();
    } catch (error: any) {
      console.error('Error al actualizar usuario:', error);
      alert('Error al actualizar los datos del usuario: ' + (error.message || JSON.stringify(error)));
    }
  }

  // --- Gestión de Eliminación ---

  /**
   * Elimina un perfil de usuario (solo datos de tabla perfiles).
   */
  public async deleteUser(user: AppUser): Promise<void> {
    if (!(await this._ensureAdminAccess())) return;

    if (confirm(`¿Eliminar perfil de ${user.nombre} ${user.apellidos}? Esta acción no se puede deshacer.`)) {
      try {
        await this._userService.deleteUser(user.id);
        await this._loadUsers();
      } catch (error: any) {
        console.error('Error al eliminar usuario:', error);
        alert('Error al eliminar el usuario: ' + (error.message || JSON.stringify(error)));
      }
    }
  }
}
