use std::{io::{Read, Write}, net::{TcpListener, TcpStream}, thread};

fn response(stream: &mut TcpStream, status: &str, body: &str) {
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
}

fn handle(mut stream: TcpStream) {
    let mut buf = [0; 2048];
    let _ = stream.read(&mut buf);
    let request = String::from_utf8_lossy(&buf);
    let path = request.split_whitespace().nth(1).unwrap_or("/");
    match path {
        "/health" => response(&mut stream, "200 OK", r#"{"ready":true,"runtime":"rust"}"#),
        "/status" => response(&mut stream, "200 OK", r#"{"service":"bliss-backend","runtime":"rust","version":"0.1.0"}"#),
        _ => response(&mut stream, "404 Not Found", r#"{"error":"not_found"}"#),
    }
}

fn main() {
    let address = std::env::var("BLISS_BACKEND_ADDR").unwrap_or_else(|_| "127.0.0.1:47821".into());
    let listener = TcpListener::bind(address).expect("bind Bliss Rust backend");
    for stream in listener.incoming().flatten() { thread::spawn(|| handle(stream)); }
}
