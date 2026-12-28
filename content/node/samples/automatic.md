+++
# Shown in the Automatic tab of the panel on blocked networks; built, never a page of its own.
render = false
+++
```js,hl_lines=5
import { Session, fetch } from 'underneath';

const session = new Session({
  name: 'my-app',
  reach: 'automatic',
});
session.on('trying', ({ way }) => console.log('trying', way));

await session.ready();
console.log('connected by', session.way);

const response = await fetch('https://example.com/', { session });
console.log(response.status);
```
