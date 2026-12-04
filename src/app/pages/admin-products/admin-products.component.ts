import { Component, inject, signal, computed, OnInit, viewChild, effect, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';

// Core
import { DeleteImageResult, ProductService } from '../../core/services/product.service';
import { CategoryService } from '../../core/services/category.service';
import { AuthService } from '../../core/services/auth.service';
import { Product, Category } from '../../core/models/product.model';

/**
 * Componente de administración de productos.
 * Gestiona el inventario, permitiendo CRUD de productos y gestión de categorías.
 */
@Component({
  selector: 'app-admin-products',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-products.component.html',
  styleUrl: './admin-products.component.css',
})
export class AdminProductsComponent implements OnInit {
  // --- Inyecciones ---
  private _productService = inject(ProductService);
  private _categoryService = inject(CategoryService);
  private _authService = inject(AuthService);
  private _router = inject(Router);

  // --- Estado de Autorización y Datos ---
  /** Indica si el componente verificó activamente permisos reales de acceso al inventario */
  public isAuthorized = signal(false);
  /** Indica si el usuario autenticado tiene rol real de administrador (`admin`) */
  public isAdmin = this._authService.isAdmin;
  public products = signal<Product[]>([]);
  public categories = signal<Category[]>([]);
  public loading = signal(true);

  // --- Estado de Filtros ---
  public searchFilter = signal('');
  public categoryFilter = signal('');

  /**
   * Signal computado que filtra los productos según el nombre buscado y la categoría seleccionada.
   */
  public filteredProducts = computed(() => {
    let result = this.products();
    const query = this.searchFilter().toLowerCase().trim();
    const catId = this.categoryFilter();

    if (query) {
      result = result.filter(p =>
        p.nombre.toLowerCase().includes(query) ||
        (p.descripcion && p.descripcion.toLowerCase().includes(query))
      );
    }

    if (catId) {
      result = result.filter(p => p.categoria_id === catId);
    }

    return result;
  });

  /**
   * Restablece los filtros de búsqueda y categoría.
   */
  public resetFilters(): void {
    this.searchFilter.set('');
    this.categoryFilter.set('');
  }

  // --- Estado de Modales ---
  /** Referencia al textarea de descripción para auto-ajustar su altura */
  private descTextarea = viewChild<ElementRef<HTMLTextAreaElement>>('descTextarea');
  /** Controla la visibilidad del modal de Producto */
  public showModal = signal(false);
  /** Indica si el modal está en modo edición o creación */
  public isEditing = signal(false);
  /** Controla la visibilidad del modal de Categorías */
  public showCategoryModal = signal(false);

  // --- Estado del Formulario de Categoría ---
  public newCatName = signal('');
  public newCatDesc = signal('');

  // --- Estado del Formulario de Producto ---
  public uploadingSecondary = signal(false);
  /** URLs de imágenes secundarias cuya eliminación en Storage está actualmente en curso */
  public removingSecondaryUrls = signal<Set<string>>(new Set());
  public currentProduct = signal<Partial<Product>>({
    nombre: '',
    descripcion: '',
    precio: 0,
    imagen_url: '',
    imagenes: [],
    estado: 'activo',
    categoria_id: '',
    destacado: false
  });

  // --- Seguimiento de Imágenes del Modal ---
  private _originalMainImageUrl: string | null = null;
  private _originalSecondaryImageUrls = new Set<string>();
  private _sessionUploadedUrls = new Set<string>();
  private _deletedStorageUrls = new Set<string>();

  // --- Ciclo de Vida ---
  constructor() {
    effect(() => {
      const textareaRef = this.descTextarea();
      if (textareaRef) {
        setTimeout(() => this.adjustTextareaHeight(textareaRef.nativeElement), 0);
      }
    });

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
      } else if (role !== 'admin' && role !== 'cliente') {
        this._clearSensitiveState();
        void this._router.navigate(['/home']);
      }
    });
  }

  ngOnInit(): void {
    void this._initializeAdminData();
  }

  /**
   * Verifica permisos de acceso al inventario contra Supabase antes de cargar los datos.
   * No asume autorización solo por haber llegado a la ruta.
   * @private
   */
  private async _initializeAdminData(): Promise<void> {
    this.loading.set(true);
    const hasAccess = await this._ensureInventoryAccess();
    if (!hasAccess) {
      this.loading.set(false);
      return;
    }
    await this._loadInitialData();
  }

  /**
   * Valida en Supabase que el usuario continúe autenticado y conserve un rol válido (`admin` o `cliente`)
   * para crear y editar productos y categorías.
   * Las políticas RLS de Supabase siguen siendo la barrera definitiva en el backend.
   * @private
   */
  private async _ensureInventoryAccess(): Promise<boolean> {
    const verification = await this._authService.verifyAdminSession();

    if (!verification.authenticated) {
      this._clearSensitiveState();
      await this._router.navigate(['/login']);
      return false;
    }

    if (verification.role !== 'admin' && verification.role !== 'cliente') {
      this._clearSensitiveState();
      await this._router.navigate(['/home']);
      return false;
    }

    this.isAuthorized.set(true);
    return true;
  }

  /**
   * Valida en Supabase que el usuario continúe autenticado y conserve el rol real `admin`
   * antes de ejecutar operaciones destructivas (eliminación de productos o categorías).
   * @private
   */
  private async _ensureAdminDeleteAccess(): Promise<boolean> {
    if (!this.isAdmin()) {
      return false;
    }

    const verification = await this._authService.verifyAdminSession();

    if (!verification.authenticated) {
      this._clearSensitiveState();
      await this._router.navigate(['/login']);
      return false;
    }

    if (verification.role !== 'admin' && verification.role !== 'cliente') {
      this._clearSensitiveState();
      await this._router.navigate(['/home']);
      return false;
    }

    if (!verification.isAdmin) {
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
    this.products.set([]);
    this.categories.set([]);
    this.showModal.set(false);
    this.showCategoryModal.set(false);
    this._resetModalImageState();
  }

  /**
   * Ajusta automáticamente la altura del textarea según su contenido.
   */
  public adjustTextareaHeight(textarea: HTMLTextAreaElement | null): void {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }

  // --- Operaciones de Datos ---
  /**
   * Carga inicial de productos y categorías.
   * @private
   */
  private async _loadInitialData(): Promise<void> {
    try {
      this.loading.set(true);
      const [prods, cats] = await Promise.all([
        this._productService.getAllProducts(),
        this._categoryService.getCategories()
      ]);
      this.products.set(prods);
      this.categories.set(cats);
    } catch (error) {
      console.error('Error al cargar datos administrativos:', error);
    } finally {
      this.loading.set(false);
    }
  }

  // --- Gestión de Productos ---

  /**
   * Abre el modal para crear o editar un producto.
   * @param product Producto opcional a editar.
   */
  public openModal(product?: Product): void {
    if (!this.isAuthorized()) return;
    this._resetModalImageState();

    if (product) {
      this.isEditing.set(true);
      const originalGallery =
        product.imagenes && Array.isArray(product.imagenes) ? [...product.imagenes] : [];

      this._originalMainImageUrl = product.imagen_url || null;
      this._originalSecondaryImageUrls = new Set(originalGallery.filter(Boolean));

      this.currentProduct.set({
        ...product,
        imagenes: originalGallery
      });
    } else {
      this.isEditing.set(false);
      this.currentProduct.set({
        nombre: '',
        descripcion: '',
        precio: 0,
        imagen_url: '',
        imagenes: [],
        estado: 'activo',
        categoria_id: this.categories()[0]?.id || '',
        destacado: false
      });
    }
    this.showModal.set(true);
  }

  /**
   * Cierra el modal cancelando la operación actual.
   * Nunca elimina imágenes que siguen vinculadas al producto en la base de datos;
   * limpia únicamente archivos temporales subidos en esta sesión cancelada.
   */
  public closeModal(): void {
    const orphanSessionUrls = Array.from(this._sessionUploadedUrls).filter(
      url => !this._isOriginalProductImage(url) && !this._deletedStorageUrls.has(url)
    );

    this.showModal.set(false);
    this._resetModalImageState();

    if (orphanSessionUrls.length > 0) {
      void this._deleteStorageImages(orphanSessionUrls);
    }
  }

  /**
   * Guarda o actualiza el producto actual en la base de datos.
   * Las imágenes retiradas o reemplazadas se eliminan de Storage únicamente después
   * de confirmar que el guardado en la base de datos fue exitoso.
   */
  public async saveProduct(): Promise<void> {
    if (!(await this._ensureInventoryAccess())) return;

    try {
      const productSnapshot = this.currentProduct();
      const activeUrls = this._collectActiveProductUrls(productSnapshot);
      let urlsToDeleteFromStorage: string[] = [];

      if (this.isEditing() && productSnapshot.id) {
        const oldProduct = this.products().find(
          p => String(p.id) === String(productSnapshot.id)
        );

        await this._productService.updateProduct(productSnapshot.id, productSnapshot);

        const candidateUrls = new Set<string>();
        const originalMainUrl = oldProduct?.imagen_url || this._originalMainImageUrl;
        if (originalMainUrl) {
          candidateUrls.add(originalMainUrl);
        }

        const originalGalleryUrls =
          oldProduct?.imagenes && Array.isArray(oldProduct.imagenes)
            ? oldProduct.imagenes
            : Array.from(this._originalSecondaryImageUrls);

        for (const url of originalGalleryUrls) {
          if (url) candidateUrls.add(url);
        }

        for (const url of this._sessionUploadedUrls) {
          if (url) candidateUrls.add(url);
        }

        urlsToDeleteFromStorage = Array.from(candidateUrls).filter(
          url => !activeUrls.has(url) && !this._deletedStorageUrls.has(url)
        );
      } else {
        await this._productService.createProduct(
          productSnapshot as Omit<Product, 'id' | 'categorias'>
        );

        urlsToDeleteFromStorage = Array.from(this._sessionUploadedUrls).filter(
          url => !activeUrls.has(url) && !this._deletedStorageUrls.has(url)
        );
      }

      const failedDeletions = await this._deleteStorageImages(urlsToDeleteFromStorage);
      if (failedDeletions.length > 0) {
        const details = failedDeletions.map(item => `- ${item.message}`).join('\n');
        alert(
          `El producto se guardó correctamente, pero hubo un error al eliminar algunas imágenes anteriores de Supabase Storage:\n${details}`
        );
      }

      this._resetModalImageState();
      this.showModal.set(false);
      await this._loadInitialData();
    } catch (error) {
      console.error('Error al guardar producto:', error);
      alert('Error al guardar el producto');
    }
  }

  /**
   * Elimina un producto tras confirmación y limpia sus imágenes asociadas en Storage.
   */
  public async deleteProduct(id: string): Promise<void> {
    if (!(await this._ensureAdminDeleteAccess())) return;

    if (confirm('¿Estás seguro de que deseas eliminar este producto?')) {
      try {
        const productToDelete = this.products().find(p => String(p.id) === String(id));

        await this._productService.deleteProduct(id);

        if (productToDelete) {
          const urlsToDelete = Array.from(this._collectActiveProductUrls(productToDelete));
          const failedDeletions = await this._deleteStorageImages(urlsToDelete);
          if (failedDeletions.length > 0) {
            console.warn(
              'Algunas imágenes del producto eliminado no pudieron borrarse de Storage:',
              failedDeletions
            );
          }
        }

        await this._loadInitialData();
      } catch (error) {
        console.error('Error al eliminar producto:', error);
        alert('Error al eliminar el producto');
      }
    }
  }

  // --- Gestión de Categorías ---

  public openCategoryModal(): void {
    if (!this.isAuthorized()) return;
    this.newCatName.set('');
    this.newCatDesc.set('');
    this.showCategoryModal.set(true);
  }

  public closeCategoryModal(): void {
    this.showCategoryModal.set(false);
  }

  /**
   * Crea una nueva categoría y actualiza la lista.
   */
  public async addCategory(): Promise<void> {
    if (!this.newCatName()) return;
    if (!(await this._ensureInventoryAccess())) return;

    try {
      await this._categoryService.createCategory({
        nombre: this.newCatName(),
        descripcion: this.newCatDesc()
      });
      this.newCatName.set(''); // Resetear campo
      const cats = await this._categoryService.getCategories();
      this.categories.set(cats);
    } catch (error) {
      console.error('Error al crear categoría:', error);
      alert('Error al crear la categoría');
    }
  }

  /**
   * Elimina una categoría si no está en uso.
   */
  public async deleteCategory(id: string): Promise<void> {
    if (!(await this._ensureAdminDeleteAccess())) return;

    if (confirm('¿Eliminar esta categoría? Los productos que la usen podrían verse afectados.')) {
      try {
        await this._categoryService.deleteCategory(id);
        const cats = await this._categoryService.getCategories();
        this.categories.set(cats);
      } catch (error) {
        console.error('Error al eliminar categoría:', error);
        alert('No se puede eliminar: la categoría está en uso por productos activos.');
      }
    }
  }

  /**
   * Sube la imagen principal del producto a Supabase Storage.
   */
  public async onImageSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;

    if (!input.files?.length) return;
    if (!(await this._ensureInventoryAccess())) return;

    const file = input.files[0];

    try {
      const imageUrl = await this._productService.uploadProductImage(file);
      this._sessionUploadedUrls.add(imageUrl);

      this.currentProduct.update(product => ({
        ...product,
        imagen_url: imageUrl
      }));

      input.value = '';
    } catch (error) {
      console.error('Error subiendo imagen principal:', error);
      alert('Hubo un error al subir la imagen principal.');
    }
  }

  /**
   * Sube múltiples imágenes secundarias a Supabase Storage y las agrega al array del producto.
   */
  public async onSecondaryImagesSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!input.files?.length) return;
    if (!(await this._ensureInventoryAccess())) return;

    const files = Array.from(input.files);
    try {
      this.uploadingSecondary.set(true);
      const uploadedUrls = await this._productService.uploadMultipleProductImages(files);

      for (const url of uploadedUrls) {
        this._sessionUploadedUrls.add(url);
      }

      this.currentProduct.update(product => ({
        ...product,
        imagenes: [...(product.imagenes || []), ...uploadedUrls]
      }));

      input.value = '';
    } catch (error) {
      console.error('Error subiendo imágenes secundarias:', error);
      alert('Hubo un error al subir las imágenes adicionales.');
    } finally {
      this.uploadingSecondary.set(false);
    }
  }

  /**
   * Indica si una imagen adicional se encuentra en proceso de eliminación en Storage.
   */
  public isRemovingSecondaryImage(imageUrl: string): boolean {
    return this.removingSecondaryUrls().has(imageUrl);
  }

  /**
   * Elimina una imagen secundaria de la galería del producto actual.
   * - Si la imagen pertenece al producto persistido en BD durante una edición,
   *   se retira del borrador y su archivo en Storage se elimina solo en `saveProduct()`
   *   tras confirmar la actualización en BD (evitando romper el producto si se cancela).
   * - Si es una imagen nueva de esta sesión (o al crear un producto), primero confirma
   *   la eliminación real en Supabase Storage y solo entonces la quita del formulario.
   */
  public async removeSecondaryImage(index: number): Promise<void> {
    if (!(await this._ensureInventoryAccess())) return;

    const currentImgs = this.currentProduct().imagenes || [];
    const imgUrlToRemove = currentImgs[index];
    if (!imgUrlToRemove) return;

    if (this.removingSecondaryUrls().has(imgUrlToRemove)) {
      return;
    }

    const hasDuplicateReference = currentImgs.some(
      (url, i) => i !== index && url === imgUrlToRemove
    );
    if (hasDuplicateReference) {
      this._removeSecondaryImageAtIndex(index);
      return;
    }

    if (this.isEditing() && this._isOriginalProductImage(imgUrlToRemove)) {
      this._removeSecondaryImageByUrl(imgUrlToRemove);
      return;
    }

    this._setRemovingSecondaryUrl(imgUrlToRemove, true);
    try {
      const result = await this._productService.deleteProductImage(imgUrlToRemove);

      if (!this._isStorageRemovalConfirmed(result)) {
        alert(
          result?.message ||
            'No se pudo eliminar la imagen adicional de Supabase Storage.'
        );
        return;
      }

      this._deletedStorageUrls.add(imgUrlToRemove);
      this._sessionUploadedUrls.delete(imgUrlToRemove);
      this._removeSecondaryImageByUrl(imgUrlToRemove);
    } catch (error: any) {
      console.error('Error al eliminar imagen secundaria de Storage:', error);
      alert(
        `No se pudo eliminar la imagen adicional de Supabase Storage: ${error?.message || 'Error inesperado.'}`
      );
    } finally {
      this._setRemovingSecondaryUrl(imgUrlToRemove, false);
    }
  }

  // --- Helpers internos para gestión coherente de imágenes ---

  private _resetModalImageState(): void {
    this._originalMainImageUrl = null;
    this._originalSecondaryImageUrls.clear();
    this._sessionUploadedUrls.clear();
    this._deletedStorageUrls.clear();
    this.removingSecondaryUrls.set(new Set());
  }

  private _isOriginalProductImage(url: string): boolean {
    return url === this._originalMainImageUrl || this._originalSecondaryImageUrls.has(url);
  }

  private _collectActiveProductUrls(product: Partial<Product>): Set<string> {
    const urls = new Set<string>();
    if (product.imagen_url) {
      urls.add(product.imagen_url);
    }
    if (Array.isArray(product.imagenes)) {
      for (const imgUrl of product.imagenes) {
        if (imgUrl) {
          urls.add(imgUrl);
        }
      }
    }
    return urls;
  }

  private _isStorageRemovalConfirmed(result: DeleteImageResult | undefined): boolean {
    return Boolean(
      result &&
        result.success &&
        (result.status === 'deleted' || result.status === 'not_found')
    );
  }

  private _setRemovingSecondaryUrl(url: string, removing: boolean): void {
    this.removingSecondaryUrls.update(current => {
      const next = new Set(current);
      if (removing) {
        next.add(url);
      } else {
        next.delete(url);
      }
      return next;
    });
  }

  private _removeSecondaryImageAtIndex(index: number): void {
    this.currentProduct.update(product => ({
      ...product,
      imagenes: (product.imagenes || []).filter((_, i) => i !== index)
    }));
  }

  private _removeSecondaryImageByUrl(url: string): void {
    this.currentProduct.update(product => {
      const imgs = [...(product.imagenes || [])];
      const idx = imgs.indexOf(url);
      if (idx !== -1) {
        imgs.splice(idx, 1);
      }
      return {
        ...product,
        imagenes: imgs
      };
    });
  }

  /**
   * Elimina de Storage un conjunto deduplicado de URLs sin intentar borrar dos veces la misma imagen.
   * Omite silenciosamente URLs externas o pertenecientes a otros buckets.
   */
  private async _deleteStorageImages(urls: string[]): Promise<DeleteImageResult[]> {
    const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
    const failedResults: DeleteImageResult[] = [];

    for (const url of uniqueUrls) {
      if (this._deletedStorageUrls.has(url)) {
        continue;
      }

      try {
        const result = await this._productService.deleteProductImage(url);

        if (this._isStorageRemovalConfirmed(result)) {
          this._deletedStorageUrls.add(url);
          continue;
        }

        if (
          result?.status === 'invalid_path' &&
          (result.reason === 'external_url' || result.reason === 'other_bucket')
        ) {
          continue;
        }

        if (result) {
          failedResults.push(result);
        }
      } catch (error: any) {
        failedResults.push({
          success: false,
          status: 'storage_error',
          filePath: null,
          message: error?.message || 'Error inesperado al eliminar la imagen en Supabase Storage.',
          error,
        });
      }
    }

    return failedResults;
  }
}
