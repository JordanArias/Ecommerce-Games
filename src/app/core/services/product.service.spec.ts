import { TestBed } from '@angular/core/testing';
import { ProductService, normalizeStorageFileName } from './product.service';
import { SupabaseService } from './supabase.service';

describe('ProductService image normalization and storage operations', () => {
  const SUPABASE_ORIGIN = 'https://example.supabase.co';
  const SUPABASE_PUBLIC_BASE = `${SUPABASE_ORIGIN}/storage/v1/object/public/games_imagenes`;

  let uploadMock: ReturnType<typeof vi.fn>;
  let getPublicUrlMock: ReturnType<typeof vi.fn>;
  let removeMock: ReturnType<typeof vi.fn>;
  let existsMock: ReturnType<typeof vi.fn>;
  let listMock: ReturnType<typeof vi.fn>;
  let storageFromMock: ReturnType<typeof vi.fn>;

  function setupService(options?: { includeOrigin?: boolean; omitExists?: boolean }) {
    uploadMock = vi.fn(async (path: string) => ({
      data: { path },
      error: null,
    }));

    getPublicUrlMock = vi.fn((path: string) => ({
      data: { publicUrl: `${SUPABASE_PUBLIC_BASE}/${path}` },
    }));

    removeMock = vi.fn(async (paths: string[]) => ({
      data: paths.map((name) => ({ name })),
      error: null,
    }));

    existsMock = vi.fn(async () => ({
      data: false,
      error: { status: 404, message: 'Not found' },
    }));

    listMock = vi.fn(async () => ({
      data: [],
      error: null,
    }));

    storageFromMock = vi.fn(() => {
      const bucketApi: Record<string, unknown> = {
        upload: uploadMock,
        getPublicUrl: getPublicUrlMock,
        remove: removeMock,
        list: listMock,
      };
      if (!options?.omitExists) {
        bucketApi['exists'] = existsMock;
      }
      return bucketApi;
    });

    const clientMock: Record<string, unknown> = {
      storage: {
        from: storageFromMock,
      },
    };

    if (options?.includeOrigin !== false) {
      clientMock['supabaseUrl'] = SUPABASE_ORIGIN;
    }

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: clientMock,
          },
        },
      ],
    });

    return TestBed.inject(ProductService);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('normalizeStorageFileName', () => {
    it('uses a 5-character alphanumeric unique prefix matching the short naming format', () => {
      const normalized = normalizeStorageFileName('Zapatilla Running.png');

      expect(normalized).toMatch(/^[a-z0-9]{5}-zapatilla-running\.png$/);
    });

    it('removes accents, converts to lowercase, replaces spaces with hyphens, strips special chars, and preserves underscores and extension', () => {
      const normalized = normalizeStorageFileName(
        'Edición Especial_Año 2026 (PS5) #1 ¡Oferta! @100%.PNG'
      );

      expect(normalized).toMatch(/^[a-z0-9]{5}-edicion-especial_ano-2026-ps5-1-oferta-100\.png$/);
    });

    it('handles multiple dots, multiple spaces, diaeresis, and ñ properly', () => {
      const normalized = normalizeStorageFileName(
        '  Pingüino   Ñandú.v2.0  (Final)  .WebP  '
      );

      expect(normalized).toMatch(/^[a-z0-9]{5}-pinguino-nanduv20-final\.webp$/);
    });

    it('falls back to a safe base name when the original name contains only special characters or emojis', () => {
      const normalized = normalizeStorageFileName('🎮🔥$$$###@@@!.jpg');

      expect(normalized).toMatch(/^[a-z0-9]{5}-imagen\.jpg$/);
    });

    it('handles files without an extension cleanly', () => {
      const normalized = normalizeStorageFileName('Carátula Sin Extensión');

      expect(normalized).toMatch(/^[a-z0-9]{5}-caratula-sin-extension$/);
      expect(normalized).not.toContain('.');
    });

    it('generates unique 5-char keys for repeated calls with identical names', () => {
      const keys = Array.from({ length: 20 }, () =>
        normalizeStorageFileName('Imagen Repetida #1.jpg')
      );

      for (const key of keys) {
        expect(key).toMatch(/^[a-z0-9]{5}-imagen-repetida-1\.jpg$/);
      }
      expect(new Set(keys).size).toBe(20);
    });
  });

  describe('uploadProductImage & uploadMultipleProductImages', () => {
    it('normalizes the main image file name with a 5-char prefix and returns the matching public URL', async () => {
      const service = setupService();
      const mainFile = new File(['main'], 'Zapatilla Running Edición Ñ #1.JPG', {
        type: 'image/jpeg',
      });

      const publicUrl = await service.uploadProductImage(mainFile);

      expect(storageFromMock).toHaveBeenCalledWith('games_imagenes');
      expect(uploadMock).toHaveBeenCalledOnce();

      const [uploadedPath, uploadedFile, uploadOptions] = uploadMock.mock.calls[0];
      expect(uploadedFile).toBe(mainFile);
      expect(uploadOptions).toEqual({ upsert: false });
      expect(uploadedPath).toMatch(/^[a-z0-9]{5}-zapatilla-running-edicion-n-1\.jpg$/);
      expect(getPublicUrlMock).toHaveBeenCalledWith(uploadedPath);
      expect(publicUrl).toBe(`${SUPABASE_PUBLIC_BASE}/${uploadedPath}`);
    });

    it('retries with a new 5-char prefix if Supabase reports a duplicate file name (409)', async () => {
      const service = setupService();
      uploadMock
        .mockResolvedValueOnce({
          data: null,
          error: { statusCode: '409', message: 'The resource already exists' },
        })
        .mockImplementationOnce(async (path: string) => ({
          data: { path },
          error: null,
        }));

      const file = new File(['img'], 'Zapatilla Running.png', { type: 'image/png' });
      const publicUrl = await service.uploadProductImage(file);

      expect(uploadMock).toHaveBeenCalledTimes(2);
      const firstPath = uploadMock.mock.calls[0][0] as string;
      const secondPath = uploadMock.mock.calls[1][0] as string;
      expect(firstPath).not.toBe(secondPath);
      expect(publicUrl).toBe(`${SUPABASE_PUBLIC_BASE}/${secondPath}`);
    });

    it('applies the same 5-char prefix normalization and uniqueness to all additional images', async () => {
      const service = setupService();

      const files = [
        new File(['img1'], 'Captura menú principal (100% HD).png', { type: 'image/png' }),
        new File(['img2'], 'Captura menú principal (100% HD).png', { type: 'image/png' }),
        new File(['img3'], 'Diseño_Gráfico + Tráiler [Español].WEBP', { type: 'image/webp' }),
      ];

      const urls = await service.uploadMultipleProductImages(files);

      expect(urls).toHaveLength(3);
      expect(uploadMock).toHaveBeenCalledTimes(3);

      const uploadedPaths = uploadMock.mock.calls.map((call) => call[0] as string);

      for (const path of uploadedPaths) {
        expect(path).toMatch(/^[a-z0-9]{5}-[a-z0-9_-]+\.(png|webp)$/);
      }
      expect(new Set(uploadedPaths).size).toBe(3);

      expect(uploadedPaths[0]).toMatch(/^[a-z0-9]{5}-captura-menu-principal-100-hd\.png$/);
      expect(uploadedPaths[1]).toMatch(/^[a-z0-9]{5}-captura-menu-principal-100-hd\.png$/);
      expect(uploadedPaths[2]).toMatch(/^[a-z0-9]{5}-diseno_grafico-trailer-espanol\.webp$/);

      expect(urls).toEqual(uploadedPaths.map((p) => `${SUPABASE_PUBLIC_BASE}/${p}`));
    });

    it('returns an empty array without calling storage when uploadMultipleProductImages receives an empty list', async () => {
      const service = setupService();

      const urls = await service.uploadMultipleProductImages([]);

      expect(urls).toEqual([]);
      expect(uploadMock).not.toHaveBeenCalled();
    });
  });

  describe('extractStoragePath & deleteProductImage', () => {
    it('deletes the exact storage path generated during upload and returns status deleted', async () => {
      const service = setupService();
      const file = new File(['data'], 'Foto Edición Limitada #2 (Ñ).png', { type: 'image/png' });

      const publicUrl = await service.uploadProductImage(file);
      const [uploadedPath] = uploadMock.mock.calls[0];

      const result = await service.deleteProductImage(publicUrl);

      expect(removeMock).toHaveBeenCalledWith([uploadedPath]);
      expect(result).toMatchObject({
        success: true,
        status: 'deleted',
        filePath: uploadedPath,
      });
    });

    it('decodes URL-encoded filenames with special characters and subfolders accurately', async () => {
      const service = setupService();
      const encodedUrl = `${SUPABASE_PUBLIC_BASE}/productos/edici%C3%B3n%20%231/zapatilla%20(100%25)%20a%C3%B1o.png?width=400#preview`;

      const result = await service.deleteProductImage(encodedUrl);

      expect(removeMock).toHaveBeenCalledWith(['productos/edición #1/zapatilla (100%) año.png']);
      expect(result).toMatchObject({
        success: true,
        status: 'deleted',
        filePath: 'productos/edición #1/zapatilla (100%) año.png',
      });
    });

    it('reports not_found instead of RLS error when remove returns empty data and file no longer exists', async () => {
      const service = setupService();
      removeMock.mockResolvedValueOnce({ data: [], error: null });
      existsMock.mockResolvedValueOnce({ data: false, error: { status: 404, message: 'Not Found' } });

      const result = await service.deleteProductImage(
        `${SUPABASE_PUBLIC_BASE}/a8k2p-zapatilla-running.png`
      );

      expect(removeMock).toHaveBeenCalledWith(['a8k2p-zapatilla-running.png']);
      expect(existsMock).toHaveBeenCalledWith('a8k2p-zapatilla-running.png');
      expect(result).toMatchObject({
        success: true,
        status: 'not_found',
        filePath: 'a8k2p-zapatilla-running.png',
      });
    });

    it('reports permission_denied when remove returns empty data and existence check proves file still exists', async () => {
      const service = setupService();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      removeMock.mockResolvedValueOnce({ data: [], error: null });
      existsMock.mockResolvedValueOnce({ data: true, error: null });

      const result = await service.deleteProductImage(
        `${SUPABASE_PUBLIC_BASE}/a8k2p-zapatilla-running.png`
      );

      expect(result).toMatchObject({
        success: false,
        status: 'permission_denied',
        filePath: 'a8k2p-zapatilla-running.png',
      });
    });

    it('falls back to list() when exists() is unavailable to distinguish not_found vs permission_denied', async () => {
      const service = setupService({ omitExists: true });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      removeMock.mockResolvedValueOnce({ data: [], error: null });
      listMock.mockResolvedValueOnce({
        data: [{ name: 'a8k2p-zapatilla-running.png' }],
        error: null,
      });

      const result = await service.deleteProductImage(
        `${SUPABASE_PUBLIC_BASE}/a8k2p-zapatilla-running.png`
      );

      expect(listMock).toHaveBeenCalledWith('', {
        limit: 100,
        search: 'a8k2p-zapatilla-running.png',
      });
      expect(result).toMatchObject({
        success: false,
        status: 'permission_denied',
        filePath: 'a8k2p-zapatilla-running.png',
      });
    });

    it('classifies explicit Storage permission errors and general Storage errors accurately', async () => {
      const service = setupService();
      vi.spyOn(console, 'error').mockImplementation(() => {});

      removeMock.mockResolvedValueOnce({
        data: null,
        error: { statusCode: '403', message: 'new row violates row-level security policy' },
      });
      const rlsResult = await service.deleteProductImage(`${SUPABASE_PUBLIC_BASE}/a8k2p-1.png`);
      expect(rlsResult).toMatchObject({
        success: false,
        status: 'permission_denied',
        filePath: 'a8k2p-1.png',
      });

      removeMock.mockResolvedValueOnce({
        data: null,
        error: { statusCode: '500', message: 'Internal Storage failure' },
      });
      const storageErrResult = await service.deleteProductImage(`${SUPABASE_PUBLIC_BASE}/a8k2p-2.png`);
      expect(storageErrResult).toMatchObject({
        success: false,
        status: 'storage_error',
        filePath: 'a8k2p-2.png',
      });
    });

    it('does not delete files from other buckets, external URLs, or invalid paths', async () => {
      const service = setupService();
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      const emptyRes = await service.deleteProductImage('');
      expect(emptyRes).toMatchObject({ success: false, status: 'invalid_path', reason: 'empty' });

      const otherBucketRes = await service.deleteProductImage(
        `${SUPABASE_ORIGIN}/storage/v1/object/public/other_bucket/a8k2p-img.png`
      );
      expect(otherBucketRes).toMatchObject({
        success: false,
        status: 'invalid_path',
        reason: 'other_bucket',
      });

      const externalDomainRes = await service.deleteProductImage(
        'https://cdn.other-domain.com/storage/v1/object/public/games_imagenes/a8k2p-img.png'
      );
      expect(externalDomainRes).toMatchObject({
        success: false,
        status: 'invalid_path',
        reason: 'external_url',
      });

      const externalSimpleRes = await service.deleteProductImage(
        'https://cdn.other-domain.com/games_imagenes/a8k2p-img.png'
      );
      expect(externalSimpleRes).toMatchObject({
        success: false,
        status: 'invalid_path',
        reason: 'external_url',
      });

      const malformedEncodingRes = await service.deleteProductImage(
        `${SUPABASE_PUBLIC_BASE}/foto%ZZ.png`
      );
      expect(malformedEncodingRes).toMatchObject({
        success: false,
        status: 'invalid_path',
        reason: 'invalid_path',
      });

      const traversalRes = await service.deleteProductImage(
        `${SUPABASE_PUBLIC_BASE}/..%2Fsecret.png`
      );
      expect(traversalRes).toMatchObject({
        success: false,
        status: 'invalid_path',
        reason: 'invalid_path',
      });

      const missingFileRes = await service.deleteProductImage(`${SUPABASE_PUBLIC_BASE}/`);
      expect(missingFileRes).toMatchObject({
        success: false,
        status: 'invalid_path',
        reason: 'invalid_path',
      });

      expect(removeMock).not.toHaveBeenCalled();
    });
  });
});
