import { expect } from 'chai';
import type { Request, Response } from 'express';
import { asyncRoute } from './async-route.js';

describe('routes/v1/async-route', () => {
  it('passes a failed handler to Express so the process survives [unit]', async () => {
    const failure = new Error('no such table');
    const route = asyncRoute(async () => {
      throw failure;
    });

    const passed = await new Promise((resolve) => {
      route({} as Request, {} as Response, resolve);
    });

    expect(passed).to.equal(failure);
  });
});
