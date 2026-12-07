# Build multi-estágio enxuto para o Noto Harness
FROM rust:1-slim-bookworm AS builder

WORKDIR /app
COPY Cargo.toml Cargo.lock* ./
COPY src ./src
COPY migrations ./migrations

RUN cargo build --release --bin noto-harness

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/target/release/noto-harness /usr/local/bin/noto-harness
COPY migrations ./migrations

EXPOSE 8080
CMD ["noto-harness"]
