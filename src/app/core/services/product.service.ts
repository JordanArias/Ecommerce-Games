import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { Product, ProductVariant } from '../models/product.model';

const SHORT_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const SHORT_ID_LENGTH = 5;
const RECENT_GENERATED_KEYS_LIMIT = 500;
const recentGeneratedStorageKeys = new Set<string>();

/**
 * Motivo por el cual una URL no corresponde a una ruta eliminable del bucket del proyecto.
 */
export type StoragePathInvalidReason =
  | 'empty'
  | 'external_url'
  | 'other_bucket'
  | 'invalid_path';

/**
 * Resultado de la extracción y validación de la ruta de un archivo en Supabase Storage.
 */
export type StoragePathExtractionResult =
  | { valid: true; filePath: string }
  | { valid: false; reason: StoragePathInvalidReason; message: string };

/**
 * Estado diferenciado de una operación de eliminación en Supabase Storage.
 */
export type DeleteImageStatus =
  | 'deleted'
  | 'not_found'
  | 'invalid_path'
  | 'permission_denied'
  | 'storage_error';

/**
 * Resultado estructurado de `ProductService.deleteProductImage()`.
 */
export interface DeleteImageResult {
  success: boolean;
  status: DeleteImageStatus;
  filePath: string | null;
  message: string;
  reason?: StoragePathInvalidReason;
  error?: unknown;
}

/**
 * Genera un identificador único corto de 5 caracteres alfanuméricos en minúscula (`a-z0-9`).
 */
function generateShortUniqueId(length = SHORT_ID_LENGTH): string {
  const alphabetLength = SHORT_ID_ALPHABET.length;
  let id = '';

  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const maxValidByte = Math.floor(256 / alphabetLength) * alphabetLength;
    const bytes = new Uint8Array(length * 2);

    while (id.length < length) {
      globalThis.crypto.getRandomValues(bytes);
      for (let i = 0; i < bytes.length && id.length < length; i++) {
        if (bytes[i] < maxValidByte) {
          id += SHORT_ID_ALPHABET[bytes[i] % alphabetLength];
        }
      }
    }

    return id;
  }

  for (let i = 0; i < length; i++) {
    id += SHORT_ID_ALPHABET[Math.floor(Math.random() * alphabetLength)];
  }
  return id;
}

/**
 * Normaliza un nombre de archivo para que sea una clave válida, corta y única en Supabase Storage.
 * - Elimina tildes y diacríticos.
 * - Convierte a minúsculas.
 * - Reemplaza espacios por guiones.
 * - Conserva únicamente letras ASCII, números, guiones, guiones bajos y la extensión original.
 * - Antepone un identificador único de 5 caracteres alfanuméricos (p. ej. `a8k2p-zapatilla-running.png`).
 *
 * @param originalName Nombre original del archivo (p. ej. `file.name`).
 * @returns Clave normalizada y única lista para Supabase Storage.
 */
export function normalizeStorageFileName(originalName: string): string {
  const rawName = (originalName || '').trim().split(/[\\/]/).pop() ?? '';
  const lastDotIndex = rawName.lastIndexOf('.');
  const hasExtension = lastDotIndex > 0 && lastDotIndex < rawName.length - 1;

  const rawBaseName = hasExtension ? rawName.slice(0, lastDotIndex) : rawName;
  const rawExtension = hasExtension ? rawName.slice(lastDotIndex + 1) : '';

  const normalizedBaseName = rawBaseName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');

  const safeBaseName = normalizedBaseName || 'imagen';

  const normalizedExtension = rawExtension
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  const normalizedSuffix = normalizedExtension
    ? `${safeBaseName}.${normalizedExtension}`
    : safeBaseName;

  let candidate = '';
  for (let attempt = 0; attempt < 20; attempt++) {
    candidate = `${generateShortUniqueId()}-${normalizedSuffix}`;
    if (!recentGeneratedStorageKeys.has(candidate)) {
      break;
    }
  }

  if (recentGeneratedStorageKeys.size >= RECENT_GENERATED_KEYS_LIMIT) {
    const oldestKey = recentGeneratedStorageKeys.values().next().value;
    if (oldestKey) {
      recentGeneratedStorageKeys.delete(oldestKey);
    }
  }
  recentGeneratedStorageKeys.add(candidate);

  return candidate;
}

/**
 * Servicio para la gestión de productos y variantes.
 * Centraliza todas las operaciones CRUD y consultas relacionadas con productos.
 */
@Injectable({
  providedIn: 'root'
})
export class ProductService {
  private readonly _storageBucket = 'games_imagenes';
  private _supabase = inject(SupabaseService);

  /**
   * Obtiene todos los productos activos de la base de datos.
   * @returns Promesa con el array de productos.
   */
  public async getProducts(): Promise<Product[]> {
    const { data, error } = await this._supabase.client
      .from('productos')
      .select('*, categorias(nombre)')
      .eq('estado', 'activo')
      .order('creado_en', { ascending: false });

    if (error) throw error;
    return data || [];
  }

  /**
   * Obtiene todos los productos sin filtrar por estado.
   * Útil para paneles de administración.
   */
  public async getAllProducts(): Promise<Product[]> {
    const { data, error } = await this._supabase.client
      .from('productos')
      .select('*, categorias(nombre)')
      .order('creado_en', { ascending: false });

    if (error) throw error;
    return data || [];
  }

  /**
   * Crea un nuevo producto.
   * @param product Datos del producto (excluyendo ID y relaciones).
   */
  public async createProduct(product: Omit<Product, 'id' | 'categorias'>) {
    const { data, error } = await this._supabase.client
      .from('productos')
      .insert([product])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Actualiza un producto existente.
   * @param id ID del producto.
   * @param updates Campos a actualizar.
   */
  public async updateProduct(id: string, updates: Partial<Product>) {
    const payload = { ...updates };
    delete payload.categorias; // Eliminar relaciones para evitar errores de actualización

    const { data, error } = await this._supabase.client
      .from('productos')
      .update(payload)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Elimina un producto de la base de datos.
   * @param id ID del producto.
   */
  public async deleteProduct(id: string): Promise<boolean> {
    const { error } = await this._supabase.client
      .from('productos')
      .delete()
      .eq('id', id);

    if (error) throw error;
    return true;
  }

  /**
   * Obtiene los productos marcados como destacados.
   */
  public async getFeaturedProducts(): Promise<Product[]> {
    const { data, error } = await this._supabase.client
      .from('productos')
      .select('*, categorias(nombre)')
      .eq('estado', 'activo')
      .eq('destacado', true);

    if (error) throw error;
    return data || [];
  }

  /**
   * Obtiene un producto específico por su ID.
   */
  public async getProductById(id: string): Promise<Product> {
    const { data, error } = await this._supabase.client
      .from('productos')
      .select('*, categorias(nombre)')
      .eq('id', id)
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Obtiene las variantes disponibles para un producto.
   * @param productId ID del producto.
   */
  public async getProductVariants(productId: string): Promise<ProductVariant[]> {
    const { data, error } = await this._supabase.client
      .from('producto_variantes')
      .select('*')
      .eq('producto_id', productId);

    if (error) throw error;
    return data || [];
  }


  /**
   * Normaliza el nombre de un archivo para subirlo de forma segura a Supabase Storage.
   * Reutiliza la función única `normalizeStorageFileName`.
   */
  public normalizeImageFileName(originalName: string): string {
    return normalizeStorageFileName(originalName);
  }

  /**
   * Sube una imagen a Supabase Storage usando un nombre normalizado con prefijo corto de 5 caracteres
   * y retorna su URL pública exacta. Reintenta con otro prefijo si existe una colisión de nombre.
   * @param file Archivo de imagen a subir.
   */
  public async uploadProductImage(file: File): Promise<string> {
    const maxAttempts = 5;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const filePath = this.normalizeImageFileName(file.name);

      const { data: uploadData, error } = await this._supabase.client.storage
        .from(this._storageBucket)
        .upload(filePath, file, { upsert: false });

      if (!error) {
        const storedPath = uploadData?.path || filePath;

        const { data } = this._supabase.client.storage
          .from(this._storageBucket)
          .getPublicUrl(storedPath);

        return data.publicUrl;
      }

      lastError = error;
      if (!this._isDuplicateUploadError(error)) {
        throw error;
      }
    }

    throw lastError;
  }

  /**
   * Sube múltiples imágenes a Supabase Storage aplicando la misma normalización
   * que la imagen principal y retorna el array de URLs públicas.
   * @param files Lista de archivos File seleccionados.
   */
  public async uploadMultipleProductImages(files: File[]): Promise<string[]> {
    if (!files || files.length === 0) return [];
    const uploadPromises = files.map(file => this.uploadProductImage(file));
    return Promise.all(uploadPromises);
  }

  /**
   * Extrae y valida la ruta exacta dentro del bucket del proyecto a partir de una URL pública
   * de Supabase Storage. Rechaza URLs externas, otros buckets y rutas malformadas.
   */
  public extractStoragePath(imageUrl: string): StoragePathExtractionResult {
    const trimmedUrl = (imageUrl || '').trim();
    if (!trimmedUrl) {
      return {
        valid: false,
        reason: 'empty',
        message: 'La URL de la imagen está vacía.',
      };
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmedUrl);
    } catch {
      return {
        valid: false,
        reason: 'invalid_path',
        message: 'La URL de la imagen no tiene un formato válido.',
      };
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return {
        valid: false,
        reason: 'external_url',
        message: 'La URL de la imagen no corresponde a Supabase Storage.',
      };
    }

    const expectedOrigin = this._getConfiguredSupabaseOrigin();
    if (expectedOrigin && parsedUrl.origin !== expectedOrigin) {
      return {
        valid: false,
        reason: 'external_url',
        message: 'La imagen pertenece a un dominio externo y no se eliminará de Supabase Storage.',
      };
    }

    const publicPrefixes = [
      '/storage/v1/object/public/',
      '/storage/v1/render/image/public/',
    ];

    const matchedPrefix = publicPrefixes.find(prefix => parsedUrl.pathname.startsWith(prefix));
    if (!matchedPrefix) {
      return {
        valid: false,
        reason: 'external_url',
        message: 'La URL no corresponde a un objeto público de Supabase Storage.',
      };
    }

    const afterPublic = parsedUrl.pathname.slice(matchedPrefix.length);
    const firstSlashIndex = afterPublic.indexOf('/');

    if (firstSlashIndex === -1) {
      return {
        valid: false,
        reason: 'invalid_path',
        message: 'La URL de Supabase Storage no contiene una ruta de archivo válida.',
      };
    }

    const bucketSegment = afterPublic.slice(0, firstSlashIndex);
    if (!bucketSegment) {
      return {
        valid: false,
        reason: 'invalid_path',
        message: 'La URL de Supabase Storage no especifica un bucket válido.',
      };
    }

    let decodedBucket: string;
    try {
      decodedBucket = decodeURIComponent(bucketSegment);
    } catch {
      return {
        valid: false,
        reason: 'invalid_path',
        message: 'El nombre del bucket en la URL contiene una codificación inválida.',
      };
    }

    if (decodedBucket !== this._storageBucket) {
      return {
        valid: false,
        reason: 'other_bucket',
        message: `La imagen pertenece a otro bucket (${decodedBucket}) y no se eliminará desde este módulo.`,
      };
    }

    const rawObjectPath = afterPublic.slice(firstSlashIndex + 1).replace(/^\/+/, '');
    if (!rawObjectPath) {
      return {
        valid: false,
        reason: 'invalid_path',
        message: 'La URL de Supabase Storage no incluye el nombre del archivo.',
      };
    }

    const rawSegments = rawObjectPath.split('/');
    const decodedSegments: string[] = [];

    for (const segment of rawSegments) {
      if (!segment) {
        return {
          valid: false,
          reason: 'invalid_path',
          message: 'La ruta de la imagen contiene segmentos vacíos no válidos.',
        };
      }

      let decoded: string;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        return {
          valid: false,
          reason: 'invalid_path',
          message: 'La ruta de la imagen contiene caracteres codificados inválidos.',
        };
      }

      if (
        !decoded ||
        decoded === '.' ||
        decoded === '..' ||
        decoded.includes('/') ||
        decoded.includes('\\')
      ) {
        return {
          valid: false,
          reason: 'invalid_path',
          message: 'La ruta extraída de la imagen no es segura o es inválida.',
        };
      }

      decodedSegments.push(decoded);
    }

    return {
      valid: true,
      filePath: decodedSegments.join('/'),
    };
  }

  /**
   * Elimina una imagen del bucket de Supabase Storage a partir de su URL pública.
   * Diferencia explícitamente entre archivo eliminado, inexistente, ruta inválida y error real de permisos/Storage.
   * @param imageUrl URL pública de la imagen en Supabase.
   */
  public async deleteProductImage(imageUrl: string): Promise<DeleteImageResult> {
    const extraction = this.extractStoragePath(imageUrl);

    if (!extraction.valid) {
      console.warn('Eliminación omitida en Storage:', extraction.message, imageUrl);
      return {
        success: false,
        status: 'invalid_path',
        reason: extraction.reason,
        filePath: null,
        message: extraction.message,
      };
    }

    const { filePath } = extraction;
    const bucket = this._supabase.client.storage.from(this._storageBucket);

    try {
      const { data, error } = await bucket.remove([filePath]);

      if (error) {
        return this._classifyStorageError(error, filePath);
      }

      if (Array.isArray(data) && data.length > 0) {
        return {
          success: true,
          status: 'deleted',
          filePath,
          message: 'Imagen eliminada correctamente de Supabase Storage.',
        };
      }

      // Respuesta vacía sin error explícito: verificamos si el archivo realmente sigue existiendo
      // para diferenciar un archivo ya inexistente de un bloqueo real de permisos/RLS.
      const existenceCheck = await this._checkFileStillExists(bucket, filePath);

      if (existenceCheck.outcome === 'exists') {
        console.error(
          'El archivo sigue existiendo en Storage tras .remove(). Posible falta de permisos:',
          filePath
        );
        return {
          success: false,
          status: 'permission_denied',
          filePath,
          message:
            'No tienes permisos para eliminar esta imagen en Supabase Storage (el archivo aún existe).',
        };
      }

      if (existenceCheck.outcome === 'error') {
        return this._classifyStorageError(existenceCheck.error, filePath);
      }

      return {
        success: true,
        status: 'not_found',
        filePath,
        message: 'La imagen ya no existe en Supabase Storage.',
      };
    } catch (error) {
      return this._classifyStorageError(error, filePath);
    }
  }

  /**
   * Detecta si un error de subida corresponde a colisión por archivo duplicado.
   */
  private _isDuplicateUploadError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const err = error as {
      statusCode?: string | number;
      status?: number;
      message?: string;
      error?: string;
    };
    const status = Number(err.statusCode ?? err.status);
    const text = `${err.message ?? ''} ${err.error ?? ''}`.toLowerCase();
    return status === 409 || text.includes('already exists') || text.includes('duplicate');
  }

  /**
   * Obtiene el origen configurado en el cliente de Supabase si está disponible.
   */
  private _getConfiguredSupabaseOrigin(): string | null {
    const client = this._supabase.client as unknown as {
      supabaseUrl?: string;
      storageUrl?: string;
    };
    const rawBaseUrl = client?.supabaseUrl || client?.storageUrl;
    if (!rawBaseUrl) return null;

    try {
      return new URL(rawBaseUrl).origin;
    } catch {
      return null;
    }
  }

  /**
   * Verifica si un archivo continúa existiendo en el bucket tras una respuesta vacía de `.remove()`.
   */
  private async _checkFileStillExists(
    bucket: ReturnType<SupabaseService['client']['storage']['from']>,
    filePath: string
  ): Promise<
    | { outcome: 'exists' }
    | { outcome: 'not_found' }
    | { outcome: 'error'; error: unknown }
  > {
    if (typeof bucket.exists === 'function') {
      try {
        const { data, error } = await bucket.exists(filePath);
        if (data === true) {
          return { outcome: 'exists' };
        }
        if (data === false) {
          return { outcome: 'not_found' };
        }
        if (error) {
          return { outcome: 'error', error };
        }
      } catch (error) {
        return { outcome: 'error', error };
      }
    }

    if (typeof bucket.list === 'function') {
      const lastSlashIndex = filePath.lastIndexOf('/');
      const folderPath = lastSlashIndex === -1 ? '' : filePath.slice(0, lastSlashIndex);
      const fileName = lastSlashIndex === -1 ? filePath : filePath.slice(lastSlashIndex + 1);

      try {
        const { data, error } = await bucket.list(folderPath, {
          limit: 100,
          search: fileName,
        });

        if (error) {
          return { outcome: 'error', error };
        }

        const stillPresent = Array.isArray(data) && data.some(item => item.name === fileName);
        return stillPresent ? { outcome: 'exists' } : { outcome: 'not_found' };
      } catch (error) {
        return { outcome: 'error', error };
      }
    }

    return { outcome: 'not_found' };
  }

  /**
   * Clasifica errores devueltos o lanzados por Supabase Storage al eliminar archivos.
   */
  private _classifyStorageError(error: unknown, filePath: string): DeleteImageResult {
    const err = (error && typeof error === 'object' ? error : {}) as {
      statusCode?: string | number;
      status?: number;
      message?: string;
      error?: string;
      originalError?: { status?: number };
    };

    const statusCode = Number(err.statusCode ?? err.status ?? err.originalError?.status);
    const rawMessage = `${err.message ?? ''} ${err.error ?? ''}`.trim();
    const lowerMessage = rawMessage.toLowerCase();

    const isNotFound =
      statusCode === 404 ||
      lowerMessage.includes('not found') ||
      lowerMessage.includes('object not found') ||
      lowerMessage.includes('no such key');

    if (isNotFound) {
      return {
        success: true,
        status: 'not_found',
        filePath,
        message: 'La imagen ya no existe en Supabase Storage.',
        error,
      };
    }

    const isPermissionError =
      statusCode === 401 ||
      statusCode === 403 ||
      lowerMessage.includes('unauthorized') ||
      lowerMessage.includes('forbidden') ||
      lowerMessage.includes('permission') ||
      lowerMessage.includes('row-level security') ||
      lowerMessage.includes('rls') ||
      lowerMessage.includes('not allowed');

    if (isPermissionError) {
      console.error('Error de permisos al eliminar imagen en Supabase Storage:', rawMessage || error);
      return {
        success: false,
        status: 'permission_denied',
        filePath,
        message: 'No tienes permisos para eliminar esta imagen en Supabase Storage.',
        error,
      };
    }

    console.error('Error al eliminar la imagen en Supabase Storage:', rawMessage || error);
    return {
      success: false,
      status: 'storage_error',
      filePath,
      message: rawMessage
        ? `Error de Supabase Storage al eliminar la imagen: ${rawMessage}`
        : 'Error de Supabase Storage al intentar eliminar la imagen.',
      error,
    };
  }
}
