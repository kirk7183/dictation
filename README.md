# Dictation V4

Run English speech recognition locally with Vosk for live text and Whisper Base for a second pass. The included models work without a cloud API key.

## Run

Use Node.js 18 or newer. On Windows, double-click Start.cmd. On other systems run `node server.cjs` and open http://127.0.0.1:8735/ in Chrome or Brave. No npm installation is required. Keep the terminal open and press Ctrl+C to stop the server.

Allow microphone access, select Record and speak for up to two minutes. Select Stop and review the suggested text before copying it. Check names, dates and amounts.

Optional sample buttons appear when you supply your own sample.wav or finance.wav in the project root. Audio files and unused evaluation weights are excluded from Git. See NOTICE.txt for model sources and third-party licenses.
