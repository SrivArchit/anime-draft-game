// The painting itself, in GLSL: a small program that the graphics card runs for every
// pixel. It comes from docs/ui-concept/mock.html. sky.ts sets every "uniform" below.
// Positions are in pixels, and y goes up from the bottom of the window.

export const vertexShader = 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }';

export const fragmentShader = /* glsl */ `
uniform vec2 size;         // the window
uniform vec3 moon;         // its middle, and its radius
uniform float horizon;
uniform float shadow;      // 0 is a full moon, 1 is all dark
uniform float ending;      // 0 until the last seconds, then up to 1
uniform float crimsonPart; // 0 or 1, and in between for a moment
uniform float time;
uniform float onePixel;    // one CSS pixel, for soft edges
uniform sampler2D clouds;

uniform vec3 skyLow, skyMiddle, skyHigh, cloudLight, cloudShade, cloudDark, sea, seaLine, seaMoonlight, horizonLine;
uniform vec3 moonLight, moonShade, moonShadow, crimson, starlight;

float random(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

/** Random, but smooth from one place to the next. */
float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(random(cell), random(cell + vec2(1, 0)), f.x),
    mix(random(cell + vec2(0, 1)), random(cell + 1.0), f.x),
    f.y
  );
}

/** 1 inside a shape and 0 outside it, with a soft edge of one pixel. */
float inside(float distanceToEdge) {
  return smoothstep(0.75 * onePixel, -0.75 * onePixel, distanceToEdge);
}

vec3 addClouds(vec3 behind, vec2 place, vec3 light, vec3 shade, vec3 dark) {
  if (place.y > 1.0 || place.y < 0.0) return behind;
  vec2 painted = texture(clouds, place).rg;
  float tone = painted.r / max(painted.g, 0.01);
  vec3 colour = mix(dark, shade, smoothstep(0.36, 0.44, tone));
  colour = mix(colour, light, smoothstep(0.68, 0.8, tone));
  return mix(behind, colour, smoothstep(0.3, 0.7, painted.g));
}

vec3 paintSky(vec2 p) {
  float unit = size.y, radius = moon.z;

  // Six flat bands of colour with a wavy edge.
  float height = (p.y - horizon) / max(1.0, size.y - horizon);
  float band = floor(clamp(height + (noise(p / (unit * 0.16)) - 0.5) * 0.07, 0.0, 0.999) * 6.0) / 5.0;
  vec3 colour = band < 0.5 ? mix(skyLow, skyMiddle, band * 2.0) : mix(skyMiddle, skyHigh, band * 2.0 - 1.0);

  // Stars come out when most of the moon is dark.
  vec2 cell = floor(p / (unit * 0.034));
  vec2 starPlace = vec2(random(cell), random(cell + 7.0)) * 0.7 + 0.15;
  float starSize = unit * 0.0016 * (1.0 + random(cell + 9.0));
  float star = step(0.72, random(cell + 3.0)) * inside(length(p - (cell + starPlace) * unit * 0.034) - starSize);
  colour = mix(colour, starlight, star * smoothstep(0.62, 0.95, shadow) * smoothstep(0.1, 0.3, height));

  // A pale ring around the moon.
  vec2 fromMoon = p - moon.xy;
  float away = length(fromMoon), angle = atan(fromMoon.y, fromMoon.x);
  colour = mix(colour, mix(skyLow, moonLight, 0.16), inside(away - radius * 1.17) * 0.55 * (1.0 - shadow * 0.75));

  // Crimson spikes in the last seconds. Two sets of them, long and short.
  float spikes = 1.05;
  for (int i = 0; i < 2; i++) {
    float count = i == 0 ? 17.0 : 29.0;
    float turn = fract(angle / 6.28318 + 0.5) * count, id = floor(turn);
    float shape = pow(1.0 - abs(fract(turn) - 0.5) * 2.0, 1.7);
    float tall = 0.3 + 0.7 * random(vec2(id, count)) + 0.18 * random(vec2(id, floor(time * 8.0) + count));
    spikes = max(spikes, 1.05 + (i == 0 ? 0.46 : 0.2) * tall * shape * smoothstep(0.0, 1.0, ending));
  }
  colour = mix(colour, crimson, inside(away - radius * spikes) * crimsonPart);

  // The moon in two flat tones, and the shadow that crosses it.
  vec3 disc = mix(moonShade, moonLight, step(fromMoon.x * 0.5 + radius * 0.16, fromMoon.y));
  vec2 shadowMiddle = vec2((shadow - 1.0) * 2.06, (1.0 - shadow) * 0.16) * radius;
  disc = mix(disc, moonShadow, inside(length(fromMoon - shadowMiddle) - radius * 1.015));
  colour = mix(colour, disc, inside(away - radius));

  // One small bright star on the edge, just before the moon is all dark.
  vec2 glint = fromMoon - radius * vec2(0.72, 0.69);
  float rays = smoothstep(0.00012, 0.00008, abs(glint.x) * abs(glint.y) / (radius * radius)) * inside(length(glint) - radius * 0.14);
  float glintPart = clamp(rays + inside(length(glint) - radius * 0.025), 0.0, 1.0);
  colour = mix(colour, starlight, glintPart * smoothstep(0.2, 0.5, ending) * (1.0 - smoothstep(0.925, 1.0, ending)));

  // Far clouds, then near ones.
  float wide = unit * 1.75;
  colour = addClouds(
    colour,
    vec2(p.x / (wide * 0.72) + 0.37 + time * 0.0016, (p.y - horizon) / (unit * 0.2)),
    mix(cloudLight, skyLow, 0.42), mix(cloudShade, skyLow, 0.42), mix(cloudDark, skyLow, 0.42)
  );
  return addClouds(
    colour,
    vec2((p.x - size.x * 0.5) / wide + 0.49 + time * 0.0034, (p.y - horizon) / (unit * 0.46)),
    cloudLight, cloudShade, cloudDark
  );
}

/** One ripple: a long, thin line that gets thinner to nothing at both ends. */
float ripple(vec2 fromMiddle, float halfLength, float halfHeight) {
  float part = fromMiddle.x / halfLength;
  float thin = halfHeight * pow(max(0.0, 1.0 - part * part), 1.5);
  float edge = smoothstep(-0.6 * onePixel, 0.6 * onePixel, thin - abs(fromMiddle.y));
  return edge * min(1.0, thin / (0.5 * onePixel)); // thinner than a pixel means fainter
}

/** Ripples lie in rows, which get taller towards the bottom. Says how far down a row's place is. */
const float rowsInSea = 25.0;
float rowPlace(float row) {
  return pow(row / rowsInSea, 1.7) * size.y;
}

/** Comes and goes slowly. Every ripple has its own pace. */
float breathe(float seed) {
  return smoothstep(-0.6, 0.5, sin(time * (0.45 + 0.4 * seed) + seed * 40.0));
}

/**
 * How far the waves push the water up or down here, in rows. Two long waves cross each
 * other. A row is taller near the viewer, so the same wave is also taller there.
 */
float swell(float x, float row) {
  float along = (x - moon.x) / size.y;
  float push = 0.36 * sin(along * 15.0 + row * 0.75 - time * 1.1) + 0.2 * sin(along * 27.0 - row * 0.5 - time * 1.5 + 2.0);
  return push * smoothstep(0.0, 2.5, row); // the horizon stays straight
}

/** One layer of the sea's own ripples, 0 to 1. The layers differ in speed, length and number. */
float ripples(float x, float row, float layer, float speed, float widest, float share) {
  float whole = floor(row), rowHeight = rowPlace(whole + 1.0) - rowPlace(whole);
  float deep = rowPlace(whole) / size.y;
  float wide = size.y * (0.16 + 1.1 * deep) * widest;
  float across = x / wide + random(vec2(whole, 3.0 + layer)) * 9.0 - time * speed;
  vec2 id = vec2(floor(across), whole + layer * 100.0);
  float seed = random(id + 11.0);
  vec2 middle = vec2(0.5 + (random(id) - 0.5) * 0.3, 0.25 + 0.5 * random(id + 5.0));
  vec2 fromMiddle = vec2((fract(across) - middle.x) * wide, (fract(row) - middle.y) * rowHeight);
  float halfHeight = min(rowHeight * 0.2, (0.8 + 3.0 * deep) * onePixel);
  float shows = step(random(id + 23.0), share - 0.6 * deep) * breathe(seed) * (1.0 - smoothstep(0.1, 0.56, deep));
  return ripple(fromMiddle, wide * (0.16 + 0.15 * seed), halfHeight) * shows;
}

// Everything here moves with the time itself, never with a rounded one, so nothing jumps.
vec3 paintSea(vec2 p) {
  float down = horizon - p.y, deep = down / size.y;
  vec3 colour = sea * mix(1.0, 0.72, smoothstep(0.0, 0.5, deep));

  // The waves bend the rows, so every line rises and falls when a wave passes under it.
  float flatRow = pow(max(0.0, deep), 1.0 / 1.7) * rowsInSea;
  float row = max(0.0, flatRow + swell(p.x, flatRow));

  // Two layers drift sideways: many short ripples, and fewer long ones that are faster.
  colour = mix(colour, seaLine, 0.7 * ripples(p.x, row, 0.0, 0.035, 1.0, 0.7));
  colour = mix(colour, seaLine, ripples(p.x, row, 1.0, 0.06, 1.9, 0.6));

  // The moon's reflection: one short ripple in each row, in a narrow column under the moon.
  float whole = floor(row), rowHeight = rowPlace(whole + 1.0) - rowPlace(whole);
  float seed = random(vec2(whole, 41.0));
  // Rows next to each other sway almost together, so the column bends like a ribbon.
  float sway = 0.1 * sin(time * 1.2 - whole * 0.8) + 0.05 * sin(time * 0.7 + seed * 30.0) + (random(vec2(whole, 47.0)) - 0.5) * 0.16;
  float x = p.x - moon.x - sway * moon.z;
  // Where this is low, the line gets thin and breaks. The gaps travel along it.
  float unbroken = smoothstep(0.14, 0.42, noise(vec2(x / (moon.z * 0.13) - time * 0.7, whole * 7.3 + time * 0.35)));
  float halfHeight = min(rowHeight * 0.2, (0.8 + 3.0 * deep) * onePixel) * 1.3 * unbroken;
  float halfLength = moon.z * (0.15 + 0.27 * seed) * (0.88 + 0.12 * sin(time * 1.1 + seed * 50.0));
  float shows = mix(0.6, 1.0, breathe(seed)) * (1.0 - smoothstep(0.06, 0.3, deep));
  return mix(colour, seaMoonlight, ripple(vec2(x, (fract(row) - 0.5) * rowHeight), halfLength, halfHeight) * shows);
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec3 colour = p.y > horizon ? paintSky(p) : paintSea(p);
  // A soft, dim line where they meet.
  float fromHorizon = (p.y - horizon) / (1.6 * onePixel);
  colour = mix(colour, horizonLine, 0.35 * exp(-fromHorizon * fromHorizon));
  // The sea gets darker so slowly that the steps between two colours would show as
  // bands. A grain of less than one step, different for each pixel, hides them.
  if (p.y < horizon) colour += (fract(52.9829 * fract(dot(p, vec2(0.06711, 0.00584)))) - 0.5) / 255.0;
  // The colours are already the ones that the screen shows, so nothing converts them.
  gl_FragColor = vec4(colour, 1.0);
}
`;
