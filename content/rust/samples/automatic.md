+++
# Shown in the Automatic tab of the panel on blocked networks; built, never a page of its own.
render = false
+++
```rust,hl_lines=6
use underneath::net::TcpStream;
use underneath::{Config, Reach, Session, io};

#[underneath::main]
async fn main() -> io::Result<()> {
    let config = Config::new("myapp").reach(Reach::automatic());
    let session = Session::new(config)?;
    let net = session.net();

    // The first connection finds the way.
    let stream = TcpStream::connect(&net, ("example.com", 443))
        .await?;
    println!("Connected by {:?}", session.way());
    drop(stream);
    Ok(())
}
```
