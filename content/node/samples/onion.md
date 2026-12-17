+++
# Shown in the Onion tab of the code panel; built, never a page of its own.
render = false
+++
```js,hl_lines=1-2 4-5 9
import { Session } from 'underneath';
import { createServer } from 'underneath/http';

const session = new Session({ name: 'my-site' });
const key = await session.keepOnionKey('web');
const server = createServer({ session }, (req, res) => {
  res.end('hello from nowhere\n');
});
server.listen({ port: 80, onion: { key } }, () => {
  console.log(`listening on http://${key.address}/`);
});
```
