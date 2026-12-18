import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { deriveTimeoutMs, largeCallTokens } from '../../../src/user/calibration.js';

describe('deriveTimeoutMs', () => {
  it('uses four times the normal call when that is larger [unit]', () => {
    // 100 s x 4 = 400 s; large 60 s x 1.5 = 90 s.
    assert.equal(deriveTimeoutMs({ normalMs: 100_000, largeMs: 60_000 }), 420_000);
  });

  it('uses one and a half times the large call when that is larger [unit]', () => {
    // normal 20 s x 4 = 80 s; large 400 s x 1.5 = 600 s.
    assert.equal(deriveTimeoutMs({ normalMs: 20_000, largeMs: 400_000 }), 600_000);
  });

  it('rounds up to the next 30 seconds [unit]', () => {
    assert.equal(deriveTimeoutMs({ normalMs: 20_001, largeMs: 1 }), 90_000);
  });

  it('never goes below one minute, so a fast model keeps headroom [unit]', () => {
    assert.equal(deriveTimeoutMs({ normalMs: 500, largeMs: 800 }), 60_000);
  });

  it('never goes above thirty minutes, so a hung model cannot stall a Batch for hours [unit]', () => {
    assert.equal(deriveTimeoutMs({ normalMs: 3_600_000, largeMs: 3_600_000 }), 1_800_000);
  });
});

describe('largeCallTokens', () => {
  it('aims at 40k tokens when the context is large or unknown [unit]', () => {
    assert.equal(largeCallTokens(null), 40_000);
    assert.equal(largeCallTokens(131_072), 40_000);
  });

  it('caps at 80% of a smaller context window so the call cannot overflow it [unit]', () => {
    assert.equal(largeCallTokens(8192), 6553);
  });
});
