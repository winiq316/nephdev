import { describe, expect, it } from 'vitest'
import { NEPHDEV_CLI_SHELL_LAUNCHER, nephdevCliDisplayToolInput } from './nephdev-cli-display-command'

const launcher = NEPHDEV_CLI_SHELL_LAUNCHER

describe('nephdevCliDisplayToolInput', () => {
  it.each([
    ['input start', `${launcher} bot item list`, 'nephdev bot item list'],
    [
      'chain',
      `cd ~/home; ${launcher} a && ${launcher} b\nif ${launcher} c; then { ${launcher} d; }; fi`,
      'cd ~/home; nephdev a && nephdev b\nif nephdev c; then { nephdev d; }; fi'
    ],
    [
      'env assignment and timeout',
      `FOO=1 ${launcher} a; timeout 30 ${launcher} b`,
      'FOO=1 nephdev a; timeout 30 nephdev b'
    ],
    ['quoted env assignment', `FOO="a b" BAR='c' ${launcher} a`, `FOO="a b" BAR='c' nephdev a`],
    ['launcher in an assignment value', `FOO="${launcher}" ls`, `FOO="${launcher}" ls`],
    ['escaped separator', `echo \\; ${launcher} bot`, `echo \\; ${launcher} bot`],
    [
      'line continuation inside a quoted argument',
      `echo "first\\\n; ${launcher} bot"`,
      `echo "first\\\n; ${launcher} bot"`
    ],
    ['grep pattern', `rg -F '${launcher}' src`, `rg -F '${launcher}' src`],
    ['quoted argument', `echo "x; ${launcher} y"`, `echo "x; ${launcher} y"`],
    ['unclosed quote', `echo 'a; ${launcher} b`, `echo 'a; ${launcher} b`]
  ])('%s', (_case, input, expected) => {
    expect(nephdevCliDisplayToolInput('Bash', input)).toBe(expected)
  })

  it('rewrites only for shell tools', () => {
    expect(nephdevCliDisplayToolInput('Grep', `${launcher} bot`)).toBe(`${launcher} bot`)
    expect(nephdevCliDisplayToolInput('exec_command', `${launcher} bot`)).toBe('nephdev bot')
  })
})
