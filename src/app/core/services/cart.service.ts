import { Injectable, signal, computed, effect, inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { CartItem } from '../models/cart.model';

/**
 * Servicio central para la gestión del carrito de compras.
 * Proporciona métodos reactivos para añadir, eliminar y actualizar productos,
 * persistiendo el estado en localStorage.
 */
@Injectable({
  providedIn: 'root',
})
export class CartService {
  private readonly STORAGE_KEY = 'game_store_cart';
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  /**
   * Estado privado del carrito (Signal).
   * @private
   */
  private _cartItems = signal<CartItem[]>(this.loadCartFromStorage());

  constructor() {
    effect(() => {
      this.saveCartToStorage(this._cartItems());
    });
  }

  /**
   * Items del carrito expuestos como Readonly para evitar mutaciones externas.
   */
  public items = this._cartItems.asReadonly();

  /**
   * Subtotal calculado de todos los productos en el carrito.
   */
  public subtotal = computed(() => {
    return this._cartItems().reduce((total, item) => total + (item.price * item.quantity), 0);
  });

  /**
   * Total final de la orden (Sin impuestos, solo subtotal por solicitud del usuario).
   */
  public total = computed(() => {
    return this.subtotal();
  });

  /**
   * Cantidad total de artículos individuales en el carrito.
   */
  public itemCount = computed(() => {
    return this._cartItems().reduce((total, item) => total + item.quantity, 0);
  });

  /**
   * Añade un producto al carrito o incrementa su cantidad si ya existe.
   * @param item Datos del producto a añadir.
   */
  public addToCart(item: Omit<CartItem, 'quantity'>): void {
    this._cartItems.update(items => {
      const existing = items.find(i => i.id === item.id);
      if (existing) {
        return items.map(i => i === existing ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [...items, { ...item, quantity: 1 }];
    });
  }

  /**
   * Elimina un producto del carrito por su ID.
   * @param id ID del producto.
   */
  public removeFromCart(id: string): void {
    this._cartItems.update(items => items.filter(i => i.id !== id));
  }

  /**
   * Actualiza la cantidad de un producto específico (mínimo 1).
   * Para eliminar un producto se debe usar removeFromCart.
   * @param id ID del producto.
   * @param quantity Nueva cantidad.
   */
  public updateQuantity(id: string, quantity: number): void {
    if (quantity < 1) {
      return;
    }
    this._cartItems.update(items =>
      items.map(i => i.id === id ? { ...i, quantity } : i)
    );
  }

  /**
   * Vacía completamente el carrito.
   */
  public clearCart(): void {
    this._cartItems.set([]);
  }

  /**
   * Genera un enlace de WhatsApp con el resumen de la orden.
   * @returns URL de WhatsApp pre-llenada.
   */
  public generateWhatsAppLink(): string {
    const phone = 'tu-numero';
    const itemsText = this._cartItems()
      .map(item => {
        const subtotal = (item.price * item.quantity).toFixed(2);
        const name = item.name.trim();
        return `  • *[${item.quantity}x]* *${name}*\n      Precio: *$${subtotal}*`;
      })
      .join('\n\n');

    const message = `Hola, quisiera comprar los siguientes productos:\n\n${itemsText}\n\n*Total:* $${this.total().toFixed(2)}`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  }

  private loadCartFromStorage(): CartItem[] {
    if (!this.isBrowser) {
      return [];
    }
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveCartToStorage(items: CartItem[]): void {
    if (!this.isBrowser) {
      return;
    }
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignorar errores de cuota o almacenamiento bloqueado (ej. navegación privada)
    }
  }
}
