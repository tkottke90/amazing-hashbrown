import { describe, it } from 'mocha';
import { expect } from 'chai';
import { AIMessage } from '@langchain/core/messages';
import { findLeakedToolCall, classifyTurn } from './leaked-tool-call.js';

const BOUND = new Set(['use_mcp_tools', 'n8n__update_workflow', 'shell_exec']);

// The two real leaks seen in production (GLM-5.3-flash via an OpenAI-compatible provider).
const GLM_LEAK =
  'plus a git state check in parallel:use_mcp_tools<arg_key>toolIds</arg_key><arg_value>["n8n:get_workflow_versions_diff"]</arg_value></tool_call>';
const GLM_UPDATE_LEAK =
  'each publish is versioned:n8n__update_workflow<arg_key>operations</arg_key><arg_value>[{"nodeName":"NWS Points"}]</arg_value>';

describe('agents/leaked-tool-call', () => {
  describe('findLeakedToolCall', () => {
    it(`detects the GLM arg_key/arg_value markup naming a bound tool ${'[unit]'}`, () => {
      expect(findLeakedToolCall(GLM_LEAK, BOUND)).to.deep.equal({
        toolName: 'use_mcp_tools',
        shape: 'arg-markup',
      });
    });

    it(`detects a leaked call to a bound MCP tool by its bound name ${'[unit]'}`, () => {
      expect(findLeakedToolCall(GLM_UPDATE_LEAK, BOUND)?.toolName).to.equal('n8n__update_workflow');
    });

    it(`detects a <tool_call> JSON block naming a bound tool ${'[unit]'}`, () => {
      const text =
        'Running it now <tool_call>{"name":"shell_exec","arguments":{"command":"ls"}}</tool_call>';
      expect(findLeakedToolCall(text, BOUND)).to.deep.equal({
        toolName: 'shell_exec',
        shape: 'tool-call-tag',
      });
    });

    it(`detects a <tool_call> block that uses arg markup instead of JSON ${'[unit]'}`, () => {
      const text =
        '<tool_call>shell_exec<arg_key>command</arg_key><arg_value>ls</arg_value></tool_call>';
      expect(findLeakedToolCall(text, BOUND)?.toolName).to.equal('shell_exec');
    });

    it(`ignores markup that names a tool that is not bound ${'[unit]'}`, () => {
      const text = 'unknown_tool<arg_key>x</arg_key><arg_value>1</arg_value>';
      expect(findLeakedToolCall(text, BOUND)).to.equal(null);
    });

    it(`ignores text that discusses tool syntax without a call shape ${'[unit]'}`, () => {
      const text =
        'You can call shell_exec with a command argument, or use_mcp_tools to enable more tools.';
      expect(findLeakedToolCall(text, BOUND)).to.equal(null);
    });

    it(`ignores a bare <tool_call> mention that names no bound tool ${'[unit]'}`, () => {
      const text =
        'Some models wrap calls as <tool_call>{"name":"other","arguments":{}}</tool_call> tags.';
      expect(findLeakedToolCall(text, BOUND)).to.equal(null);
    });

    it(`reads the text blocks of array content and skips non-text blocks ${'[unit]'}`, () => {
      const content = [
        { type: 'thinking', thinking: GLM_LEAK },
        { type: 'text', text: 'ok' },
      ];
      expect(
        findLeakedToolCall(content, BOUND),
        'reasoning blocks are not the visible message',
      ).to.equal(null);
      const withLeak = [{ type: 'text', text: GLM_LEAK }];
      expect(findLeakedToolCall(withLeak, BOUND)?.toolName).to.equal('use_mcp_tools');
    });

    it(`returns null for empty or non-text content ${'[unit]'}`, () => {
      expect(findLeakedToolCall('', BOUND)).to.equal(null);
      expect(findLeakedToolCall(undefined, BOUND)).to.equal(null);
      expect(findLeakedToolCall([{ type: 'image', data: 'x' }], BOUND)).to.equal(null);
    });
  });

  describe('classifyTurn', () => {
    it(`classifies a turn with leaked markup and no real tool calls as leaked ${'[unit]'}`, () => {
      const turn = classifyTurn(new AIMessage({ content: GLM_LEAK }), BOUND);
      expect(turn.kind).to.equal('leaked');
    });

    it(`classifies leaked markup beside a real tool call as mixed, not leaked ${'[unit]'}`, () => {
      const msg = new AIMessage({
        content: GLM_UPDATE_LEAK,
        tool_calls: [{ id: 'c1', name: 'shell_exec', args: { command: 'ls' } }],
      });
      expect(classifyTurn(msg, BOUND).kind).to.equal('mixed');
    });

    it(`classifies a turn with unparseable provider tool calls as clean, out of scope ${'[unit]'}`, () => {
      const msg = new AIMessage({
        content: GLM_LEAK,
        invalid_tool_calls: [{ id: 'c1', name: 'shell_exec', args: '{bad', error: 'parse' }],
      });
      expect(classifyTurn(msg, BOUND).kind).to.equal('clean');
    });

    it(`classifies an ordinary reply as clean ${'[unit]'}`, () => {
      expect(classifyTurn(new AIMessage({ content: 'All done.' }), BOUND).kind).to.equal('clean');
    });

    it(`classifies a real tool call with no markup as clean ${'[unit]'}`, () => {
      const msg = new AIMessage({
        content: '',
        tool_calls: [{ id: 'c1', name: 'shell_exec', args: {} }],
      });
      expect(classifyTurn(msg, BOUND).kind).to.equal('clean');
    });
  });
});
