const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const SIZE = 256;
const SAVE_FILE = './canvas.json';
const HISTORY_FILE = './history.jsonl';
const DEFAULT_COLOR = '#000000';

let canvas;

if (fs.existsSync(SAVE_FILE)) {
  canvas = JSON.parse(fs.readFileSync(SAVE_FILE));
  console.log('Canvas loaded');
} else {
  canvas = Array(SIZE).fill().map(() => Array(SIZE).fill(DEFAULT_COLOR));
  console.log('New canvas created');
}

function saveCanvas() {
  fs.writeFileSync(SAVE_FILE, JSON.stringify(canvas));
}

function logHistory(x, y, color, size, updatesCount) {
  const entry = JSON.stringify({
    timestamp: Date.now(),
    x, y, color, size, updatesCount
  }) + '\n';
  fs.appendFileSync(HISTORY_FILE, entry);
}

app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(__dirname + '/index.html');
});

io.on('connection', (socket) => {
  socket.emit('init', canvas);
  socket.on('paint', ({ x, y, color, size }) => {
    const radius = Math.floor(size / 2);
    const updates = [];

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < SIZE && ny >= 0 && ny < SIZE) {
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist <= radius && canvas[nx][ny] !== color) {
            canvas[nx][ny] = color;
            updates.push({ x: nx, y: ny, color });
          }
        }
      }
    }

    if (updates.length > 0) {
      io.emit('updates', updates);
      saveCanvas();
      logHistory(x, y, color, size, updates.length);
    }
  });
});

const PORT = 8082;
server.listen(PORT, 'localhost', () => {
  console.log(`Server on http://localhost:${PORT}`);
});
