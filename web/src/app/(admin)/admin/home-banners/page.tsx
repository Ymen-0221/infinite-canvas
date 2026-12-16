"use client";

import { App, Button, Empty, Form, Input, Modal, Popconfirm, Segmented, Spin, Switch, Tag, Typography, Upload } from "antd";
import { ArrowDown, ArrowUp, ExternalLink, ImageOff, ImagePlus, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { fetchAdminHomeBanners, saveAdminHomeBanners, uploadAdminHomeBannerImage, type HomeBanner, type HomeBannerSettings } from "@/services/api/home-banners";
import { useUserStore } from "@/stores/use-user-store";

const actions = ["仅展示", "打开链接", "播放视频"];
const emptyBanner: HomeBanner = { imageUrl: "", alt: "", linkUrl: "", videoUrl: "", enabled: true };
const actionOf = (item: HomeBanner) => item.videoUrl ? actions[2] : item.linkUrl ? actions[1] : actions[0];

function validAddress(value: string) {
    if (!value || /[\\\r\n\t]/.test(value)) return false;
    if (value.startsWith("/")) return !value.startsWith("//");
    try {
        const url = new URL(value);
        return /^https?:\/\//i.test(value) && !url.username && !url.password;
    } catch {
        return false;
    }
}

function BannerPreview({ src, alt }: { src: string; alt: string }) {
    const [failed, setFailed] = useState("");
    return (
        <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-[var(--ant-color-fill-secondary)]">
            {src && failed !== src ? (
                <img src={src} alt={alt} className="size-full object-cover" onError={() => setFailed(src)} />
            ) : (
                <span className="flex items-center gap-2 text-xs text-[var(--ant-color-text-secondary)]">
                    <ImageOff size={16} />{src ? "图片无法显示" : "图片预览"}
                </span>
            )}
        </div>
    );
}

export default function AdminHomeBannersPage() {
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const client = useQueryClient();
    const queryKey = ["admin-home-banners"];
    const { data, isPending, refetch } = useQuery({
        queryKey, queryFn: () => fetchAdminHomeBanners(token), enabled: !!token, staleTime: 0, gcTime: 0,
    });
    const [saving, setSaving] = useState(false);
    const [draft, setDraft] = useState<HomeBanner | null>(null);
    const [index, setIndex] = useState(0);
    const [action, setAction] = useState(actions[0]);
    const [file, setFile] = useState<File>();
    const [preview, setPreview] = useState("");

    useEffect(() => {
        if (!file) return;
        const src = URL.createObjectURL(file);
        setPreview(src);
        return () => URL.revokeObjectURL(src);
    }, [file]);

    if (isPending) return <div className="p-12 text-center"><Spin /></div>;
    if (!data) return <Empty className="p-12" description="读取轮播图失败"><Button onClick={() => void refetch()}>重试</Button></Empty>;

    const { config, defaults } = data;
    const { items } = config;
    const visible = items.filter((item) => item.enabled).length;
    const save = async (next: HomeBannerSettings, upload?: File) => {
        if (saving) return;
        setSaving(true);
        try {
            if (upload) {
                const image = new Image();
                image.src = preview;
                await image.decode().catch(() => { throw new Error("无法读取图片，请重新选择"); });
                const { url } = await uploadAdminHomeBannerImage(token, upload);
                next.items[index] = { ...next.items[index], imageUrl: url };
            }
            const saved = await saveAdminHomeBanners(token, next);
            client.setQueryData(queryKey, { config: saved, defaults });
            void client.invalidateQueries({ queryKey: ["home-banners"] });
            setDraft(null);
            setFile(undefined);
            message.success("首页轮播图已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败，请重试");
        } finally {
            setSaving(false);
        }
    };

    const move = (from: number, to: number) => {
        const next = [...items];
        [next[from], next[to]] = [next[to], next[from]];
        void save({ ...config, items: next });
    };

    const edit = (position: number) => {
        const banner = items[position] || emptyBanner;
        setIndex(position);
        setDraft(banner);
        setAction(actionOf(banner));
        setFile(undefined);
        setPreview("");
    };

    const submit = () => {
        if (!draft) return;
        const imageUrl = draft.imageUrl.trim();
        const linkUrl = action === actions[1] ? draft.linkUrl.trim() : "";
        const videoUrl = action === actions[2] ? draft.videoUrl.trim() : "";
        if (!file && !validAddress(imageUrl)) return void message.warning("请上传图片或填写有效的图片网址");
        if (action !== actions[0] && !validAddress(linkUrl || videoUrl)) return void message.warning("请填写有效的链接或视频地址");
        const next = [...items];
        next[index] = { ...draft, imageUrl, linkUrl, videoUrl, alt: draft.alt.trim() || file?.name.slice(0, 100) || "" };
        void save({ ...config, items: next }, file);
    };

    return (
        <main className="mx-auto max-w-6xl p-4 md:p-6">
            <div className="overflow-hidden rounded-xl border border-[var(--ant-color-border-secondary)] bg-[var(--ant-color-bg-container)]">
                <header className="flex flex-wrap items-center justify-between gap-4 p-5">
                    <div>
                        <div className="flex items-center gap-3">
                            <span className="text-base font-semibold">在首页显示轮播图</span>
                            <Switch aria-label="显示首页轮播图" checked={config.enabled} disabled={saving} onChange={(enabled) => void save({ ...config, enabled })} />
                        </div>
                        <Typography.Text type="secondary">
                            {config.enabled ? "已显示 " + visible + " / " + items.length + " 张，按下方顺序展示" : "已关闭，所有图片和顺序均保留"}
                        </Typography.Text>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button type="text" icon={<ExternalLink size={15} />} href="/" target="_blank" rel="noreferrer">查看首页</Button>
                        <Popconfirm title="恢复原来的六张轮播图？" description="当前列表和顺序将被替换，并重新开启展示。" okText="恢复" onConfirm={() => save(defaults)}>
                            <Button disabled={saving} icon={<RotateCcw size={15} />}>恢复默认</Button>
                        </Popconfirm>
                        <Button type="primary" icon={<Plus size={16} />} disabled={saving || items.length >= 30} onClick={() => edit(items.length)}>新增轮播图</Button>
                    </div>
                </header>
                {!items.length && <Empty className="py-12" description="暂无轮播图，首页已隐藏此区域" />}
                {items.map((item, i) => (
                    <section key={i} className="flex flex-wrap items-center gap-4 border-t border-[var(--ant-color-border-secondary)] px-5 py-4">
                        <span className="text-xs tabular-nums text-[var(--ant-color-text-tertiary)]">{String(i + 1).padStart(2, "0")}</span>
                        <button type="button" className="w-36 cursor-pointer xl:w-44" disabled={saving} onClick={() => edit(i)} aria-label={"更换第 " + (i + 1) + " 张图片"}>
                            <BannerPreview key={item.imageUrl} src={item.imageUrl} alt={item.alt} />
                        </button>
                        <div className="min-w-32 flex-1 space-y-2">
                            <div className="truncate font-medium" title={item.alt}>{item.alt}</div>
                            <div className="flex items-center gap-1">
                                <Tag>{actionOf(item)}</Tag>
                                <span className="truncate text-xs text-[var(--ant-color-text-secondary)]">{item.linkUrl || item.videoUrl}</span>
                            </div>
                        </div>
                        <div className="ml-auto flex flex-wrap items-center gap-1.5">
                            <Switch aria-label={"展示第 " + (i + 1) + " 张"} checkedChildren="展示" unCheckedChildren="隐藏" checked={item.enabled} disabled={saving}
                                onChange={(enabled) => void save({ ...config, items: items.map((row, j) => j === i ? { ...row, enabled } : row) })} />
                            <Button type="text" title="上移" aria-label="上移" icon={<ArrowUp size={16} />} disabled={saving || i === 0} onClick={() => move(i, i - 1)} />
                            <Button type="text" title="下移" aria-label="下移" icon={<ArrowDown size={16} />} disabled={saving || i === items.length - 1} onClick={() => move(i, i + 1)} />
                            <Button disabled={saving} onClick={() => edit(i)}>编辑</Button>
                            <Popconfirm title="从首页轮播列表移除这张图片？" okText="删除" okButtonProps={{ danger: true }} onConfirm={() => save({ ...config, items: items.filter((_, j) => j !== i) })}>
                                <Button danger type="text" title="删除" aria-label="删除" disabled={saving} icon={<Trash2 size={16} />} />
                            </Popconfirm>
                        </div>
                    </section>
                ))}
            </div>
            {draft && (
                <Modal open title={index === items.length ? "新增轮播图" : "编辑轮播图"} okText="保存" confirmLoading={saving} onOk={submit}
                    onCancel={() => { if (!saving) { setDraft(null); setFile(undefined); } }}>
                    <Form layout="vertical" requiredMark={false} disabled={saving}>
                        <div className="mx-auto my-4 max-w-80">
                            <BannerPreview src={file ? preview : validAddress(draft.imageUrl.trim()) ? draft.imageUrl.trim() : ""} alt={draft.alt} />
                        </div>
                        <Form.Item label="轮播图片" extra="建议比例 16:9，支持 JPG、PNG、WebP 和 GIF，最大 8 MB。上传的图片可通过网址公开访问。">
                            <div className="flex gap-2">
                                <Upload accept="image/jpeg,image/png,image/webp,image/gif" showUploadList={false} beforeUpload={(item) => {
                                    if (item.size > 8 * 1024 * 1024) message.error("图片不能超过 8 MB");
                                    else if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(item.type)) message.error("不支持此图片格式");
                                    else setFile(item);
                                    return Upload.LIST_IGNORE;
                                }}>
                                    <Button icon={<ImagePlus size={16} />}>上传图片</Button>
                                </Upload>
                                {file ? (
                                    <div className="flex min-w-0 flex-1 items-center">
                                        <span className="truncate">{file.name}</span>
                                        <Button type="link" onClick={() => setFile(undefined)}>撤销选择</Button>
                                    </div>
                                ) : (
                                    <Input aria-label="图片网址" maxLength={4096} placeholder="或粘贴图片网址" allowClear value={draft.imageUrl} onChange={(e) => setDraft({ ...draft, imageUrl: e.target.value })} />
                                )}
                            </div>
                        </Form.Item>
                        <Form.Item label="图片描述">
                            <Input aria-label="图片描述" placeholder="用于后台识别和读屏，首页不会叠加文字" maxLength={100} value={draft.alt} onChange={(e) => setDraft({ ...draft, alt: e.target.value })} />
                        </Form.Item>
                        <Form.Item label="点击图片时">
                            <Segmented options={actions} value={action} onChange={setAction} />
                        </Form.Item>
                        {action === actions[1] && <Form.Item label="跳转地址"><Input aria-label="跳转地址" placeholder="https:// 或站内路径，如 /canvas" maxLength={4096} value={draft.linkUrl} onChange={(e) => setDraft({ ...draft, linkUrl: e.target.value })} /></Form.Item>}
                        {action === actions[2] && <Form.Item label="视频地址"><Input aria-label="视频地址" placeholder="填写可直接播放的视频网址" maxLength={4096} value={draft.videoUrl} onChange={(e) => setDraft({ ...draft, videoUrl: e.target.value })} /></Form.Item>}
                        <Form.Item label="在轮播中展示"><Switch aria-label="在轮播中展示" checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} /></Form.Item>
                    </Form>
                </Modal>
            )}
        </main>
    );
}
