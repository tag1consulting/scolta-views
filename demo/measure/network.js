/**
 * @file
 * Counts a page's requests from its DevTools protocol events.
 */

/**
 * Starts counting the requests of a CDP session while `counting` is true.
 *
 * A request is from the HTTP cache when Chrome served it from memory or disk;
 * any other went over the wire. One that was cancelled counts the bytes it
 * had received by then.
 */
export function countRequests(session) {
  const counter = { counting: false, requests: new Map() };
  const known = (event) => counter.requests.get(event.requestId);
  session.on('Network.requestWillBeSent', (event) => {
    if (counter.counting && !event.request.url.startsWith('data:')) {
      counter.requests.set(event.requestId, { cached: false, wire: 0, body: 0 });
    }
  });
  session.on('Network.requestServedFromCache', (event) => {
    if (known(event)) {
      known(event).cached = true;
    }
  });
  session.on('Network.responseReceived', (event) => {
    if (known(event) && (event.response.fromDiskCache || event.response.fromPrefetchCache)) {
      known(event).cached = true;
    }
  });
  session.on('Network.dataReceived', (event) => {
    if (known(event)) {
      known(event).body += event.dataLength;
      known(event).wire += event.encodedDataLength || event.dataLength;
    }
  });
  session.on('Network.loadingFinished', (event) => {
    if (known(event)) {
      known(event).wire = event.encodedDataLength;
    }
  });
  return counter;
}

/**
 * The requests counted, over the wire and from the HTTP cache.
 */
export function totals(counter) {
  const requests = [...counter.requests.values()];
  const sum = (list, key) => list.reduce((total, request) => total + request[key], 0);
  const wire = requests.filter((request) => !request.cached);
  const cache = requests.filter((request) => request.cached);
  return {
    wire: { requests: wire.length, bytes: sum(wire, 'wire') },
    cache: { requests: cache.length, bytes: sum(cache, 'body') },
  };
}
