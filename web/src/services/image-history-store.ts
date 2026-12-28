import { imageLogStore as logs, categoryStore as categories, readyGenerationHistory } from "@/lib/localforage-storage";

const categoryKey = "infinite-canvas:image_generation_categories";

// Keep the object store shared with asset cleanup, but never read another account's entries.
export function imageHistoryStore(userId: string) {
    const prefix = userId ? `account:${encodeURIComponent(userId)}:` : "";
    return {
        userId,
        async values<T>() {
            await readyGenerationHistory();
            const keys = (await logs.keys()).filter((key) => prefix ? key.startsWith(prefix) : !key.startsWith("account:"));
            const items = await Promise.all(keys.map((key) => logs.getItem<T>(key)));
            return items.filter((item) => item != null);
        },
        setItem: <T>(id: string, value: T) => logs.setItem(prefix + id, value),
        removeItem: (id: string) => logs.removeItem(prefix + id),
        async categories<T>() {
            await readyGenerationHistory();
            return categories.getItem<T[]>(prefix + categoryKey);
        },
        saveCategories: <T>(items: T[]) => categories.setItem(prefix + categoryKey, items),
    };
}
