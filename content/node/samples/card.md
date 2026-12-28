+++
# Shown on the root's card for Node.js; built, never a page of its own.
render = false
+++
```js
import { fetch } from 'underneath';

const response = await fetch('https://example.com/');
console.log(response.status);
```
