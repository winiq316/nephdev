// Imported first by nephdevd's entries (esbuild runs it first); the built Electron main and daemon drop
// the same keys from their banner (config/build-plugins/inherited-nephdev-identity-banner.ts).
import { dropInheritedNephdevIdentityEnv } from './inherited-nephdev-identity-env'

dropInheritedNephdevIdentityEnv()
