import http from 'node:http';

/**
 * Opens GET /api/v1/events and collects its events as `{event, data}` (data parsed), and comment
 * lines as `{comment}`. Close it when done.
 */
export function readEvents(url) {
  const events = [];
  let buffer = '';
  const req = http.get(url);
  const opened = new Promise((resolve, reject) => {
    req.on('response', (res) => {
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          events.push(parseBlock(buffer.slice(0, end)));
          buffer = buffer.slice(end + 2);
        }
      });
      resolve(res);
    });
    req.on('error', reject);
  });
  return {
    events,
    opened,
    /** The change events so far, as their data. */
    changes: () => events.filter((e) => e.event === 'change').map((e) => e.data),
    close: () => req.destroy(),
  };
}

function parseBlock(block) {
  if (block.startsWith(':')) return { comment: block.slice(1).trim() };
  const fields = Object.fromEntries(
    block.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]),
  );
  return { event: fields.event, data: JSON.parse(fields.data) };
}
