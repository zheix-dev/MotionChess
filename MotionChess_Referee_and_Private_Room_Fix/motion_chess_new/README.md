# Motion Chess — Local AI Edition

A fresh browser-based Motion Chess project. The referee is designed to run locally in the player's browser using Transformers.js and a small Qwen 2.5 instruct model. No OpenAI/Gemini API key is required.

## Run locally

Requirements: Node.js 18+.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## Deploy publicly

This is an Express + Socket.IO web service and can be deployed to Render.

- Build command: `npm install`
- Start command: `npm start`
- Root directory: the folder containing this `package.json`
- Environment variables: none required for the local referee

After deployment, share the public service URL. Players do not install Node.js or download the project to play.

## Local AI notes

The first time a player clicks **Load AI**, the browser downloads the model `onnx-community/Qwen2.5-0.5B-Instruct` through Transformers.js. The loader explicitly requests the Q4F16 quantized model for WebGPU and Q4 for the WASM/CPU fallback. It also runs a short test inference before showing the referee as ready. If WebGPU is unavailable or fails, it tries WASM/CPU. Model download and inference happen in the browser. The model files are hosted by the public model repository and may be cached by the browser.

A compatible modern browser, sufficient memory, and a network connection for the first download are required. A successful model load is shown in the referee status. If loading fails, the app does not substitute fake keyword-based AI. The referee panel now displays the actual initialization error (for example, a CDN/network failure, GPU initialization failure, or insufficient memory) instead of showing only a generic failure message.

## Included in this initial build

- Guest practice against a simple legal-move chess bot
- Standard chess rules through chess.js
- Local AI referee loading and inference attempt
- Multi-turn clarification conversation
- Structured Motion proposal, D20 difficulty, and explicit confirmation
- D20 roll animation and random result
- Effect engine for piece summoning, transformation, teleportation, removal, and temporary sliding movement overrides
- Private room creation/joining and basic Socket.IO state synchronization
- Responsive layout and light/dark theme toggle

## Important current limitations

This is the first functional foundation, not the entire final vision in the master specification.

- The practice bot is a lightweight legal-move opponent, not a strong chess engine.
- Online rooms and state synchronization are implemented as a basic prototype; reconnect recovery, clocks, matchmaking, persistence, and robust conflict resolution still need development and two-browser testing.
- Local AI output quality depends on the downloaded model and device. Structured output is validated, but a small model can misunderstand complex Motions or fail to return valid JSON.
- The effect engine currently supports a defined set of operations. It does not execute arbitrary generated code, and unsupported concepts must be clarified or rejected.
- Special king capture banking, king resummoning exceptions, under-roll rules, creativity scoring, full profile/account systems, match history, spectators, and advanced repetition handling are not yet implemented.
- The current board uses chess.js for normal chess. The custom sliding-movement override is a limited extension and is not a complete general-purpose replacement for chess legality/check analysis.

## Checks

```bash
npm run check
```


### Referee response handling

The browser sends the local Instruct model a native chat-message conversation (so the model's chat template is used), reads the assistant message rather than the full prompt, and retries once with a stricter JSON-only instruction if the first response is not parseable. This is still the same on-device model; there is no remote referee or keyword-based substitute. Permanent/forever movement effects are stored without an expiry and remain active for the rest of the match.

### Private rooms

The home screen has separate **Create private match** and **Join private room** actions. Joining opens the room-code field directly. The room server supports two players per room; board state, active movement effects, and Motion charges are synchronized between connected players.
