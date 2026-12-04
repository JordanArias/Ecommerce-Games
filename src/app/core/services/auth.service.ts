import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { User } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';

/**
 * Roles válidos reconocidos por la aplicación desde la tabla `usuarios`.
 */
export type UserRole = 'admin' | 'cliente';

/**
 * Resultado de la verificación directa de sesión y permisos administrativos contra Supabase.
 */
export interface AuthVerificationResult {
  authenticated: boolean;
  user: User | null;
  role: UserRole | null;
  isAdmin: boolean;
  error: string | null;
}

/**
 * Servicio encargado de la gestión de autenticación y autorización de usuarios.
 * Sincroniza la sesión real de Supabase con el rol almacenado en la tabla `usuarios`,
 * evitando confiar en `user_metadata`, señales locales o almacenamiento del navegador.
 */
@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private _supabase = inject(SupabaseService);
  private _router = inject(Router);

  /**
   * Signal que mantiene el usuario actual autenticado y verificado.
   */
  public currentUser = signal<User | null>(null);

  /**
   * Signal que mantiene el rol real del usuario obtenido desde la tabla `usuarios`.
   */
  public userRole = signal<UserRole | null>(null);

  /**
   * Signal que indica si el servicio está inicializando o cargando el estado de autenticación.
   */
  public isLoading = signal<boolean>(true);

  /**
   * Signal que expone el último error ocurrido durante la validación de sesión o perfil.
   */
  public authError = signal<string | null>(null);

  /**
   * Signal interno/público para distinguir cierres de sesión explícitos de expiraciones pasivas.
   */
  public isLoggingOut = signal<boolean>(false);

  /**
   * Signal computado de conveniencia para la UI (no sustituye la verificación contra Supabase).
   */
  public isAdmin = computed(
    () => this.currentUser() !== null && this.userRole() === 'admin'
  );

  /**
   * Signal computado que indica si el usuario autenticado puede gestionar el panel de inventario
   * (crear y editar productos y categorías). La eliminación sigue restringida solo a `admin`.
   */
  public canManageProducts = computed(
    () =>
      this.currentUser() !== null &&
      (this.userRole() === 'admin' || this.userRole() === 'cliente')
  );

  /**
   * Promesa única de inicialización para evitar condiciones de carrera al arrancar la app.
   */
  private readonly _initPromise: Promise<void>;

  /**
   * Contador de época de sesión que se incrementa únicamente ante cierre de sesión
   * o cambio de identidad de usuario, descartando respuestas asíncronas de sesiones previas
   * sin invalidar verificaciones en curso durante un refresco normal de token (TOKEN_REFRESHED).
   */
  private _sessionEpoch = 0;

  /**
   * Promesa en curso para deduplicar verificaciones concurrentes simultáneas.
   */
  private _pendingVerification: Promise<AuthVerificationResult> | null = null;

  constructor() {
    this._initPromise = this._initializeAuth();
  }

  /**
   * Espera a que termine la inicialización inicial del estado de autenticación.
   */
  public async waitForInitialization(): Promise<void> {
    await this._initPromise;
  }

  /**
   * Inicializa el estado de autenticación validando la sesión con el servidor de Supabase
   * y suscribiéndose a cambios futuros en el estado de sesión.
   * @private
   */
  private async _initializeAuth(): Promise<void> {
    this.isLoading.set(true);
    this.authError.set(null);

    try {
      // Escuchar cambios posteriores en la sesión (login, logout, refresh, revocación)
      this._supabase.client.auth.onAuthStateChange((event, session) => {
        // La sesión inicial se valida explícitamente más abajo con el servidor (getUser)
        if (event === 'INITIAL_SESSION') {
          return;
        }

        if (event === 'SIGNED_OUT' || !session?.user) {
          this._sessionEpoch++;
          this._clearLocalAuthState();
          return;
        }

        const previousUserId = this.currentUser()?.id ?? null;
        const userChanged = previousUserId !== null && previousUserId !== session.user.id;

        if (userChanged) {
          this._sessionEpoch++;
          this.userRole.set(null);
        }

        const epoch = this._sessionEpoch;
        this.currentUser.set(session.user);

        // Diferir la consulta a Supabase fuera del callback síncrono de onAuthStateChange
        // para evitar bloqueos internos del cliente de autenticación de Supabase.
        queueMicrotask(() => {
          void this._syncRoleForUser(session.user.id, epoch);
        });
      });

      // Validación inicial segura contra Supabase (espera tanto sesión como rol)
      await this._runServerVerification();
    } catch (error) {
      console.error('Error durante la inicialización de autenticación:', error);
      this._clearLocalAuthState();
      this.authError.set('No se pudo inicializar la sesión de autenticación.');
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Verifica directamente contra Supabase que exista una sesión autenticada válida
   * y obtiene el rol real del usuario desde la tabla `usuarios`.
   *
   * Este método NO confía en señales locales, caché del navegador ni `user_metadata`.
   * Es seguro frente a condiciones de carrera durante el arranque o cierre de sesión.
   */
  public async verifyAdminSession(): Promise<AuthVerificationResult> {
    try {
      await this._initPromise;
    } catch {
      // Si la inicialización inicial falló, intentamos igualmente una verificación limpia
    }

    if (this.isLoggingOut()) {
      return this._unauthenticatedResult(null);
    }

    if (this._pendingVerification) {
      return this._pendingVerification;
    }

    const verificationPromise = this._runServerVerification().finally(() => {
      if (this._pendingVerification === verificationPromise) {
        this._pendingVerification = null;
      }
    });

    this._pendingVerification = verificationPromise;
    return verificationPromise;
  }

  /**
   * Ejecuta la validación completa contra Supabase:
   * 1. Comprueba la existencia de una sesión activa (`getSession`).
   * 2. Valida el token y el usuario directamente con el servidor de Auth (`getUser`).
   * 3. Consulta el rol real en la tabla `usuarios` (nunca `user_metadata`).
   * @private
   */
  private async _runServerVerification(): Promise<AuthVerificationResult> {
    const epoch = this._sessionEpoch;

    try {
      // 1. Verificar si existe una sesión activa
      const { data: sessionData, error: sessionError } =
        await this._supabase.client.auth.getSession();

      if (this._isStale(epoch)) {
        return this._unauthenticatedResult(null);
      }

      if (sessionError || !sessionData.session) {
        this._clearLocalAuthState();
        if (sessionError) {
          console.error('Error al verificar sesión de Supabase:', sessionError);
          this.authError.set('Error al verificar la sesión activa.');
        }
        return this._unauthenticatedResult(
          sessionError ? 'Error al verificar la sesión activa.' : null
        );
      }

      // 2. Validar el token con el servidor de Supabase Auth (evita sesiones manipuladas en localStorage)
      const { data: userData, error: userError } =
        await this._supabase.client.auth.getUser();

      if (this._isStale(epoch)) {
        return this._unauthenticatedResult(null);
      }

      if (userError || !userData.user) {
        console.error('Sesión inválida o expirada al validar usuario:', userError);
        this._clearLocalAuthState();
        const errorMessage = 'La sesión no es válida o ha expirado.';
        this.authError.set(errorMessage);
        return this._unauthenticatedResult(errorMessage);
      }

      const verifiedUser = userData.user;

      // 3. Consultar el rol real desde la tabla `usuarios` (nunca confiar en user_metadata)
      const { role, error: roleError } = await this._fetchUserRoleFromDb(
        verifiedUser.id
      );

      if (this._isStale(epoch)) {
        return this._unauthenticatedResult(null);
      }

      this.currentUser.set(verifiedUser);
      // Nunca otorgar 'admin' por defecto si la consulta falla o el rol no es válido
      this.userRole.set(role);
      this.authError.set(roleError);

      return {
        authenticated: true,
        user: verifiedUser,
        role,
        isAdmin: role === 'admin',
        error: roleError,
      };
    } catch (error) {
      console.error('Error inesperado al verificar permisos de administrador:', error);
      if (!this._isStale(epoch)) {
        this._clearLocalAuthState();
        this.authError.set('Error al verificar los permisos del usuario.');
      }
      return this._unauthenticatedResult('Error al verificar los permisos del usuario.');
    }
  }

  /**
   * Sincroniza el rol del usuario en las señales locales tras un cambio de estado de sesión.
   * @private
   */
  private async _syncRoleForUser(userId: string, epoch: number): Promise<void> {
    const { role, error } = await this._fetchUserRoleFromDb(userId);

    // Descartar respuesta si ocurrió cierre de sesión o cambio de usuario
    if (this._isStale(epoch)) {
      return;
    }

    this.userRole.set(role);
    this.authError.set(error);
  }

  /**
   * Consulta el rol real del usuario exclusivamente desde la tabla `usuarios` en Supabase.
   * Nunca lee `user_metadata` ni asigna permisos administrativos por defecto ante errores.
   * @private
   */
  private async _fetchUserRoleFromDb(
    userId: string
  ): Promise<{ role: UserRole | null; error: string | null }> {
    try {
      const { data, error } = await this._supabase.client
        .from('usuarios')
        .select('rol')
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        console.error('Error consultando el perfil de usuario:', error);
        return {
          role: null,
          error: 'No se pudo obtener el perfil de permisos del usuario.',
        };
      }

      if (!data || typeof data.rol !== 'string') {
        console.warn('Perfil de usuario sin registro o sin rol válido en tabla usuarios.');
        return {
          role: null,
          error: 'El usuario no tiene un perfil de rol asignado.',
        };
      }

      const normalizedRole = data.rol.trim();
      if (normalizedRole === 'admin') {
        return { role: 'admin', error: null };
      }
      if (normalizedRole === 'cliente') {
        return { role: 'cliente', error: null };
      }

      console.warn('Rol desconocido encontrado en tabla usuarios:', normalizedRole);
      return {
        role: null,
        error: 'El rol del usuario no es válido.',
      };
    } catch (error) {
      console.error('Excepción consultando rol en tabla usuarios:', error);
      return {
        role: null,
        error: 'Error de conexión al validar el rol del usuario.',
      };
    }
  }

  /**
   * Inicia sesión con correo y contraseña, sincroniza el rol real desde la tabla `usuarios`
   * y redirige según el rol verificado.
   * @param email Correo electrónico del usuario.
   * @param password Contraseña del usuario.
   * @returns Promesa con el resultado de la autenticación.
   */
  public async login(email: string, password: string) {
    this.authError.set(null);

    const { data, error } = await this._supabase.client.auth.signInWithPassword({
      email,
      password,
    });

    if (error) throw error;

    const epoch = ++this._sessionEpoch;
    this.currentUser.set(data.user);
    this.userRole.set(null);

    // Obtener el rol real desde la tabla `usuarios` antes de redirigir (sin confiar en user_metadata)
    const { role, error: roleError } = await this._fetchUserRoleFromDb(
      data.user.id
    );

    if (!this._isStale(epoch)) {
      this.userRole.set(role);
      this.authError.set(roleError);
    }

    this._redirectBasedOnRole(role);

    return data;
  }

  /**
   * Cierra la sesión del usuario actual y limpia inmediatamente el estado de sesión y rol.
   */
  public async logout(): Promise<void> {
    this.isLoggingOut.set(true);
    this._sessionEpoch++;
    this._pendingVerification = null;
    this.authError.set(null);

    let signOutError: unknown = null;

    try {
      const { error } = await this._supabase.client.auth.signOut();
      if (error) {
        signOutError = error;
        console.error('Error al cerrar sesión:', error);
        this.authError.set('Error al cerrar sesión.');
      }
    } finally {
      // Garantizar siempre la limpieza local de usuario y rol
      this.currentUser.set(null);
      this.userRole.set(null);
      await this._router.navigate(['/home']);
      this.isLoggingOut.set(false);
    }

    if (signOutError) {
      throw signOutError;
    }
  }

  /**
   * Limpia las señales locales de autenticación y rol.
   * @private
   */
  private _clearLocalAuthState(): void {
    this.currentUser.set(null);
    this.userRole.set(null);
  }

  /**
   * Indica si una operación asíncrona quedó obsoleta por un cambio posterior de estado o logout.
   * @private
   */
  private _isStale(epoch: number): boolean {
    return epoch !== this._sessionEpoch || this.isLoggingOut();
  }

  /**
   * Construye un resultado estándar de usuario no autenticado.
   * @private
   */
  private _unauthenticatedResult(error: string | null): AuthVerificationResult {
    return {
      authenticated: false,
      user: null,
      role: null,
      isAdmin: false,
      error,
    };
  }

  /**
   * Redirige al usuario a la página correspondiente según su rol verificado.
   * @param rol Rol real del usuario ('admin', 'cliente' o null).
   * @private
   */
  private _redirectBasedOnRole(rol: UserRole | null): void {
    if (rol === 'admin') {
      void this._router.navigate(['/admin/products']);
    } else {
      void this._router.navigate(['/home']);
    }
  }
}
