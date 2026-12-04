import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { AppUser } from '../models/user.model';

/**
 * Servicio para la gestión de perfiles de usuario y administración de cuentas.
 */
@Injectable({
  providedIn: 'root'
})
export class UserService {
  private _supabase = inject(SupabaseService);

  /**
   * Obtiene la lista de todos los usuarios registrados.
   * @returns Promesa con array de AppUser.
   */
  public async getUsers(): Promise<AppUser[]> {
    const { data, error } = await this._supabase.client
      .from('usuarios')
      .select('*')
      .order('creado_en', { ascending: false });
    
    if (error) throw error;
    return data || [];
  }

  /**
   * Actualiza el rol de un usuario específico mediante la función RPC segura de Supabase.
   * @param userId ID del usuario.
   * @param newRole Nuevo rol ('admin' | 'cliente').
   */
  public async updateUserRole(userId: string, newRole: 'admin' | 'cliente'): Promise<void> {
    const { error } = await this._supabase.client.rpc(
      'admin_set_user_role',
      {
        target_user_id: userId,
        new_role: newRole
      }
    );

    if (error) throw error;
  }

  /**
   * Actualiza los datos generales de un usuario (excluyendo el rol, que solo se modifica vía RPC).
   * @param id ID del usuario.
   * @param updates Objeto con los campos de perfil a actualizar.
   */
  public async updateUser(id: string, updates: Partial<Omit<AppUser, 'rol'>>): Promise<AppUser> {
    const safeUpdates: Partial<AppUser> = { ...updates };
    delete safeUpdates.rol;

    const { data, error } = await this._supabase.client
      .from('usuarios')
      .update(safeUpdates)
      .eq('id', id)
      .select()
      .single();
      
    if (error) throw error;
    return data;
  }

  /**
   * Elimina un usuario de la base de datos de perfiles.
   * @param id ID del usuario.
   */
  public async deleteUser(id: string): Promise<boolean> {
    const { error } = await this._supabase.client
      .rpc('delete_user_admin', { target_user_id: id });
      
    if (error) throw error;
    return true;
  }
}
