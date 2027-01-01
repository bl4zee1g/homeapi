# steambot

Had to slop this together to easily fetch and parse presence data from my steam profile for my website's steam profile card. Also adds a websocket for it

## Setup

```sh
cp .env.example .env
# fill in bot credentials and API key; chmod 600 .env
bun install
bun run src/index.ts
```
