# Bliss Rust backend

This is the first compatible Rust service boundary for Bliss. It provides local health and status endpoints without changing the Electron frontend contract. Network clients, OAuth, payments, media search, and Cloudflare workers remain on their existing JavaScript contracts until each endpoint has a Rust implementation and regression coverage.

Run it with `cargo run` and set `BLISS_BACKEND_ADDR` to change the listen address.
