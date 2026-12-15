"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { App, Button, Tooltip } from "antd";
import { LoaderCircle, Sparkles, Undo2 } from "lucide-react";
import { CreditSymbol, requestCreditCost } from "@/constant/credits";
import { optimizePrompt, promptTextConfig, type PromptMode } from "@/services/api/prompt-optimizer";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";

export function usePromptOptimizer(prompt: string, onChange: (value: string) => void, mode: PromptMode, scope = "", disabled = false) {
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const textConfig = useMemo(() => promptTextConfig(config), [config]);
    const modelCosts = useConfigStore((state) => state.publicSettings?.modelChannel.modelCosts);
    const credits = textConfig ? requestCreditCost({ channelMode: config.channelMode, modelCosts, model: textConfig.model }) : 0;
    const optimizeButton = useRef<HTMLButtonElement>(null);
    const request = useRef<AbortController | null>(null);
    const [optimizing, setOptimizing] = useState(false);
    const [undo, setUndo] = useState<{ original: string; result: string; scope: string } | null>(null);
    const cancel = () => request.current?.abort();

    // 输入、切换节点或关闭编辑器后，即使上游继续返回内容也不能覆盖新稿。
    useLayoutEffect(() => {
        if (undo && (undo.scope !== scope || undo.result !== prompt)) setUndo(null);
        return () => request.current?.abort();
    }, [prompt, scope, mode, disabled, undo]);

    const run = async () => {
        if (request.current || disabled || !prompt.trim()) return;
        const { isAiConfigReady, openConfigDialog } = useConfigStore.getState();
        if (!textConfig || !isAiConfigReady(textConfig, textConfig.model)) {
            message.warning("请先在全局配置中选择可用的文本模型");
            openConfigDialog(false);
            return;
        }
        const controller = new AbortController();
        request.current = controller;
        setOptimizing(true);
        try {
            const result = await optimizePrompt(textConfig, mode, prompt, controller.signal);
            if (controller.signal.aborted) return;
            if (result === prompt.trim()) {
                message.info("提示词无需调整");
                return;
            }
            setUndo({ original: prompt, result, scope });
            onChange(result);
        } catch (error) {
            if (!controller.signal.aborted) message.error(error instanceof Error ? error.message : "优化失败，已保留原提示词");
        } finally {
            request.current = null;
            setOptimizing(false);
        }
    };

    const tip = !prompt.trim() ? "输入提示词后可优化" : textConfig ? "使用 " + textConfig.model + " 优化，仅发送提示词文本" : "配置文本模型后可优化";
    const actions = (
        <div className="flex items-center justify-end gap-1">
            {undo && !optimizing && (
                <Button type="text" size="small" disabled={disabled} icon={<Undo2 className="size-3.5" />} onClick={() => {
                    optimizeButton.current?.focus();
                    onChange(undo.original);
                }}>撤销优化</Button>
            )}
            <Tooltip title={optimizing ? "取消后保留原文，已发出的请求可能仍会计费" : tip}>
                <Button
                    ref={optimizeButton}
                    type="text"
                    size="small"
                    disabled={disabled || !prompt.trim()}
                    icon={optimizing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                    onClick={optimizing ? cancel : run}
                    aria-label={optimizing ? "取消优化" : "优化提示词"}
                >
                    {optimizing ? "优化中 · 取消" : "优化提示词"}
                    {!optimizing && credits > 0 && <span className="inline-flex items-center gap-0.5 text-xs tabular-nums" title={credits + " 积分"}><CreditSymbol />{credits}</span>}
                </Button>
            </Tooltip>
        </div>
    );
    return { actions, optimizing, cancel };
}
