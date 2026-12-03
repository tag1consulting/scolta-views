import { EventEmitter } from 'node:events';
import { countRequests, totals } from '../../demo/measure/network.js';

function counting() {
  const session = new EventEmitter();
  const counter = countRequests(session);
  counter.counting = true;
  const sent = (requestId) => session.emit('Network.requestWillBeSent', { requestId, request: { url: `/${requestId}` } });
  return { session, counter, sent };
}

test('a request cancelled part way counts the bytes it received', () => {
  const { session, counter, sent } = counting();
  sent('done');
  session.emit('Network.dataReceived', { requestId: 'done', dataLength: 900, encodedDataLength: 0 });
  session.emit('Network.loadingFinished', { requestId: 'done', encodedDataLength: 1100 });
  sent('cancelled');
  session.emit('Network.dataReceived', { requestId: 'cancelled', dataLength: 400, encodedDataLength: 0 });
  session.emit('Network.loadingFailed', { requestId: 'cancelled', canceled: true });
  expect(totals(counter).wire).toEqual({ requests: 2, bytes: 1500 });
});

test('a response from the HTTP cache is not counted as over the wire', () => {
  const { session, counter, sent } = counting();
  sent('cached');
  session.emit('Network.requestServedFromCache', { requestId: 'cached' });
  session.emit('Network.dataReceived', { requestId: 'cached', dataLength: 700, encodedDataLength: 0 });
  session.emit('Network.loadingFinished', { requestId: 'cached', encodedDataLength: 0 });
  expect(totals(counter)).toEqual({ wire: { requests: 0, bytes: 0 }, cache: { requests: 1, bytes: 700 } });
});
