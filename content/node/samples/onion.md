+++
# Shown in the Onion tab of the code panel; built, never a page of its own.
render = false
+++
```js,hl_lines=1-2 4 10
import { onion } from 'underneath';
import { createServer } from 'underneath/http';

const key = onion.generateKey();

const server = createServer((request, response) => {
  response.end('hello from nowhere\n');
});

server.listen({ port: 80, onion: { key } }, () => {
  console.log(`listening on ${key.address}`);
});
```
