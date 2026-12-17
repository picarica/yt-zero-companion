// A Blob is backed by the browser's disk store; don't buffer a movie in the JS heap.
let database: Promise<IDBDatabase> | undefined;

async function media<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ytzero-device", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = undefined; reject(request.error); };
  });
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("files", mode);
    const request = action(transaction.objectStore("files"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? new Error("Storage unavailable"));
  });
}

export const readFile = (key: string) => media<Blob | undefined>("readonly", store => store.get(key));
export const saveFile = (key: string, value: Blob) => media("readwrite", store => store.put(value, key));
export const deleteFile = (key: string) => media("readwrite", store => store.delete(key));

export async function videoBlob(response: Response, expected: number | null, onProgress: (size: number, total: number) => void) {
  const type = response.headers.get("Content-Type")?.split(";")[0];
  if (response.status !== 200 || !response.body || (type !== "video/mp4" && type !== "video/webm")) {
    throw new Error("No MP4 or WebM file was returned. Check the server download.");
  }
  const total = expected || Number(response.headers.get("Content-Length")) || 0;
  if (total && navigator.storage?.estimate) {
    const { quota, usage } = await navigator.storage.estimate();
    if (quota && total > quota - (usage ?? 0)) throw new Error("Not enough space. Remove a saved video and retry.");
  }
  let bytes = 0;
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.length;
      onProgress(bytes, total);
      controller.enqueue(chunk);
    },
  }));
  const blob = await new Response(stream, { headers: { "Content-Type": type } }).blob();
  if (!blob.size || (total && blob.size !== total)) throw new Error("Incomplete video. Retry the transfer.");
  return blob;
}