"use client";

import { useState } from "react";
import { Button, Input, Select } from "antd";
import { Copy, Trash2, WandSparkles } from "lucide-react";

import { useCopyText } from "@/hooks/use-copy-text";
import { usePromptOptimizer } from "@/hooks/use-prompt-optimizer";
import type { PromptMode } from "@/services/api/prompt-optimizer";

const promptModes: { value: PromptMode; label: string }[] = [
    { value: "image", label: "图片提示词" },
    { value: "panorama", label: "全景提示词" },
    { value: "video", label: "视频提示词" },
    { value: "audio", label: "音频提示词" },
    { value: "text", label: "通用文本" },
];

export default function PromptOptimizerPage() {
    const [prompt, setPrompt] = useState("");
    const [mode, setMode] = useState<PromptMode>("image");
    const optimizer = usePromptOptimizer(prompt, setPrompt, mode, "prompt-optimizer");
    const copyText = useCopyText();

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-8 sm:py-12">
                <div className="mx-auto max-w-4xl">
                    <header className="mb-8">
                        <div className="mb-3 flex size-11 items-center justify-center rounded-xl bg-muted">
                            <WandSparkles className="size-5" aria-hidden="true" />
                        </div>
                        <h1 className="text-3xl font-semibold tracking-tight">提示词优化</h1>
                        <p className="mt-2 text-sm text-muted-foreground">输入你的想法，让文本模型帮你整理成更清晰、可直接使用的提示词。</p>
                    </header>

                    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
                        <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                            <div>
                                <h2 className="text-sm font-medium">选择提示词类型</h2>
                                <p className="mt-1 text-xs text-muted-foreground">优化方向会根据创作类型调整</p>
                            </div>
                            <Select<PromptMode> className="w-full sm:w-44" value={mode} onChange={setMode} options={promptModes} />
                        </div>

                        <div className="p-4 sm:p-6">
                            <label htmlFor="prompt-optimizer-input" className="mb-3 block text-sm font-medium">输入提示词</label>
                            <Input.TextArea
                                id="prompt-optimizer-input"
                                value={prompt}
                                onChange={(event) => setPrompt(event.target.value)}
                                placeholder="粘贴或输入你想优化的提示词…"
                                autoSize={{ minRows: 10, maxRows: 22 }}
                                maxLength={12000}
                                className="text-base leading-7"
                            />
                        </div>

                        <div className="flex flex-col gap-3 border-t border-border px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                            <span className="text-xs text-muted-foreground">{prompt.length} / 12000 字</span>
                            <div className="flex flex-wrap items-center justify-end gap-2">
                                {prompt && (
                                    <>
                                        <Button size="small" icon={<Copy className="size-3.5" />} onClick={() => copyText(prompt, "提示词已复制")}>复制</Button>
                                        <Button size="small" icon={<Trash2 className="size-3.5" />} onClick={() => setPrompt("")}>清空</Button>
                                    </>
                                )}
                                {optimizer.actions}
                            </div>
                        </div>
                    </section>

                    <p className="mt-4 text-xs leading-5 text-muted-foreground">只会发送当前提示词文本给已配置的文本模型，不会触发生图或视频生成。优化后可撤销并恢复原文。</p>
                </div>
            </main>
        </div>
    );
}
