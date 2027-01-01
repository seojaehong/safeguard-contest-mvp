// 고치기 전·고친 뒤 사진. 이 브라우저 안에서만 줄이고 보관하며 서버로 보내지 않는다.
// 원본을 다시 그려 JPEG 로 남기므로 찍은 위치 같은 촬영 정보는 함께 남지 않는다.

export const PHOTO_SIDES = ["before", "after"] as const;
export type PhotoSide = (typeof PHOTO_SIDES)[number];
export const PHOTO_LABEL: Record<PhotoSide, string> = { before: "고치기 전", after: "고친 뒤" };
export type StoredPhoto = { bytes: ArrayBuffer; width: number; height: number };
/** 열쇠는 photoKey(문항, 앞뒤) */
export type PhotoMap<T extends StoredPhoto = StoredPhoto> = Readonly<Record<string, T | undefined>>;

export const photoKey = (itemId: string, side: PhotoSide) => `${itemId}/${side}`;

const LONG_SIDE = 1280;

export async function shrinkPhoto(file: Blob): Promise<StoredPhoto> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  if (!jpeg?.size || jpeg.type !== "image/jpeg") throw new Error("JPEG encoding unavailable");
  return { bytes: await jpeg.arrayBuffer(), width: canvas.width, height: canvas.height };
}

const DATABASE = "safeclaw-check-photos";
const STORE = "photos";

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** 점검마다 이름을 앞에 붙여 다른 점검의 사진과 섞이지 않게 한다 */
const range = (scope: string) => IDBKeyRange.bound(`${scope}|`, `${scope}|\uffff`);

export async function loadPhotos(scope: string): Promise<[string, StoredPhoto][]> {
  const keys = await run("readonly", (store) => store.getAllKeys(range(scope)));
  const entries = await Promise.all(keys.map(async (key) => [String(key).slice(scope.length + 1), await run<StoredPhoto | undefined>("readonly", (store) => store.get(key))] as const));
  return entries.flatMap(([key, photo]) => (photo ? [[key, photo] as [string, StoredPhoto]] : []));
}
export const storePhoto = (scope: string, key: string, photo: StoredPhoto) => run("readwrite", (store) => store.put(photo, `${scope}|${key}`));
export const removePhoto = (scope: string, key: string) => run("readwrite", (store) => store.delete(`${scope}|${key}`));
export const clearPhotos = (scope: string) => run("readwrite", (store) => store.delete(range(scope)));
