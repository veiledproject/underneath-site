+++
# Shown in the Async tab of the code panel; built, never a page of its own.
render = false
+++
```rust,hl_lines=1-2 5 7-8 10-11
use underneath::io::{self, AsyncReadExt, AsyncWriteExt};
use underneath::net::TcpStream;
use underneath::{Config, Session};

#[underneath::main]
async fn main() -> io::Result<()> {
    let session = Session::new(Config::new("myapp"))?;
    let net = session.net();

    let mut stream = TcpStream::connect(&net, ("example.com", 80))
        .await?;
    stream
        .write_all(b"GET / HTTP/1.0\r\nHost: example.com\r\n\r\n")
        .await?;

    // At most 1 MiB of the answer, whatever the server sends.
    let mut page = Vec::new();
    stream.take(1 << 20).read_to_end(&mut page).await?;
    println!("{}", String::from_utf8_lossy(&page));
    Ok(())
}
```
