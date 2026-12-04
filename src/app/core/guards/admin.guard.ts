import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from '../services/auth.service';

/**
 * Guard de autenticación y autorización para rutas administrativas (AdminGuard).
 *
 * Verifica directamente contra Supabase:
 * 1. Que exista una sesión autenticada válida (sin confiar en señales locales ni caché del navegador).
 * 2. Que el rol real en la tabla `usuarios` sea estrictamente `'admin'`.
 *
 * Redirecciones:
 * - Sin sesión autenticada (o error de autenticación): redirige a `/login`.
 * - Con sesión autenticada, pero rol distinto de `'admin'` (por ejemplo `'cliente'` o error al leer perfil):
 *   redirige a `/home`.
 */
export const adminGuard: CanActivateFn = async (): Promise<boolean | UrlTree> => {
  const authService = inject(AuthService);
  const router = inject(Router);

  try {
    const verification = await authService.verifyAdminSession();

    if (!verification.authenticated) {
      return router.createUrlTree(['/login']);
    }

    if (verification.isAdmin) {
      return true;
    }

    // Usuario autenticado sin permisos de administrador (ej. 'cliente' o error de perfil)
    return router.createUrlTree(['/home']);
  } catch (error) {
    console.error('Error en AdminGuard al verificar autorización:', error);
    return router.createUrlTree(['/login']);
  }
};
