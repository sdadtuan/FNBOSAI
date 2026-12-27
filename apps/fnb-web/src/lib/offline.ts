const DB_VERSION = 1;

export type OfflineBill = {
  idempotencyKey: string;
  clientOrderId: string;
  branchId: string;
  orderType: 'DINE_IN' | 'TAKEAWAY';
  lines: {
    menuItemId: string;
    variantId?: string;
    optionIds: string[];
    qty: number;
    name: string;
    unitPrice: number;
  }[];
  clientGrandTotal: number;
  payments: { method: 'CASH'; amount: number; tendered: number }[];
  createdAt: string;
};

function dbName(tenantId: string, branchId: string, deviceId: string) {
  return `fnbosai_pos_${tenantId}_${branchId}_${deviceId}`;
}

function openDb(tenantId: string, branchId: string, deviceId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName(tenantId, branchId, deviceId), DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('menu')) db.createObjectStore('menu');
      if (!db.objectStoreNames.contains('cart')) db.createObjectStore('cart');
      if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'idempotencyKey' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(
  tenantId: string,
  branchId: string,
  deviceId: string,
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | void> {
  const db = await openDb(tenantId, branchId, deviceId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const s = tx.objectStore(store);
    const req = fn(s);
    tx.oncomplete = () => resolve(req ? (req.result as T) : undefined);
    tx.onerror = () => reject(tx.error);
  });
}

export async function cacheMenu(tenantId: string, branchId: string, deviceId: string, menu: unknown) {
  await withStore(tenantId, branchId, deviceId, 'menu', 'readwrite', (s) => s.put(menu, 'current'));
}

export async function readMenu<T>(tenantId: string, branchId: string, deviceId: string) {
  return (await withStore<T>(tenantId, branchId, deviceId, 'menu', 'readonly', (s) => s.get('current'))) as T | undefined;
}

export async function saveCart(tenantId: string, branchId: string, deviceId: string, cart: unknown) {
  await withStore(tenantId, branchId, deviceId, 'cart', 'readwrite', (s) => s.put(cart, 'current'));
}

export async function readCart<T>(tenantId: string, branchId: string, deviceId: string) {
  return (await withStore<T>(tenantId, branchId, deviceId, 'cart', 'readonly', (s) => s.get('current'))) as T | undefined;
}

export async function enqueueBill(tenantId: string, branchId: string, deviceId: string, bill: OfflineBill) {
  await withStore(tenantId, branchId, deviceId, 'queue', 'readwrite', (s) => s.put(bill));
}

export async function listQueue(tenantId: string, branchId: string, deviceId: string) {
  const db = await openDb(tenantId, branchId, deviceId);
  return new Promise<OfflineBill[]>((resolve, reject) => {
    const tx = db.transaction('queue', 'readonly');
    const req = tx.objectStore('queue').getAll();
    req.onsuccess = () => resolve((req.result as OfflineBill[]) || []);
    req.onerror = () => reject(req.error);
  });
}

export async function removeQueued(tenantId: string, branchId: string, deviceId: string, key: string) {
  await withStore(tenantId, branchId, deviceId, 'queue', 'readwrite', (s) => s.delete(key));
}

export function getDeviceId() {
  const key = 'fnb_device_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}
