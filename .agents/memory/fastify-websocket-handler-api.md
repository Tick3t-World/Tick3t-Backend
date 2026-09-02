---
name: Fastify WebSocket handler API
description: Installed Fastify WebSocket plugin callback shape and the runtime failure caused by using an older API shape.
---

WebSocket route handlers receive the WebSocket itself as the first callback argument. Do not treat that argument as a wrapper with a `.socket` property.

**Why:** The older wrapper-style assumption allows authorization and database lookups to succeed, then crashes on the first send. This can look like reconnect or rate-limit trouble because clients repeatedly reconnect after the handler failure.

**How to apply:** For every Fastify WebSocket route, call `send`, `close`, and `on` directly on the first handler argument. Verify lifecycle changes with a real WebSocket connection rather than HTTP injection alone.