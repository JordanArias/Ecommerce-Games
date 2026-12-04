import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from '../services/auth.service';

/**
 * Guard de autenticación y autorización para el panel de inventario (`admin/products`).
 *
 * Verifica directamente contra Supabase:
 * 1. Que exista una sesión autenticada válida (sin confiar en señales locales ni Local Storage).
 * 2. Que el rol real en la tabla `usuarios` sea `'admin'` o `'cliente'`.
 *
 * Redirecciones:
 * - Sin sesión autenticada (o error de autenticación): redirige a `/login`.
 * - Con sesión autenticada, pero sin rol válido en `usuarios`: redirige a `/home`.
 */
export const inventoryGuard: CanActivateFn = async (): Promise<boolean | UrlTree> => {
  const authService = inject(AuthService);
  const router = inject(Router);

  try {
    const verification = await authService.verifyAdminSession();

    if (!verification.authenticated) {
      return router.createUrlTree(['/login']);
    }

    if (verification.role === 'admin' || verification.role === 'cliente') {
      return true;
    }

    return router.createUrlTree(['/home']);
  } catch (error) {
    console.error('Error en inventoryGuard al verificar autorización:', error);
    return router.createUrlTree(['/login']);
  }
};
