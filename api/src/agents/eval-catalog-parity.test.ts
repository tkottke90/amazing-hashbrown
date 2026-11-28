import { describe, it } from 'mocha';
import { expect } from 'chai';
import { evalTools } from '../../../bin/eval-setup.js';
import { STATIC_CHAT_TOOLS, WAKEUP_TOOLS } from './chat-agent.js';

// Issue #454: suites/tool-calling.yaml asked models to call search_harness_docs
// while the eval tool list never offered it, so scenarios passed or failed for
// reasons unrelated to model behaviour. Every tool production chat binds
// unconditionally must also be offered by the eval harness.

const toolName = (t: { name?: unknown }) => String(t.name);
const evalToolNames = new Set(evalTools.map(toolName));

describe('eval tool catalog parity', () => {
  it(`offers every STATIC_CHAT_TOOLS entry to eval scenarios [unit]`, () => {
    const missing = STATIC_CHAT_TOOLS.map(toolName).filter((n) => !evalToolNames.has(n));

    expect(missing, `tools bound in production chat but absent from evalTools`).to.deep.equal([]);
  });

  it(`offers every WAKEUP_TOOLS entry to eval scenarios [unit]`, () => {
    const missing = WAKEUP_TOOLS.map(toolName).filter((n) => !evalToolNames.has(n));

    expect(missing, `wake-up tools absent from evalTools`).to.deep.equal([]);
  });

  it(`does not register two tools under the same name [unit]`, () => {
    const names = evalTools.map(toolName);
    const dupes = names.filter((n, i) => names.indexOf(n) !== i);

    expect(dupes, `duplicate tool names make bindTools ambiguous`).to.deep.equal([]);
  });
});
