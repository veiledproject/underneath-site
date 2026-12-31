+++
# Shown in the Onion tab of the code panel; built, never a page of its own.
render = false
+++
```rust,hl_lines=10-12 14
use underneath::io::{self, AsyncWriteExt};
use underneath::net::TcpListener;
use underneath::{Config, Session};

#[underneath::main]
async fn main() -> io::Result<()> {
    let session = Session::new(Config::new("myapp"))?;

    // The same key on every run, so the same address.
    let key = session.keep_onion_key("hello")?;
    let addr = key.onion_addr(7000);
    session.add_onion_key(key)?;

    let listener = TcpListener::bind(&session.net(), &addr).await?;
    println!("listening on {addr}");

    loop {
        let (mut stream, _) = listener.accept().await?;
        stream.write_all(b"hello from nowhere\n").await?;
    }
}
```
