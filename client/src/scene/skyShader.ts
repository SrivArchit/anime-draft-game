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

  // One bright star on the edge, just before the moon is all dark.
  vec2 glint = fromMoon - radius * vec2(0.72, 0.69);
  float rays = smoothstep(0.0011, 0.0007, abs(glint.x) * abs(glint.y) / (radius * radius)) * inside(length(glint) - radius * 0.42);
  float glintPart = clamp(rays + inside(length(glint) - radius * 0.075), 0.0, 1.0);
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

vec3 paintSea(vec2 p) {
  float unit = size.y;
  float deep = (horizon - p.y) / (unit * 0.4);
  float band = floor(clamp(deep * 3.0 + (noise(vec2(p.x / (unit * 0.3), deep * 9.0)) - 0.5) * 0.35, 0.0, 2.99));
  vec3 colour = sea * (1.0 - band * 0.085);

  // Short flat waves, in rows that get wider towards the bottom. Those under the moon shine.
  float rows = pow(clamp(deep, 0.0, 4.0), 0.62) * 21.0, row = floor(rows), part = fract(rows);
  float wave = noise(vec2(p.x / (unit * (0.02 + 0.1 * deep)) + row * 17.3, row * 5.1 + floor(time * 2.5) * 0.55));
  float inRow = step(0.22, part) * step(part, 0.62);
  float underMoon = exp(-pow((p.x - moon.x) / (moon.z * (0.62 + 0.35 * deep)), 2.0));
  colour = mix(colour, seaLine, inRow * step(0.68, wave) * (1.0 - smoothstep(0.3, 0.75, deep)));
  float shine = inRow * step(0.86 - 0.46 * underMoon, wave) * step(0.22, underMoon);
  colour = mix(colour, seaMoonlight, shine * (1.0 - smoothstep(0.12, 0.36, deep)));
  return mix(colour, horizonLine, inside(horizon - p.y - 1.6 * onePixel));
}

void main() {
  vec2 p = gl_FragCoord.xy;
  // The colours are already the ones that the screen shows, so nothing converts them.
  gl_FragColor = vec4(p.y > horizon ? paintSky(p) : paintSea(p), 1.0);
}
`;
