"use client";

import { App, Button, Empty, Input, Popconfirm, Spin, Switch, Typography } from "antd";
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { AnnouncementText } from "@/components/layout/announcement-banner";
import { fetchAdminAnnouncements, saveAdminAnnouncements, type Announcement, type AnnouncementSettings } from "@/services/api/announcements";
import { useUserStore } from "@/stores/use-user-store";

const blankAnnouncement = (): Announcement => ({ enabled: true, text: "", linkText: "", linkUrl: "", suffix: "" });

export default function AdminAnnouncementsPage() {
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const client = useQueryClient();
    const queryKey = ["admin-announcements"];
    const { data, isPending, refetch } = useQuery({
        queryKey, queryFn: () => fetchAdminAnnouncements(token), enabled: !!token, staleTime: 0, gcTime: 0,
    });
    const [saving, setSaving] = useState(false);
    const [draft, setDraft] = useState<AnnouncementSettings | null>(null);

    useEffect(() => {
        if (data) setDraft(data.config);
    }, [data]);

    if (isPending) return <div className="p-12 text-center"><Spin /></div>;
    if (!data) return <Empty className="p-12" description="读取顶部广告失败"><Button onClick={() => void refetch()}>重试</Button></Empty>;

    if (!draft) return <div className="p-12 text-center"><Spin /></div>;

    const { defaults } = data;
    const dirty = JSON.stringify(draft) !== JSON.stringify(data.config);
    const save = async () => {
        if (saving) return;
        setSaving(true);
        try {
            const saved = await saveAdminAnnouncements(token, draft);
            client.setQueryData(queryKey, { config: saved, defaults });
            void client.invalidateQueries({ queryKey: ["announcements"] });
            message.success("顶部广告已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败，请重试");
        } finally {
            setSaving(false);
        }
    };
    const change = (next: AnnouncementSettings) => setDraft(next);
    const changeItem = (index: number, patch: Partial<Announcement>) => {
        const items = [...draft.items];
        items[index] = { ...items[index], ...patch };
        change({ ...draft, items });
    };
    const move = (from: number, to: number) => {
        const items = [...draft.items];
        [items[from], items[to]] = [items[to], items[from]];
        change({ ...draft, items });
    };

    return (
        <main className="mx-auto max-w-5xl p-4 md:p-6">
            <header className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ant-color-border-secondary)] pb-5">
                <div>
                    <Typography.Title level={5} style={{ margin: 0 }}>首次进入时显示的顶部广告</Typography.Title>
                    <Typography.Text type="secondary">关闭总开关后，网站不再显示顶部广告</Typography.Text>
                </div>
                <div className="flex items-center gap-3">
                    <Typography.Text>网站显示</Typography.Text>
                    <Switch aria-label="网站显示顶部广告" checked={draft.enabled} disabled={saving} onChange={(enabled) => change({ ...draft, enabled })} />
                    <Button icon={<RotateCcw size={16} />} disabled={saving} onClick={() => change(defaults)}>恢复原广告</Button>
                </div>
            </header>

            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <Typography.Text type="secondary">可设置 {draft.items.length} / 12 条广告，按顺序自动轮播</Typography.Text>
                <div className="flex gap-2">
                <Button icon={<Plus size={16} />} disabled={saving || draft.items.length >= 12} onClick={() => change({ ...draft, items: [...draft.items, blankAnnouncement()] })}>添加广告</Button>
                <Button type="primary" disabled={saving || !dirty} loading={saving} onClick={() => void save()}>保存更改</Button>
                </div>
            </div>

            <div className="divide-y divide-[var(--ant-color-border-secondary)]">
                {draft.items.map((item, index) => (
                    <section key={index} className="py-5">
                        <div className="mb-4 flex items-center gap-2">
                            <Typography.Text strong className="mr-auto">第 {index + 1} 条广告</Typography.Text>
                            <Switch aria-label={"显示第 " + (index + 1) + " 条广告"} checked={item.enabled} disabled={saving} onChange={(enabled) => changeItem(index, { enabled })} />
                            <Button type="text" title="上移" aria-label={"第 " + (index + 1) + " 条上移"} icon={<ArrowUp size={16} />} disabled={saving || index === 0} onClick={() => move(index, index - 1)} />
                            <Button type="text" title="下移" aria-label={"第 " + (index + 1) + " 条下移"} icon={<ArrowDown size={16} />} disabled={saving || index === draft.items.length - 1} onClick={() => move(index, index + 1)} />
                            <Popconfirm title="删除这条广告？" okText="删除" okButtonProps={{ danger: true }} onConfirm={() => change({ ...draft, items: draft.items.filter((_, i) => i !== index) })}>
                                <Button danger type="text" title="删除" aria-label={"删除第 " + (index + 1) + " 条广告"} disabled={saving} icon={<Trash2 size={16} />} />
                            </Popconfirm>
                        </div>
                        <div className="grid gap-x-4 md:grid-cols-2">
                            <label className="mb-4 block text-sm">广告正文
                                <Input.TextArea aria-label={"第 " + (index + 1) + " 条正文"} className="mt-1" autoSize={{ minRows: 2, maxRows: 4 }} maxLength={200} showCount value={item.text} disabled={saving} onChange={(e) => changeItem(index, { text: e.target.value })} />
                            </label>
                            <label className="mb-4 block text-sm">跳转链接文字
                                <Input aria-label={"第 " + (index + 1) + " 条链接文字"} className="mt-1" maxLength={30} placeholder="查看详情" value={item.linkText} disabled={saving} onChange={(e) => changeItem(index, { linkText: e.target.value })} />
                            </label>
                            <label className="mb-4 block text-sm md:col-span-2">跳转地址
                                <Input aria-label={"第 " + (index + 1) + " 条链接地址"} className="mt-1" maxLength={4096} placeholder="https:// 或站内路径，如 /canvas" value={item.linkUrl} disabled={saving} onChange={(e) => changeItem(index, { linkUrl: e.target.value })} />
                            </label>
                            <label className="mb-4 block text-sm md:col-span-2">链接后的文字
                                <Input aria-label={"第 " + (index + 1) + " 条链接后文字"} className="mt-1" maxLength={100} placeholder="可留空" value={item.suffix} disabled={saving} onChange={(e) => changeItem(index, { suffix: e.target.value })} />
                            </label>
                        </div>
                        <div className="rounded-md bg-[var(--ant-color-fill-quaternary)] px-4 py-3 text-center text-sm leading-6">
                            <AnnouncementText item={item} preview />
                        </div>
                    </section>
                ))}
                {!draft.items.length && <Empty className="py-10" description="当前没有广告，清空后不会恢复默认内容" />}
            </div>
        </main>
    );
}
