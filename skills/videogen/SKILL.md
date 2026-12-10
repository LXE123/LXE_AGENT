---
name: videogen
description: 用阿里云百炼 HappyWan 生成视频，包括用文字、起止画面或多种参考素材生成新片，以及编辑和延长已有视频。
---

# 生成与编辑视频

通过 Code Mode 发现 `videogen` 服务的 `aliyun_videogen`。桌面设置中使用阿里云百炼北京地域的 API Key 和业务空间 ID，工具按次读取。独立 CLI 可设置 `DASHSCOPE_API_KEY` 和 `DASHSCOPE_WORKSPACE_ID`。

| 用户意图 | 请求怎么写 |
|---|---|
| 文生视频 | 传 `prompt` 描述主体、动作和镜头。 |
| 从指定画面开始 | 在 `media` 放一张 `first_frame`。 |
| 结束于指定画面 | 放一张 `last_frame`。 |
| 首尾帧过渡 | 首尾各放一张，提示词描述中间动作。 |
| 参考生视频 | 用 `task_type: "reference"`，以 `reference_image`、`reference_video`、`reference_audio` 标明素材用途。提示词可按同类素材的顺序指代「图1」「视频1」「音频1」。 |
| 编辑已有视频 | 用 `task_type: "edit"`，提供原片 `reference_video` 和修改要求；可加入参考图或音频。比例为 `adaptive`，时长为 `-1`。 |
| 延长已有视频 | 用 `task_type: "extend"`，只传视频，在提示词里写向前、向后或双向延长。单向返回新增片段，双向返回完整片段；前者的 `duration` 是新增时长，后者是总时长。 |

每个素材写成 `{type, source}`。可以直接用用户的附件路径、上一轮产物路径、可公开访问的 HTTP(S) URL 或百炼临时 OSS 地址。本地文件由工具上传至百炼临时存储。首尾帧和参考素材分属不同的输入组合。输出支持 480P、720P、1080P，时长支持 2–45 秒或自动（`-1`）；省略时使用服务默认的 1080P 和自动时长。

**一次生成只提交一次。** 比如，先为两张产品图生成过渡：

```js
const [tool] = await searchTools("aliyun_videogen", {namespace: "videogen"});
const result = await tools[tool.name]({
  prompt: "镜头保持固定，盒盖慢慢打开，最后停在表盘上。",
  media: [{type: "first_frame", source: "合盒.png"}, {type: "last_frame", source: "开盒.png"}],
  duration: 5, resolution: "720P"
});
return result.isError ? result.content : result.structuredContent;
```

收到 `PENDING` 或 `RUNNING` 后，继续调用同一个工具，仅传 `{task_id: "上一步返回的 ID"}`。每次查询会短暂等待。直到 `SUCCEEDED`，用结果的 `path` 交付工作区 MP4，并用 `model` 回答型号问题。中断或下载失败时，凭原 ID 继续查询；遇到终止状态则报告实际错误。任务可查询 24 小时。
