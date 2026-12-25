/**
 * Goes into the page: finds the markers of the test pictures on a screenshot, and works out where they should be. It
 * does that from the rule itself (something one square high leans a tenth of a square in the corner of the screen), not
 * with the module's code.
 */
export function measuring() {
  /** Red, green and blue as parts of the brightest of them: none, half or all. Light changes the brightness, not these. */
  const CODES = { "202": "magenta", "022": "cyan", "220": "yellow", "020": "green", "200": "red", "002": "blue", "210": "orange", "102": "purple" };
  const part = value => (value > 0.8) ? 2 : (value < 0.25) ? 0 : ((value > 0.35) && (value < 0.65)) ? 1 : 3;
  let shot = null;

  window.gspxTest = {
    frames: async (count = 3) => { for ( let i = 0; i < count; i++ ) await new Promise(requestAnimationFrame); },

    /** Where a spot on the map is on the screen when it has this height. */
    place(x, y, height = 0, strength = 1) {
      const { sceneX, sceneY, size, distance } = canvas.dimensions;
      const flat = canvas.stage.toGlobal(new PIXI.Point(sceneX + (x * size), sceneY + (y * size)));
      const middle = canvas.screenDimensions.map(side => side / 2);
      const lean = (0.1 * strength * (height / distance) * size * canvas.stage.scale.x) / Math.hypot(...middle);
      return [middle[0] + ((flat.x - middle[0]) * (1 + lean)), middle[1] + ((flat.y - middle[1]) * (1 + lean))];
    },

    /**
     * Look at a screenshot: the middle of everything in each marker colour, and how many pixels there are of it.
     * @param {string} png
     * @param {number} [share]    How bright a pixel has to be to count, next to the brightest in its colour. A side takes the
     *                            colour of a marker right behind its edge, but is darker.
     */
    async find(png, share = 0) {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: "image/png" }));
      const drawing = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true });
      drawing.drawImage(image, 0, 0);
      shot = drawing.getImageData(0, 0, image.width, image.height);
      const found = {}, pixels = [];
      for ( let i = 0, at = 0; i < shot.data.length; i += 4, at++ ) {
        const [r, g, b] = [shot.data[i], shot.data[i + 1], shot.data[i + 2]], most = Math.max(r, g, b);
        if ( most < 100 ) continue;
        const colour = CODES[`${part(r / most)}${part(g / most)}${part(b / most)}`];
        if ( !colour ) continue;
        const sum = found[colour] ??= { x: 0, y: 0, count: 0, brightest: 0 };
        sum.brightest = Math.max(sum.brightest, most);
        pixels.push([sum, at, most]);
      }
      for ( const [sum, at, most] of pixels ) {
        if ( most < share * sum.brightest ) continue;
        sum.x += (at % image.width) + 0.5;
        sum.y += Math.floor(at / image.width) + 0.5;
        sum.count++;
      }
      for ( const sum of Object.values(found) ) { sum.x /= sum.count; sum.y /= sum.count; }
      return found;
    },

    /** The colour of the last screenshot where a spot on the map would be seen if it had this height. */
    pixel(x, y, height = 0) {
      const [px, py] = this.place(x, y, height).map(Math.floor), i = 4 * ((py * shot.width) + px);
      return [...shot.data.slice(i, i + 3)];
    },

    /** How bright it is there, evened out between the four pixels around that spot. */
    brightness(x, y, height = 0) {
      const [px, py] = this.place(x, y, height).map(at => at - 0.5), [left, top] = [px, py].map(Math.floor), [u, v] = [px - left, py - top];
      const at = (dx, dy) => shot.data[4 * (((top + dy) * shot.width) + left + dx)];
      return ((1 - v) * (((1 - u) * at(0, 0)) + (u * at(1, 0)))) + (v * (((1 - u) * at(0, 1)) + (u * at(1, 1))));
    }
  };
}
