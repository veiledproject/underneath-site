+++
# Shown on the root's card for Rust; built, never a page of its own.
render = false
+++
```rust
use underneath::net::TcpStream;

let mut stream = TcpStream::connect(&net, ("example.com", 80))
    .await?;
```
