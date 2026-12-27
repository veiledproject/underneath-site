+++
# Shown in the A bridge tab of the panel on blocked networks; built, never a page of its own.
render = false
+++
```rust,hl_lines=11 14
use std::error::Error;
use underneath::bridge::Bridge;
use underneath::{Reach, Session};

/// Tries a bridge the user entered, then uses it and nothing else.
async fn use_bridge(
    session: &Session,
    line: &str,
) -> Result<(), Box<dyn Error>> {
    let bridge: Bridge = line.parse()?;
    let took = session.check_bridge(&bridge).await?;
    println!("The bridge answered in {took:?}");

    session.set_reach(Reach::bridges([bridge])).await?;
    Ok(())
}
```
