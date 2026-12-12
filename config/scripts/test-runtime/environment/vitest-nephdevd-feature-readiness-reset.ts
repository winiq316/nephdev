// A startNephdevd test that fails partway must not leave latches closed: later tests in the worker would wait 10 s.
import { afterEach } from 'vitest'
import { _resetNephdevdFeatureReadinessForTests } from '../../../../src/main/runtime/rpc/startup/nephdevd-readiness'

afterEach(() => {
  _resetNephdevdFeatureReadinessForTests()
})
