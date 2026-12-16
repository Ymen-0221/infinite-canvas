import { apiGet, apiPost } from "@/services/api/request";

export type Announcement = {
    enabled: boolean;
    text: string;
    linkText: string;
    linkUrl: string;
    suffix: string;
};

export type AnnouncementSettings = { enabled: boolean; items: Announcement[] };

export function fetchAnnouncements() {
    return apiGet<Announcement[]>("/api/announcements");
}

export function fetchAdminAnnouncements(token: string) {
    return apiGet<{ config: AnnouncementSettings; defaults: AnnouncementSettings }>("/api/admin/announcements", undefined, token);
}

export function saveAdminAnnouncements(token: string, config: AnnouncementSettings) {
    return apiPost<AnnouncementSettings>("/api/admin/announcements", config, token);
}
