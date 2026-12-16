+++
# Shown in the Agent tab of the code panel; built, never a page of its own.
render = false
+++
```js,hl_lines=2 5
import axios from 'axios';
import { Agent } from 'underneath/https';

const { data } = await axios.get('https://example.com/', {
  httpsAgent: new Agent(),
});
console.log(data);
```
