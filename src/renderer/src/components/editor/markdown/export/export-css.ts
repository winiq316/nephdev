// Export needs paper layouts without sticky chrome or hover affordances; keep it independent of live app styles.
export const EXPORT_CSS = `
* { box-sizing: border-box; }

html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #1f2328;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial,
    sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
  font-size: 14px;
  line-height: 1.6;
}

.nephdev-export-root {
  padding: 0;
  max-width: 100%;
}

.nephdev-export-root h1,
.nephdev-export-root h2,
.nephdev-export-root h3,
.nephdev-export-root h4,
.nephdev-export-root h5,
.nephdev-export-root h6 {
  font-weight: 600;
  line-height: 1.25;
  margin-top: 1.5em;
  margin-bottom: 0.5em;
}

.nephdev-export-root h1 { font-size: 1.9em; }
.nephdev-export-root h2 { font-size: 1.5em; }
.nephdev-export-root h3 { font-size: 1.25em; }
.nephdev-export-root h4 { font-size: 1em; }

.nephdev-export-root p,
.nephdev-export-root blockquote,
.nephdev-export-root ul,
.nephdev-export-root ol,
.nephdev-export-root pre,
.nephdev-export-root table {
  margin-top: 0;
  margin-bottom: 1em;
}

.nephdev-export-root a {
  color: #0969da;
  text-decoration: underline;
}

.nephdev-export-root blockquote {
  padding: 0 1em;
  color: #57606a;
  border-left: 0.25em solid #d0d7de;
}

.nephdev-export-root [data-callout] {
  margin: 0 0 1em;
  padding: 0 1em;
  border-left: 0.25em solid var(--callout);
}

.nephdev-export-root [data-callout] > :first-child {
  display: flex;
  align-items: center;
  gap: 0.4em;
  margin-bottom: 0.25em;
  color: var(--callout);
  font-weight: 600;
}

.nephdev-export-root [data-callout] > :first-child svg { width: 1em; height: 1em; }

.nephdev-export-root [data-callout="note"] { --callout: #0969da; }
.nephdev-export-root [data-callout="tip"] { --callout: #1a7f37; }
.nephdev-export-root [data-callout="important"] { --callout: #8250df; }
.nephdev-export-root [data-callout="warning"] { --callout: #9a6700; }
.nephdev-export-root [data-callout="caution"] { --callout: #cf222e; }

.nephdev-export-root code,
.nephdev-export-root pre {
  font-family: "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 0.9em;
}

.nephdev-export-root code {
  background: #f6f8fa;
  padding: 0.2em 0.4em;
  border-radius: 4px;
}

.nephdev-export-root pre {
  background: #f6f8fa;
  padding: 12px 16px;
  border-radius: 6px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.nephdev-export-root pre code {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-size: inherit;
}

.nephdev-export-root table {
  border-collapse: collapse;
  width: 100%;
}

.nephdev-export-root th,
.nephdev-export-root td {
  border: 1px solid #d0d7de;
  padding: 6px 12px;
  text-align: left;
}

.nephdev-export-root th { background: #f6f8fa; }

.nephdev-export-root img,
.nephdev-export-root svg {
  max-width: 100%;
  height: auto;
}

.nephdev-export-root ul,
.nephdev-export-root ol { padding-left: 2em; }

.nephdev-export-root li { margin: 0.25em 0; }

.nephdev-export-root input[type="checkbox"] {
  margin-right: 0.4em;
}

.nephdev-export-root hr {
  border: 0;
  border-top: 1px solid #d0d7de;
  margin: 1.5em 0;
}

/* Why: the export subtree selection already excludes the big chrome (toolbar,
   search bar, etc.), but in-document affordances like the code-copy button
   and preview annotation controls can still leak. Hide the well-known
   offenders as a belt-and-suspenders defense on top of DOM scrubbing. */
.code-block-copy-btn,
.markdown-preview-search,
.markdown-annotation-controls,
.rich-markdown-toolbar,
[data-nephdev-export-hide] {
  display: none !important;
}

.code-block-wrapper { position: static !important; }

@media print {
  pre, code, table, img, svg { page-break-inside: avoid; }
  h1, h2, h3, h4, h5, h6 { page-break-after: avoid; }
}
`
