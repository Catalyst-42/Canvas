const { WIDTH, HEIGHT, rgbToHex } = require('./canvas');

const PAINT_RECORD_SIZE = 6;
const UPDATE_RECORD_SIZE = 5;
const MAX_POINTS_PER_MESSAGE = WIDTH * HEIGHT;

function getPaintBuffer(payload) {
    if (Buffer.isBuffer(payload))
        return payload;

    if (payload instanceof Uint8Array)
        return Buffer.from(
            payload.buffer,
            payload.byteOffset,
            payload.byteLength
    );

    if (payload instanceof ArrayBuffer)
        return Buffer.from(payload);

    return null;
}

function decodePaintMessage(payload) {
    const buffer = getPaintBuffer(payload);

    if (!buffer || buffer.length == 0)
        return [];

    if (buffer.length % PAINT_RECORD_SIZE != 0)
        return null;

    const count = buffer.length / PAINT_RECORD_SIZE;

    if (count > MAX_POINTS_PER_MESSAGE)
        return null;

    const points = [];
    for (let i = 0; i < buffer.length; i += PAINT_RECORD_SIZE) {
        const x = buffer[i];
        const y = buffer[i + 1];
        const r = buffer[i + 2];
        const g = buffer[i + 3];
        const b = buffer[i + 4];
        const size = buffer[i + 5];

        if (x >= WIDTH || y >= HEIGHT || size < 1) return null;

        points.push({
            x,
            y,
            r,
            g,
            b,
            color: rgbToHex(r, g, b),
            size
        });
    }
    return points;
}

module.exports = {
    decodePaintMessage,
    PAINT_RECORD_SIZE,
    UPDATE_RECORD_SIZE,
};
