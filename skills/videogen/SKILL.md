---
name: videogen
description: 用阿里云百炼 HappyWan 生成视频，包括用文字、起止画面或多种参考素材生成新片，以及编辑和延长已有视频。
metadata:
  name_zh: 视频生成与编辑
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

每个素材写成 `{type, source}`。可以直接用用户的附件路径、上一轮产物路径、可公开访问的 HTTP(S) URL 或百炼临时 OSS 地址。本地文件由工具上传至百炼临时存储。首尾帧和参考素材分属不同的输入组合。工具默认输出 720P，也可以按用户要求指定 480P 或 1080P。时长默认为自动（`-1`），可指定为 2–45 秒。

首次提交时用 `filename` 传成片文件名，省略目录和扩展名。优先沿用用户指定的名字，否则用用户的语言按主体和用途取短名。多个版本可用镜头或内容区分，如 `手表-开盒特写`、`手表-佩戴演示`。

**一次生成只提交一次。** 下面用两张产品图生成过渡。

```js
const [tool] = await searchTools("aliyun_videogen", {namespace: "videogen"});
const result = await tools[tool.name]({
  filename: "手表-开盒特写",
  prompt: "镜头保持固定，盒盖慢慢打开，最后停在表盘上。",
  media: [{type: "first_frame", source: "合盒.png"}, {type: "last_frame", source: "开盒.png"}],
  duration: 5
});
return result.isError ? result.content : result.structuredContent;
```

收到 `PENDING` 或 `RUNNING` 后，继续调用同一个工具，仅传 `{task_id: "上一步返回的 ID"}`。工具会沿用首次提交的文件名，重名时追加 `-2`、`-3` 等序号。每次查询会短暂等待。收到 `SUCCEEDED` 后，用实际返回的 `path` 交付工作区 MP4，并用 `model` 回答型号问题。中断或下载失败时，凭原 ID 继续查询。遇到终止状态则报告实际错误。任务可查询 24 小时。
