const WIDTH = Number(process.env.CANVAS_WIDTH);
const HEIGHT = Number(process.env.CANVAS_HEIGHT);

const canvas = Buffer.alloc(WIDTH * HEIGHT * 3);

function pixelIndex(x, y) {
    return (y * WIDTH + x) * 3;
}

function hexToRgb(color) {
    return [
        parseInt(color.slice(1, 3), 16),
        parseInt(color.slice(3, 5), 16),
        parseInt(color.slice(5, 7), 16),
    ];
}

function rgbToHex(r, g, b) {
    return '#' + [r, g, b]
        .map(value => value.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
}

function setPixel(x, y, r, g, b) {
    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT)
        return;

    const i = pixelIndex(x, y);

    canvas[i] = r;
    canvas[i + 1] = g;
    canvas[i + 2] = b;
}

function getPixel(x, y) {
    const i = pixelIndex(x, y);

    return {
        r: canvas[i],
        g: canvas[i + 1],
        b: canvas[i + 2]
    };
}

function expandBrush(point, pixelChanges) {
    const radius = Math.floor(point.size / 2);

    for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
            if (dx * dx + dy * dy > radius * radius)
                continue;

            const x = point.x + dx;
            const y = point.y + dy;

            if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT)
                continue;

            pixelChanges.set(
                y * WIDTH + x,
                {
                    x,
                    y,
                    r: point.r,
                    g: point.g,
                    b: point.b,
                    color: point.color,
                }
            );
        }
    }
}

module.exports = {
    canvas,
    WIDTH,
    HEIGHT,
    setPixel,
    getPixel,
    expandBrush,
    hexToRgb,
    rgbToHex,
};
