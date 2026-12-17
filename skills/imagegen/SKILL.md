---
name: imagegen
description: 用 OpenAI 或火山方舟 Seedream 生成图片，或用附件、本地参考图及上一轮的成图进行编辑、合成和透明背景处理。
metadata:
  name_zh: 图片生成与编辑
---

# 生成与编辑图片

使用 `codemode` 在 `imagegen` MCP 服务中按供应商找工具。默认选 `openai_imagegen`。用户点名 Seedream、豆包生图或火山方舟时选 `volcengine_imagegen`。沿用用户指定的供应商完成后续修改，用户也可以要求换供应商继续改同一张图。

- **OpenAI** 默认 Flare，适合快速迭代。用户指定 Sunburst 时传 `model: "gpt-image-2.6-sunburst"`，适合更精细的细节、构图和编辑。用户指定渲染质量时传 `quality`，支持 `auto`、`low`、`medium`、`high`、`xhigh`、`max`。尺寸可用 `auto` 或像素宽高。最多 16 张参考图。
- **火山方舟** 使用 Seedream 5.5，生图和改图时默认关闭「AI 生成」可见水印。可传 `size: "1K"`、`"1.5K"`、`"2K"` 或具体像素宽高，省略时由方舟使用默认尺寸。最多 10 张参考图。
- **命名**时用 `filename` 传文件名，省略目录和扩展名。优先沿用用户指定的名字，否则用用户的语言按主体和用途取短名。多张图用不同的场景或版本区分，如 `粉色表带-佩戴效果`、`粉色表带-白底主图`。
- **生图**时用 `prompt` 说明主体、用途和画面要求。需要透明 PNG 时传 `transparent_background: true`。
- **改图**把原图路径按顺序放入 `referenced_image_paths`，并在提示中说明每张图的角色、要修改和保留的细节。两个工具都接收 PNG、JPEG 和 WebP。继续修改时直接使用对应产物的 `path`，包括另一家供应商的输出。

例如，用 Seedream 给已有商品换背景时，在 Code Mode 中执行：

```js
const name = "mcp__imagegen__volcengine_imagegen";
const result = await tools[name]({
  filename: "商品-白底主图",
  prompt: "把背景改成白色摄影棚，保留商品轮廓、标签文字和拍摄角度。",
  referenced_image_paths: ["/实际路径/商品.png"],
});
return result.isError ? result.content : result.structuredContent;
```

两个工具都返回实际型号 `model` 和 PNG 的绝对路径 `path`。重名时工具会追加 `-2`、`-3` 等序号。用实际返回的 `path` 提供文件链接，需要检查画面时再读取图片。用户询问所用型号时，以对应调用的结果为准。
