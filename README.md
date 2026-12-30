# Cube timer

A speedcubing timer for GAN smart cubes. It follows your scramble turn by turn, starts and stops
by itself, handles 15-second inspection, and splits each solve into cross, F2L, OLL and PLL.

## Use it as a website

Everything the website needs is in `docs/`. To publish it with GitHub Pages:

1. In the repository, open **Settings > Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**.
3. Pick the `main` branch and the `/docs` folder, then **Save**.

It needs Chrome or Edge on a computer or an Android phone, because other browsers can't connect to
Bluetooth devices from a web page. Solves stay in the browser on each device. Use **Download backup**
and **Restore backup** to copy them to another one.

## Use it as a laptop app (Windows)

Needs [Node.js](https://nodejs.org).

    node server.mjs --open

This version finds the cube's Bluetooth address for you and saves solves in `Documents/Cube Timer/solves.json`.

## Credits

Bluetooth: [smartcube-web-bluetooth](https://github.com/poliva/smartcube-web-bluetooth).
Scramble solver: [cubejs](https://github.com/ldez/cubejs). Licenses are in `docs/licenses.txt`.
