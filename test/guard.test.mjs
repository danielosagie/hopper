import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fence } from '../src/guard.mjs';

test('the frozen fence releases only approved option GETs and refuses redirects', async () => {
  const requests = new Map();
  const context = {
    on: (event, handler) => requests.set(event, handler),
    route: (_, handler) => { context.dispatch = handler; },
    routeWebSocket: () => {},
  };
  const network = await fence(context, { url: 'https://jobs.lever.co/fixture/aabbccdd-abcd-abcd-abcd-000000000001/apply' });
  network.freeze();
  const lookup = 'https://jobs.lever.co/searchLocations?text=San+Fran';
  const rows = [
    ['GET', lookup, 'xhr', null, 200, 'response'],
    ['GET', lookup, 'xhr', null, 307, 'blocked'],
    ['POST', lookup, 'xhr', 'fake file bytes', 200, 'blocked'],
    ['GET', lookup, 'document', null, 200, 'blocked'],
    ['GET', lookup + '&file=payload', 'xhr', null, 200, 'blocked'],
    ['GET', 'https://example.com/searchLocations?text=San+Fran', 'xhr', null, 200, 'blocked'],
    ['PUT', 'https://files.example.com/upload', 'xhr', 'fake file bytes', 200, 'blocked'],
  ];
  for (const [method, url, resource, data, status, expected] of rows) {
    const request = { method: () => method, url: () => url, postData: () => data, resourceType: () => resource };
    const response = { status: () => status, request: () => request };
    let attemptedRead = false;
    network.recordOptionQuery('San Fran');
    requests.get('request')(request);
    await context.dispatch({
      request: () => request,
      fetch: async options => {
        assert.deepEqual(options, { maxRedirects: 0, timeout: 1100 });
        assert.equal(method, 'GET');
        assert.equal(url, lookup);
        assert.equal(resource, 'xhr');
        attemptedRead = true;
        return response;
      },
      fulfill: async () => requests.get('response')(response),
      abort: async () => {},
      continue: () => assert.fail('Unrestricted navigation through the frozen fence'),
    });
    assert.equal(network.result().requests.at(-1).outcome, expected);
    assert.equal(attemptedRead, method === 'GET' && url === lookup && resource === 'xhr');
  }
  assert.equal(network.result().optionReadsReleased, 1);
  assert.equal(network.result().frozenRequestsReleased, 0);
  assert.equal(network.result().writesReleased, 0);
});
