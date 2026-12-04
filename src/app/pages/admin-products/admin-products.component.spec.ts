import { signal, computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AdminProductsComponent } from './admin-products.component';
import { DeleteImageResult, ProductService } from '../../core/services/product.service';
import { CategoryService } from '../../core/services/category.service';
import { AuthService, AuthVerificationResult, UserRole } from '../../core/services/auth.service';
import { Category, Product } from '../../core/models/product.model';

const STORAGE_BASE = 'https://example.supabase.co/storage/v1/object/public/games_imagenes';

function deletedResult(url: string): DeleteImageResult {
  const filePath = url.split('/games_imagenes/')[1] ?? url;
  return {
    success: true,
    status: 'deleted',
    filePath,
    message: 'Imagen eliminada correctamente de Supabase Storage.',
  };
}

describe('AdminProductsComponent', () => {
  const sampleProducts: Product[] = [
    {
      id: 'prod-1',
      categoria_id: 'cat-1',
      nombre: 'Air Nova',
      descripcion: 'Sneaker de prueba',
      precio: 250,
      imagen_url: `${STORAGE_BASE}/a1b2c-air-nova.png`,
      estado: 'activo',
      destacado: false,
      imagenes: [
        `${STORAGE_BASE}/d3e4f-angulo-1.png`,
        `${STORAGE_BASE}/g5h6i-angulo-2.png`,
        `${STORAGE_BASE}/j7k8l-suela.png`,
      ],
      categorias: { nombre: 'Running' },
    },
  ];

  const sampleCategories: Category[] = [
    { id: 'cat-1', nombre: 'Running', descripcion: 'Calzado running' },
  ];

  async function setupComponent(role: UserRole, initialProducts: Product[] = sampleProducts) {
    const currentUser = signal<{ id: string } | null>({ id: `user-${role}` });
    const userRole = signal<UserRole | null>(role);
    const isLoading = signal(false);
    const isLoggingOut = signal(false);
    const isAdmin = computed(() => currentUser() !== null && userRole() === 'admin');

    const verificationResult: AuthVerificationResult = {
      authenticated: true,
      user: currentUser() as never,
      role,
      isAdmin: role === 'admin',
      error: null,
    };

    const verifyAdminSessionMock = vi.fn().mockResolvedValue(verificationResult);
    const productServiceMock = {
      getAllProducts: vi.fn().mockResolvedValue(initialProducts.map(p => ({ ...p, imagenes: [...(p.imagenes || [])] }))),
      createProduct: vi.fn().mockResolvedValue(initialProducts[0]),
      updateProduct: vi.fn().mockResolvedValue(initialProducts[0]),
      deleteProduct: vi.fn().mockResolvedValue(true),
      deleteProductImage: vi.fn(async (url: string) => deletedResult(url)),
      uploadProductImage: vi.fn(async (file: File) => `${STORAGE_BASE}/z9x8c-${file.name.toLowerCase()}`),
      uploadMultipleProductImages: vi.fn(async (files: File[]) =>
        files.map((file, idx) => `${STORAGE_BASE}/m${idx}n2p-${file.name.toLowerCase()}`)
      ),
    };
    const categoryServiceMock = {
      getCategories: vi.fn().mockResolvedValue(sampleCategories),
      createCategory: vi.fn().mockResolvedValue(sampleCategories[0]),
      deleteCategory: vi.fn().mockResolvedValue(true),
    };

    await TestBed.configureTestingModule({
      imports: [AdminProductsComponent],
      providers: [
        provideRouter([]),
        { provide: ProductService, useValue: productServiceMock },
        { provide: CategoryService, useValue: categoryServiceMock },
        {
          provide: AuthService,
          useValue: {
            currentUser,
            userRole,
            isLoading,
            isLoggingOut,
            isAdmin,
            verifyAdminSession: verifyAdminSessionMock,
          },
        },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(AdminProductsComponent);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      productServiceMock,
      categoryServiceMock,
      verifyAdminSessionMock,
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('permissions', () => {
    it('hides delete product and category buttons for cliente users while keeping create/edit', async () => {
      const { fixture, component, productServiceMock, categoryServiceMock } =
        await setupComponent('cliente');
      const el: HTMLElement = fixture.nativeElement;

      expect(component.isAuthorized()).toBe(true);
      expect(component.isAdmin()).toBe(false);

      const buttons = Array.from(el.querySelectorAll('button'));
      expect(buttons.some((b) => b.textContent?.includes('Nuevo Producto'))).toBe(true);
      expect(buttons.some((b) => b.textContent?.includes('Editar'))).toBe(true);
      expect(buttons.some((b) => b.textContent?.includes('delete'))).toBe(false);

      component.openCategoryModal();
      fixture.detectChanges();
      const modalButtons = Array.from(el.querySelectorAll('button'));
      expect(modalButtons.some((b) => b.textContent?.includes('Agregar'))).toBe(true);
      expect(modalButtons.some((b) => b.textContent?.includes('delete'))).toBe(false);

      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
      await component.deleteProduct('prod-1');
      await component.deleteCategory('cat-1');
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(productServiceMock.deleteProduct).not.toHaveBeenCalled();
      expect(categoryServiceMock.deleteCategory).not.toHaveBeenCalled();

      component.newCatName.set('Urban');
      await component.addCategory();
      expect(categoryServiceMock.createCategory).toHaveBeenCalledOnce();

      component.openModal();
      component.currentProduct.set({ ...sampleProducts[0], id: undefined });
      await component.saveProduct();
      expect(productServiceMock.createProduct).toHaveBeenCalledOnce();
    });

    it('shows and allows product and category deletion for admin users', async () => {
      const { fixture, component, productServiceMock, categoryServiceMock } =
        await setupComponent('admin');
      const el: HTMLElement = fixture.nativeElement;

      expect(component.isAuthorized()).toBe(true);
      expect(component.isAdmin()).toBe(true);

      let deleteIcons = Array.from(el.querySelectorAll('button')).filter((b) =>
        b.textContent?.includes('delete')
      );
      expect(deleteIcons.length).toBe(1);

      component.openCategoryModal();
      fixture.detectChanges();
      deleteIcons = Array.from(el.querySelectorAll('button')).filter((b) =>
        b.textContent?.includes('delete')
      );
      expect(deleteIcons.length).toBe(2);

      vi.spyOn(window, 'confirm').mockReturnValue(true);
      await component.deleteProduct('prod-1');
      await component.deleteCategory('cat-1');
      expect(productServiceMock.deleteProduct).toHaveBeenCalledWith('prod-1');
      expect(categoryServiceMock.deleteCategory).toHaveBeenCalledWith('cat-1');
    });
  });

  describe('image management', () => {
    it('uploads a main image and multiple additional images and saves them without deleting active URLs', async () => {
      const { component, productServiceMock } = await setupComponent('admin');

      component.openModal();

      const mainFile = new File(['main'], 'zapatilla-running.png', { type: 'image/png' });
      const mainInput = { files: [mainFile], value: 'fake' } as unknown as HTMLInputElement;
      await component.onImageSelected({ target: mainInput } as unknown as Event);

      expect(productServiceMock.uploadProductImage).toHaveBeenCalledWith(mainFile);
      expect(component.currentProduct().imagen_url).toBe(`${STORAGE_BASE}/z9x8c-zapatilla-running.png`);
      expect(mainInput.value).toBe('');

      const extraFiles = [
        new File(['e1'], 'lateral.png', { type: 'image/png' }),
        new File(['e2'], 'suela.png', { type: 'image/png' }),
      ];
      const extraInput = { files: extraFiles, value: 'fake' } as unknown as HTMLInputElement;
      await component.onSecondaryImagesSelected({ target: extraInput } as unknown as Event);

      expect(productServiceMock.uploadMultipleProductImages).toHaveBeenCalledWith(extraFiles);
      expect(component.currentProduct().imagenes).toEqual([
        `${STORAGE_BASE}/m0n2p-lateral.png`,
        `${STORAGE_BASE}/m1n2p-suela.png`,
      ]);
      expect(extraInput.value).toBe('');

      await component.saveProduct();

      expect(productServiceMock.createProduct).toHaveBeenCalledOnce();
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalled();
    });

    it('removes a newly uploaded additional image from the form only after Storage deletion is confirmed', async () => {
      const { component, productServiceMock } = await setupComponent('admin');

      component.openModal();
      const extraFiles = [
        new File(['e1'], 'vista-1.png', { type: 'image/png' }),
        new File(['e2'], 'vista-2.png', { type: 'image/png' }),
      ];
      await component.onSecondaryImagesSelected({
        target: { files: extraFiles, value: 'fake' },
      } as unknown as Event);

      const url1 = `${STORAGE_BASE}/m0n2p-vista-1.png`;
      const url2 = `${STORAGE_BASE}/m1n2p-vista-2.png`;

      let resolveRemoval!: (res: DeleteImageResult) => void;
      productServiceMock.deleteProductImage.mockImplementationOnce(
        () => new Promise<DeleteImageResult>((resolve) => { resolveRemoval = resolve; })
      );

      const removalPromise = component.removeSecondaryImage(0);
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Mientras Storage aún no confirma la eliminación, la imagen permanece en el formulario
      expect(component.currentProduct().imagenes).toEqual([url1, url2]);

      resolveRemoval(deletedResult(url1));
      await removalPromise;

      expect(productServiceMock.deleteProductImage).toHaveBeenCalledWith(url1);
      expect(component.currentProduct().imagenes).toEqual([url2]);

      // Al guardar el producto, no se vuelve a intentar eliminar la imagen ya borrada ni la activa
      await component.saveProduct();
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledTimes(1);
    });

    it('keeps the additional image visible and shows a clear message if Storage deletion fails', async () => {
      const { component, productServiceMock } = await setupComponent('admin');
      const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});

      component.openModal();
      const extraFiles = [new File(['e1'], 'bloqueada.png', { type: 'image/png' })];
      await component.onSecondaryImagesSelected({
        target: { files: extraFiles, value: 'fake' },
      } as unknown as Event);

      const url = `${STORAGE_BASE}/m0n2p-bloqueada.png`;
      productServiceMock.deleteProductImage.mockResolvedValueOnce({
        success: false,
        status: 'permission_denied',
        filePath: 'm0n2p-bloqueada.png',
        message: 'No tienes permisos para eliminar esta imagen en Supabase Storage.',
      });

      await component.removeSecondaryImage(0);

      expect(component.currentProduct().imagenes).toEqual([url]);
      expect(alertSpy).toHaveBeenCalledWith(
        'No tienes permisos para eliminar esta imagen en Supabase Storage.'
      );
    });

    it('supports removing multiple additional images cleanly even if confirmations resolve out of order', async () => {
      const { component, productServiceMock } = await setupComponent('admin');

      component.openModal();
      const extraFiles = [
        new File(['e1'], 'foto-1.png', { type: 'image/png' }),
        new File(['e2'], 'foto-2.png', { type: 'image/png' }),
        new File(['e3'], 'foto-3.png', { type: 'image/png' }),
      ];
      await component.onSecondaryImagesSelected({
        target: { files: extraFiles, value: 'fake' },
      } as unknown as Event);

      const url1 = `${STORAGE_BASE}/m0n2p-foto-1.png`;
      const url2 = `${STORAGE_BASE}/m1n2p-foto-2.png`;
      const url3 = `${STORAGE_BASE}/m2n2p-foto-3.png`;

      let resolveFirst!: (res: DeleteImageResult) => void;
      let resolveSecond!: (res: DeleteImageResult) => void;

      productServiceMock.deleteProductImage
        .mockImplementationOnce(() => new Promise<DeleteImageResult>((r) => { resolveFirst = r; }))
        .mockImplementationOnce(() => new Promise<DeleteImageResult>((r) => { resolveSecond = r; }));

      const p1 = component.removeSecondaryImage(0);
      const p2 = component.removeSecondaryImage(1);
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Resuelve el segundo antes que el primero
      resolveSecond(deletedResult(url2));
      await p2;
      expect(component.currentProduct().imagenes).toEqual([url1, url3]);

      resolveFirst(deletedResult(url1));
      await p1;
      expect(component.currentProduct().imagenes).toEqual([url3]);
    });

    it('deletes removed gallery images and replaced main image only after updateProduct succeeds, keeping active and new images', async () => {
      const { component, productServiceMock } = await setupComponent('admin');
      const product = component.products()[0];
      const originalMain = product.imagen_url;
      const [imgA, imgB, imgC] = product.imagenes!;

      component.openModal(product);

      // Reemplazar imagen principal
      const newMainFile = new File(['new-main'], 'portada-nueva.png', { type: 'image/png' });
      await component.onImageSelected({
        target: { files: [newMainFile], value: 'fake' },
      } as unknown as Event);
      const newMainUrl = `${STORAGE_BASE}/z9x8c-portada-nueva.png`;

      // Retirar imgA e imgC (originales) de la galería
      await component.removeSecondaryImage(0); // retira imgA
      await component.removeSecondaryImage(1); // retira imgC (ahora en índice 1)

      // Subir nueva imagen adicional imgD
      const newGalleryFile = new File(['new-g'], 'detalle-nuevo.png', { type: 'image/png' });
      await component.onSecondaryImagesSelected({
        target: { files: [newGalleryFile], value: 'fake' },
      } as unknown as Event);
      const imgD = `${STORAGE_BASE}/m0n2p-detalle-nuevo.png`;

      // Antes de guardar, ninguna imagen original ha sido eliminada de Storage
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalled();

      const callOrder: string[] = [];
      productServiceMock.updateProduct.mockImplementationOnce(async () => {
        callOrder.push('updateProduct');
        return product;
      });
      productServiceMock.deleteProductImage.mockImplementation(async (url: string) => {
        callOrder.push(`delete:${url}`);
        return deletedResult(url);
      });

      await component.saveProduct();

      expect(callOrder[0]).toBe('updateProduct');
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledTimes(3);
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledWith(originalMain);
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledWith(imgA);
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledWith(imgC);

      // Imágenes que permanecen activas (nueva principal, imgB original y nueva imgD) NO se eliminan
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalledWith(newMainUrl);
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalledWith(imgB);
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalledWith(imgD);
    });

    it('does not delete any Storage files if updateProduct fails in the database', async () => {
      const { component, productServiceMock } = await setupComponent('admin');
      vi.spyOn(window, 'alert').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const product = component.products()[0];
      component.openModal(product);

      await component.removeSecondaryImage(0);
      productServiceMock.updateProduct.mockRejectedValueOnce(new Error('DB write failed'));

      await component.saveProduct();

      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalled();
    });

    it('cancels editing without deleting any image still linked to the product, cleaning only unlinked session uploads', async () => {
      const { component, productServiceMock } = await setupComponent('admin');
      const product = component.products()[0];
      const originalMain = product.imagen_url;
      const [imgA, imgB, imgC] = product.imagenes!;

      component.openModal(product);

      // Retirar imagen original imgA del borrador
      await component.removeSecondaryImage(0);

      // Reemplazar imagen principal con una subida nueva temporal
      const tempMainFile = new File(['temp-main'], 'temporal-portada.png', { type: 'image/png' });
      await component.onImageSelected({
        target: { files: [tempMainFile], value: 'fake' },
      } as unknown as Event);
      const tempMainUrl = `${STORAGE_BASE}/z9x8c-temporal-portada.png`;

      // Subir imagen adicional temporal
      const tempExtraFile = new File(['temp-extra'], 'temporal-galeria.png', { type: 'image/png' });
      await component.onSecondaryImagesSelected({
        target: { files: [tempExtraFile], value: 'fake' },
      } as unknown as Event);
      const tempExtraUrl = `${STORAGE_BASE}/m0n2p-temporal-galeria.png`;

      // Cancelar la edición sin guardar
      component.closeModal();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Ninguna imagen vinculada al producto original fue eliminada
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalledWith(originalMain);
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalledWith(imgA);
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalledWith(imgB);
      expect(productServiceMock.deleteProductImage).not.toHaveBeenCalledWith(imgC);

      // Solo se limpiaron los archivos temporales huérfanos subidos en la sesión cancelada
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledTimes(2);
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledWith(tempMainUrl);
      expect(productServiceMock.deleteProductImage).toHaveBeenCalledWith(tempExtraUrl);
    });
  });
});
