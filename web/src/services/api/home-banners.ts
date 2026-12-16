import { apiGet, apiPost, apiUpload } from "@/services/api/request";

export type HomeBanner = {
    imageUrl: string;
    alt: string;
    linkUrl: string;
    videoUrl: string;
    enabled: boolean;
};

export type HomeBannerSettings = { enabled: boolean; items: HomeBanner[] };

export async function fetchHomeBanners() {
    return apiGet<HomeBanner[]>("/api/home-banners");
}

export async function fetchAdminHomeBanners(token: string) {
    return apiGet<{ config: HomeBannerSettings; defaults: HomeBannerSettings }>("/api/admin/home-banners", undefined, token);
}

export async function saveAdminHomeBanners(token: string, config: HomeBannerSettings) {
    return apiPost<HomeBannerSettings>("/api/admin/home-banners", config, token);
}

export async function uploadAdminHomeBannerImage(token: string, file: File) {
    return apiUpload<{ url: string }>("/api/admin/home-banners/images", file, token);
}
