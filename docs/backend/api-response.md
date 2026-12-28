---
title: 接口响应约定
description: 业务接口统一响应结构与前端处理约定
---

# 接口响应约定

后端业务接口统一返回 JSON：

```json
{
  "code": 0,
  "data": {},
  "msg": "ok"
}
```

- `code`: 业务状态码，`0` 表示成功，非 `0` 表示失败。
- `data`: 业务数据。失败时通常为 `null`。
- `msg`: 响应消息。成功默认为 `ok`，失败时放错误原因。

前端请求逻辑以 `code` 判断业务是否成功。当前后端业务失败也会返回 HTTP 200，前端不要只依赖 HTTP 状态码判断结果。

接口连接失败、服务不可达、返回体不是约定 JSON 时，前端按网络或接口异常处理。

## AutoDL 渠道

- `POST /api/ai/autodl/workflows` 使用上述业务响应结构。请求为 `{ baseUrl, workflowId? }`，不传上游 API Key；不带工作流 ID 返回列表，带 ID 返回详情。元数据包含 `uuid`、`name`、`kind` 和详情的 `input_rules`，不返回上游内部节点映射。
- AutoDL 视频继续使用现有 `/api/v1/videos` 创建、查询及任务响应结构。
- `/api/v1/audio/speech` 是 AI 协议代理入口。AutoDL 成功时返回 `{ provider: "autodl", audio_url, mime_type }`；MiniMax 和 TokenDance MiniMax 成功时解码上游 hex，并返回所选格式的音频二进制；失败仍使用现有 `Fail` 业务结构。其他语音协议的响应保持原样。
- 现有 `/api/v1/canvas/audio-tasks` 消费 AutoDL 的上游音频 URL，返回既有任务结构，不新增结果下载或转存。

## 渠道自定传参转译

- 沿用 `/api/v1/images/generations`、`/api/v1/images/edits`、`/api/v1/audio/speech`、`/api/v1/videos` 及现有画布任务入口。命中自定义的账号请求携带 `{ model, n, _parameterTranslation: { kind, variables } }`；视频另携带面板 `seconds`，沿用现有按秒费用计算。`kind` 为 `image`、`video`、`audio`。
- `_parameterTranslation` 是系统内部负载。后端按账号或公共渠道读取保存的原文，转译后只向供应商发送配置里的方法、地址、请求头、查询参数和请求体。
- 图片 JSON 结果归一为 `{ data: [{ url }] }`；音频 URL 归一为 `{ provider: "parameter-translation", audio_url }`。配置直接返回文件时沿用二进制响应及 MIME。失败仍用现有 `Fail` 业务结构。
- 视频沿用现有任务响应，增加 `parameter_translation: true` 标记；私有查询快照和公共渠道脚本不随响应返回。创建、查询、完成和失败均进入现有任务管理，失败不重发默认请求。

## 后台模型测试

- `POST /api/admin/settings/channel-test` 测试 OpenAI 兼容图片模型时需要 `confirmImage: true`，每次请求一张图片。未确认时返回业务错误，不发送生图请求。
- 同步生图成功后 `data.image` 为图片地址或图片数据 URI。聊天和原有专用协议继续返回字符串。前端仅在测试窗口展示预览。

## 用户配置、图片历史与素材

`GET /api/v1/user-config` 及模型和存储配置保存后的响应只包含可用的 `modelConfig`、`storageProvider` 和 `syncCapabilities`。图片历史和素材分别通过 `GET /api/v1/user-data/image-history` 和 `GET /api/v1/user-data/assets` 读取，配置响应不再附带 `imageHistory` 或 `assetData`。画布列表通过 `GET /api/v1/canvas/projects` 独立加载。

## 画布素材原图

已登录用户通过 `GET /api/v1/user-data/asset-image` 读取当前账号的单张原图。请求头 `X-Canvas-Image-Key` 传入本地图片的存储键。成功时直接返回图片二进制，使用 `Cache-Control: private, no-store`。无匹配、存在歧义或校验失败返回 404。接口只读取内嵌文件，封面需与原图的字节数、格式和尺寸相符，不访问外部地址。

历史项目的旧键仅在无直接匹配时使用服务器私有目录 `data/canvas-image-links/`。先用历史快照核验同一账号、旧键和素材 ID。文件名为账号 ID、空字节、旧键拼接后计算的 SHA-256 十六进制值加 `.json`。内容包含 `AssetID`、`StorageKey`（当前键）和 `SHA256`（当前原图字节摘要）。三项必须匹配。只随生产数据备份，禁止提交到代码仓库。

## 生成历史同步

登录后可在 `GET /api/v1/generation-logs/images` 或 `GET /api/v1/generation-logs/videos` 增加 `deleted=1` 查询当前账号尚在保留期内的已删除记录和任务标识，供本机缓存合并时过滤。生图历史保存时，生成结果的内嵌原图先转为私有文件引用，再校验媒体字段、清理任务摘要。历史列表和保存响应不重复返回原图数据。
