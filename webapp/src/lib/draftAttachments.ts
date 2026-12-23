import type { ImageAttachment, PickedAttachment } from "../types";

export type DraftAttachments = { images: ImageAttachment[]; files: PickedAttachment[] };

// IndexedDB can store clipboard images that exceed the localStorage quota.
// Serialize reads and writes so a quick tab change sees the last edit.
let database: Promise<IDBDatabase> | undefined;
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("mote.drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("attachments");
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
    request.onblocked = () => {
      database = undefined;
      reject(new Error("IndexedDB open blocked"));
    };
  });
}

let pending = Promise.resolve();
export function draftAttachments(key: string, value?: DraftAttachments) {
  const result = pending.then(async () => {
    const db = await open();
    return new Promise<DraftAttachments | undefined>((resolve, reject) => {
      const tx = db.transaction("attachments", value ? "readwrite" : "readonly");
      const store = tx.objectStore("attachments");
      const read = value ? undefined : store.get(key);
      if (value) {
        if (value.files.length || value.images.length) store.put(value, key);
        else store.delete(key);
      }
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
    });
  });
  pending = result.then(() => {}, () => {});
  return result;
}
