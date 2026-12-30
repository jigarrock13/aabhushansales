// Gathers the preview's files into one folder: node mock/make-preview.js <folder>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = process.argv[2];
const copy = (from, to = from) => { fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true }); fs.cpSync(path.join(root, from), path.join(out, to), { recursive: true }); };
for (const f of ['web/screens', 'web/vendor/preact-htm.js', 'web/vendor/jspdf.js', 'web/fonts', 'web/app.js', 'web/api.js', 'web/store.js', 'web/figures.js', 'web/format.js', 'web/ui.js', 'web/charts.js', 'web/pdf.js', 'mock/books.js', 'mock/demo-api.js', 'mock/preview.js', 'server/setup.js']) copy(f);
// The helper serves shared/ inside web/; a plain folder needs it in both places.
copy('shared/gst.js'); copy('shared/gst.js', 'web/shared/gst.js');
// The page that shows the preview sets its own light or dark theme, so the dark colours must answer to that too.
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
const dark = css.match(/@media \(prefers-color-scheme: dark\) \{ :root \{([^}]*)\} \}/)[1], light = css.match(/^:root \{([^}]*)\}/m)[1];
fs.writeFileSync(path.join(out, 'web/styles.css'), `${css}\n:root[data-theme="light"] { ${light} color-scheme: light; }\n:root[data-theme="dark"] { ${dark} color-scheme: dark; }\n`);
fs.writeFileSync(path.join(out, 'index.html'), `<!DOCTYPE html>
<html lang="en-IN">
<head>
  <meta charset="utf-8">
  <title>Tally on phone preview</title>
  <meta name="claude:search" content="Working preview of a phone app for TallyPrime, with invented data for three companies. Shows live sales, money to receive and pay, bank balances and stock, and makes sales bills, receipts, payments and purchase bills. Each company has its own cloth-coloured cover, like a bahi-khata account book.">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <link rel="stylesheet" href="web/styles.css">
</head>
<body>
  <div id="app"></div>
  <script type="module" src="mock/preview.js"></script>
</body>
</html>
`);
