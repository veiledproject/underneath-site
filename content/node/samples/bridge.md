+++
# Shown in the A bridge tab of the panel on blocked networks; built, never a page of its own.
render = false
+++
```js,hl_lines=7 10-13
import { Session } from 'underneath';

const session = new Session({ name: 'my-app' });

// Tries a bridge the user entered, then uses it and nothing else.
export async function useBridge(line) {
  const took = await session.checkBridge(line);
  console.log(`the bridge answered in ${took} ms`);

  await session.setReach({
    mode: 'bridges',
    bridges: [line],
  });
}
```
