+++
# Shown in the fetch tab of the code panel; built, never a page of its own.
render = false
+++
```js,hl_lines=1 3
import { fetch } from 'underneath';

const response = await fetch('https://example.com/');
console.log(response.status, await response.text());
```
