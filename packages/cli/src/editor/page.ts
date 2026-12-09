// `pxgraph editor` が返す最小 HTML ページ（SPEC 14.1）。
// 外部 URL は一切読み込まない。

export const EDITOR_HTML = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>pxgraph エディタ</title>
<link rel="stylesheet" href="/editor.css">
</head>
<body>
<div id="root"></div>
<script src="/editor.js"></script>
</body>
</html>
`;
