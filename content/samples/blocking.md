+++
# Shown in the Blocking tab of the code panel; built, never a page of its own.
render = false
+++
```rust,hl_lines=1-2 9
use underneath::io::{self, Read, Write};
use underneath::net::blocking::TcpStream;
use underneath::{Config, Session};

fn main() -> io::Result<()> {
    let session = Session::new(Config::new("myapp"))?;
    let net = session.net();

    let mut stream = TcpStream::connect(&net, ("example.com", 80))?;
    stream.write_all(b"GET / HTTP/1.0\r\nHost: example.com\r\n\r\n")?;

    let mut page = Vec::new();
    stream.take(1 << 20).read_to_end(&mut page)?;
    println!("{}", String::from_utf8_lossy(&page));
    Ok(())
}
```
