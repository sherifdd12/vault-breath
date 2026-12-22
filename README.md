# Vault Breath

A safecracking game you play with your breathing and your pulse.

The vault dial opens and closes slowly. Breathe in as it opens and out as it closes: when your breath follows
the dial, the tumbler turns. Meanwhile a guard is listening. If your pulse climbs above your own calm
baseline, suspicion rises, and it rises twice as fast while the guard is looking. Footsteps and alarms
are there to make your heart jump. Open three tumblers before suspicion reaches 100%.

Built with the [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra)
(`@smartspectra/node-sdk`) in Electron. It uses two live signals from the camera:

| Signal | What it does in the game |
| --- | --- |
| Chest breathing trace | Compared with the dial's breathing guide every frame. A good match turns the tumbler. |
| Pulse rate | Compared with your own baseline from the first 30 seconds. Beats above it raise the guard's suspicion. |
| Breathing rate | Shown on the HUD. |

## Demo video

[Watch the demo (MP4, 1:48)](docs/vault-breath-demo.mp4). It is an **autoplay demo with no camera**:
a script breathes along with the dial and the pulse is simulated, and the screen says so throughout.
In the real game both signals come live from the webcam.

## How the breathing match works

The camera pipeline adds a short delay, and some setups report the breathing trace upside down. So the game:

1. resamples the last 8 seconds of the chest trace at 10 Hz,
2. correlates it with the dial's guide at every lag from 0 to 3 seconds, and keeps the best,
3. during calibration, also checks whether the trace is inverted and flips it if so.

A correlation of 0.25 starts turning the tumbler, and 0.75 or more turns it at full speed. The logic is in
[`src/logic.js`](src/logic.js), with tests in [`test/logic.test.js`](test/logic.test.js).

## Run it

You need Windows x64, macOS (Apple Silicon) or Linux x64, Node.js 22 or newer, a webcam and a free API key
from [physiology.presagetech.com](https://physiology.presagetech.com).

```bash
npm install
cp .env.example .env      # then put your key after PRESAGE_API_KEY=
npm start
```

Sit about an arm's length from the camera with your face and upper chest visible and light on your face.
The game picks a physical camera over virtual ones (ManyCam, OBS), because those post-process frames.

No camera? `npm start -- --keyboard` runs the same game with the Space bar as your breath and a simulated
pulse. It is for testing the game loop, and the screen says so.

Tests: `node test/logic.test.js`

## Camera consent and data handling

- The camera is used only after you tick the consent box and press Start, and only while you play.
- Video frames go to the SmartSpectra SDK on your machine. Vault Breath does not save, upload or share any
  video, image or vital sign. Nothing is written to disk. Closing the window ends everything.
- The SDK authenticates with your Presage API key. See Presage's own privacy policy for what the SDK
  itself sends.
- The API key stays in your local `.env` file, which is git-ignored.
- This is a game. It makes no health claims, its numbers are not medical measurements, and it should not
  be used for any medical decision.

## License

MIT for this repository's code. The SmartSpectra SDK is licensed separately by Presage Technologies.
