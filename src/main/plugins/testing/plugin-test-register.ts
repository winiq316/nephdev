/** `node --import nephdev-test-register.mjs`: installs the plugin test hooks shipped beside it. */
import { register } from 'node:module'

register('./nephdev-test-hooks.mjs', import.meta.url)
