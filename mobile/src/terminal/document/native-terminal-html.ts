import { TERMINAL_DOCUMENT_SCRIPT } from './terminal-webview-document-script.generated'
import { TERMINAL_HTML_DOCUMENT_CLOSE } from '../terminal-webview-html/document-close'
import { TERMINAL_HTML_DOCUMENT_SHELL } from '../terminal-webview-html/document-shell'
import type { TerminalFontStyle } from '../preferences/terminal-font-style'
import { terminalBundledFontCss } from '../fonts/terminal-bundled-font-css'

// Generate native script from the same modules embedded pages import.
export const XTERM_HTML = [
  TERMINAL_HTML_DOCUMENT_SHELL,
  TERMINAL_DOCUMENT_SCRIPT,
  TERMINAL_HTML_DOCUMENT_CLOSE
].join('')

// Seed scale/style/visibility in page source before document startup can read them; inline only the picked font.
export function xtermWebViewSource(start: {
  textScale: number
  fontStyle: TerminalFontStyle
  shown: boolean
  webgl?: boolean
}) {
  const startValues =
    `window.__nephdevTerminalTextScale = ${JSON.stringify(start.textScale)};\n` +
    `window.__nephdevTerminalFontStyle = ${JSON.stringify(start.fontStyle)};\n` +
    `window.__nephdevTerminalShown = ${JSON.stringify(start.shown)};\n`
  const webglInit =
    typeof start.webgl === 'boolean'
      ? `window.__nephdevTerminalWebgl = ${JSON.stringify(start.webgl)};\n`
      : ''
  const fontCss = terminalBundledFontCss(start.fontStyle.font)
  const shell = fontCss
    ? TERMINAL_HTML_DOCUMENT_SHELL.replace(
        '</head>',
        () => `<style data-nephdev-terminal-font="${start.fontStyle.font}">${fontCss}</style>\n</head>`
      )
    : TERMINAL_HTML_DOCUMENT_SHELL
  const headValues = `${startValues}${webglInit}`
  return {
    html: [shell, headValues, TERMINAL_DOCUMENT_SCRIPT, TERMINAL_HTML_DOCUMENT_CLOSE].join('')
  }
}
