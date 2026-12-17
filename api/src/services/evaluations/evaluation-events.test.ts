import { describe, it } from 'mocha';
import { expect } from 'chai';
import { EvaluationEvents, type EvaluationEvent } from './evaluation-events.js';

const ev = (batchId: string): EvaluationEvent => ({
  type: 'batch_finished',
  batchId,
  stopReason: null,
});

describe('EvaluationEvents', () => {
  it('delivers an event only to listeners of its Batch [unit]', () => {
    const events = new EvaluationEvents();
    const a: string[] = [];
    const b: string[] = [];
    events.subscribe('a', (e) => a.push(e.batchId));
    events.subscribe('b', (e) => b.push(e.batchId));
    events.emit(ev('a'));
    expect([a, b]).to.deep.equal([['a'], []]);
  });

  it('stops delivering after unsubscribe [unit]', () => {
    const events = new EvaluationEvents();
    const got: string[] = [];
    const off = events.subscribe('a', (e) => got.push(e.batchId));
    off();
    events.emit(ev('a'));
    expect(got).to.deep.equal([]);
  });

  it('keeps delivering to other listeners when one throws [unit]', () => {
    const events = new EvaluationEvents();
    const got: string[] = [];
    events.subscribe('a', () => {
      throw new Error('socket closed');
    });
    events.subscribe('a', (e) => got.push(e.batchId));
    events.emit(ev('a'));
    expect(got).to.deep.equal(['a']);
  });
});
