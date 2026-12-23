import { App, Image } from "antd";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { fetchHistoryImage } from "@/services/api/generation-logs";
import { useUserStore } from "@/stores/use-user-store";

export function HistoryImage({ src, alt, className, style, preview = false }: {
    src: string;
    alt: string;
    className: string;
    style?: CSSProperties;
    preview?: boolean;
}) {
    const { message } = App.useApp();
    const token = useUserStore((state) => state.token);
    const container = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false);
    const [open, setOpen] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    const [thumbnail, setThumbnail] = useState("");
    const [original, setOriginal] = useState("");

    useEffect(() => {
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            observer.disconnect();
            setVisible(true);
        }, { rootMargin: "240px" });
        observer.observe(container.current!);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!visible) return;
        const controller = new AbortController();
        let url = "";
        setFailed(false);
        void fetchHistoryImage(src, token, true, controller.signal).then((response) => response.blob()).then((blob) => {
            if (!controller.signal.aborted) setThumbnail(url = URL.createObjectURL(blob));
        }).catch(() => {
            if (!controller.signal.aborted) setFailed(true);
        });
        return () => {
            controller.abort();
            URL.revokeObjectURL(url);
        };
    }, [visible, src, token, attempt]);

    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        let url = "";
        void fetchHistoryImage(src, token, false, controller.signal).then((response) => response.blob()).then((blob) => {
            if (!controller.signal.aborted) setOriginal(url = URL.createObjectURL(blob));
        }).catch(() => {
            if (!controller.signal.aborted) message.error("原图加载失败，请重试");
        });
        return () => {
            controller.abort();
            URL.revokeObjectURL(url);
            setOriginal("");
        };
    }, [open, src, token, message]);

    return (
        <div ref={container} className={className} style={style}>
            {failed ? <button type="button" className="size-full text-xs" onClick={() => setAttempt((n) => n + 1)}>重新加载</button>
                : thumbnail && (preview
                    ? <Image src={thumbnail} preview={{ src: original || thumbnail, onOpenChange: setOpen }} alt={alt} styles={{ root: { display: "block", width: "100%" } }} className="aspect-[4/3] object-cover" />
                    : <img src={thumbnail} alt={alt} className="size-full object-cover" />)}
        </div>
    );
}
