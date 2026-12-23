import localforage from "localforage";

const logs = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" });
const categories = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_categories" });
const categoryKey = "infinite-canvas:image_generation_categories";

// Keep the object store shared with asset cleanup, but never read another account's entries.
export function imageHistoryStore(userId: string) {
    const prefix = userId ? `account:${encodeURIComponent(userId)}:` : "";
    return {
        userId,
        async values<T>() {
            const keys = (await logs.keys()).filter((key) => prefix ? key.startsWith(prefix) : !key.startsWith("account:"));
            const items = await Promise.all(keys.map((key) => logs.getItem<T>(key)));
            return items.filter((item) => item != null);
        },
        setItem: <T>(id: string, value: T) => logs.setItem(prefix + id, value),
        removeItem: (id: string) => logs.removeItem(prefix + id),
        categories: <T>() => categories.getItem<T[]>(prefix + categoryKey),
        saveCategories: <T>(items: T[]) => categories.setItem(prefix + categoryKey, items),
    };
}
