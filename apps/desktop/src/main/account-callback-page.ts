export function accountCallbackPage(outcome: "received" | "incomplete"): string {
  const received = outcome === "received";
  const title = received ? "授权已收到" : "授权未完成";
  const message = received ? "可以关闭此页，返回 LXE Agent。" : "请返回 LXE Agent 查看原因。";

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${title} · LXE Agent</title>
  <style>
    :root {
      color-scheme: light dark;
      --page: #faf9f7; --text: #171716; --muted: #585752;
      --mark: ${received ? "#216743" : "#655e50"};
      --tint: ${received ? "#e2efe7" : "#eeebe4"};
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --page: #1b1b1b; --text: #f5f4ed; --muted: #b4b3ae;
        --mark: ${received ? "#9bd5ab" : "#cfbf9e"};
        --tint: ${received ? "#263b2e" : "#39352d"};
      }
    }
    body {
      margin: 0; min-height: 100vh; min-height: 100svh; display: grid; place-items: center;
      background: var(--page); color: var(--text);
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    main { padding: 32px 20px; text-align: center; }
    .mark {
      display: grid; place-items: center; width: 48px; height: 48px; margin: 0 auto 18px;
      border-radius: 50%; color: var(--mark); background: var(--tint);
    }
    h1 { margin: 0; font-size: 26px; font-weight: 600; line-height: 1.4; }
    p { margin: 8px 0 0; font-size: 15px; line-height: 1.6; color: var(--muted); }
  </style>
</head>
<body>
  <main>
    <span class="mark" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="${received ? "m5 12 4.5 4.5L19 7" : "M7 7l10 10M17 7 7 17"}"/>
      </svg>
    </span>
    <h1>${title}</h1>
    <p>${message}</p>
  </main>
</body>
</html>`;
}
