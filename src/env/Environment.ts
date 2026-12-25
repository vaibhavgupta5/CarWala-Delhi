import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from '../render/layers';
import { RainFX } from './Rain';
import { RainAudio } from './RainAudio';
import { wetU, applyWetNodes } from './Wet';
import {
  Fn, If, uniform, vec3, float, mix, pow, clamp, dot, smoothstep, max, min, normalize, positionWorld, cameraPosition, time,
  vec2, vec4, fract, sin, floor, length, abs, texture, cameraProjectionMatrix, positionView,
} from 'three/tsl';
import { airFog, airlight, airU } from './Air';
import { cloudTexture } from './clouds';

export type WeatherKind = 'clear' | 'haze' | 'dust' | 'rain' | 'fog';
export const WEATHER_KINDS: WeatherKind[] = ['clear', 'haze', 'dust', 'rain', 'fog'];
export const WEATHER_LABELS: Record<WeatherKind, string> = {
  clear: 'Clear', haze: 'Smog', dust: 'Dust storm', rain: 'Monsoon rain', fog: 'Winter fog',
};

interface WeatherDef {
  /** Where the haze starts (m), and where things are as good as lost in it. */
  near: number;
  far: number;
  /** The haze's depth (m): two thirds of the view is gone this far past `near`. */
  depth: number;
  /** Daylight fog/horizon tint. */
  tint: THREE.Color;
  zenith: THREE.Color;
  clouds: number;
  /** Direct sunlight multiplier. */
  sun: number;
  wet: number;
  rain: number;
  /** How much the haze swallows the sky near the horizon (1 = sky fully fogged). */
  skyFog: number;
}

const c = (hex: number) => new THREE.Color(hex);
const WEATHER: Record<WeatherKind, WeatherDef> = {
  clear: { near: 60, far: 3200, depth: 1150, tint: c(0xc3d3e2), zenith: c(0x2a66b8), clouds: 0.34, sun: 1, wet: 0, rain: 0, skyFog: 0.22 },
  haze: { near: 35, far: 1300, depth: 430, tint: c(0xd2c6b0), zenith: c(0x7f9ab6), clouds: 0.16, sun: 0.74, wet: 0, rain: 0, skyFog: 0.7 },
  dust: { near: 10, far: 330, depth: 95, tint: c(0xc49a68), zenith: c(0xb39a7a), clouds: 0.2, sun: 0.5, wet: 0, rain: 0, skyFog: 0.95 },
  rain: { near: 10, far: 620, depth: 170, tint: c(0x7d868e), zenith: c(0x4b535b), clouds: 1, sun: 0.13, wet: 1, rain: 1, skyFog: 0.85 },
  fog: { near: 3, far: 110, depth: 32, tint: c(0xc4c8cc), zenith: c(0xa9b0b7), clouds: 0.5, sun: 0.25, wet: 0.35, rain: 0, skyFog: 1 },
};

const PALE = c(0xdfe8f5), NIGHT_SKY = new THREE.Color(0.2, 0.25, 0.42), NIGHT_STREET = new THREE.Color(0.13, 0.09, 0.06);
const GOLD = c(0xf0a066), DUSK = c(0x6a5a8c), MIDNIGHT = c(0x03060f), SUNSET = c(0xffb27c);

/** Old Delhi. */
const LAT = (28.65 * Math.PI) / 180;

export interface EnvState {
  /** Hours 0..24. */
  hours: number;
  /** In-game minutes per real second (0 = paused). */
  timeScale: number;
  weather: WeatherKind;
  dayOfYear: number;
}

/**
 * Time of day and weather: a sky dome whose horizon blends into the fog,
 * the sun and moon placed from Delhi's latitude, light colours, rain and
 * wet roads, and a night factor other systems use (lamps, windows, headlights).
 */
export class Environment {
  readonly state: EnvState = { hours: 9.5, timeScale: 1, weather: 'haze', dayOfYear: 320 };
  /** 0 by day, 1 at night (smooth through dusk). Read by lamps, windows, headlights. */
  night = 0;
  /** Current blended wetness 0..1 (for grip and road shading). */
  wetness = 0;
  rain = 0;
  /** Standing water 0..1: lags the wetness both ways (puddles fill late and dry last). */
  puddles = 0;
  /** The player's car: its ground height relative to its position (set by the game; for splashes and spray). */
  carGround = -0.45;
  /** Under a roof (the garage studio): no rain falls. */
  indoors = false;
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  readonly sky: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.Fog;
  private cur: WeatherDef;
  private skyScene = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator;
  private envTarget: THREE.RenderTarget | null = null;
  private lastEnvSun = new THREE.Vector3(0, -2, 0);
  private lastEnvWeather = -1;
  private envTimer = 0;
  private rainFx = new RainFX();
  /** Dev/QA handle on the rain's shader uniforms and particles. */
  readonly rainDebug = { wetU, fx: this.rainFx };
  private rainAudio = new RainAudio();
  /** Rain intensity right now (gusts and lulls on top of the weather's blend). */
  private rainNow = 0;
  private wind = new THREE.Vector3(2, 0, 1);
  private windAngle = Math.random() * Math.PI * 2;
  private clock = Math.random() * 1000;
  private lastCam = new THREE.Vector3();
  private lastFocus = new THREE.Vector3();
  private camVel = new THREE.Vector3();
  private carVel = new THREE.Vector3();
  private carFwd = new THREE.Vector3(0, 0, 1);
  private headPos = new THREE.Vector3();
  private headDir = new THREE.Vector3();
  private dropLight = new THREE.Color();
  private dropGlow = new THREE.Color();
  private hadPrev = false;
  /** Lightning: current flash, time to the next strike, flicker schedule. */
  private flash = 0;
  private strikeIn = 20;
  private flicker: number[] = [];
  private u = {
    zenith: uniform(new THREE.Color()),
    horizon: airU.horizon,
    sunDir: airU.sunDir,
    sunColor: airU.sun,
    clouds: uniform(0.3),
    cloudLit: uniform(new THREE.Color()),
    cloudDark: uniform(new THREE.Color()),
    moon: uniform(new THREE.Vector3(0, 1, 0)),
    skyFog: uniform(0.5),
    night: airU.night,
  };
  /** Materials whose look depends on wetness / night, registered by other systems. */
  private wetMats: THREE.MeshStandardMaterial[] = [];
  private nightMats: { m: THREE.MeshStandardMaterial; max: number }[] = [];
  private tmpColor = new THREE.Color();

  constructor(private renderer: THREE.WebGPURenderer, private scene: THREE.Scene) {
    this.cur = { ...WEATHER.haze, tint: WEATHER.haze.tint.clone(), zenith: WEATHER.haze.zenith.clone() };
    this.fog = new THREE.Fog(this.cur.tint.clone(), this.cur.near, this.cur.far);
    // (The scene fades into the air of Air.ts; `fog` only tells others how far one can see.)
    (scene as unknown as { fogNode: unknown }).fogNode = airFog();
    scene.background = null;

    this.sky = this.buildSky();
    scene.add(this.sky);
    const skyClone = new THREE.Mesh(this.sky.geometry, this.sky.material);
    skyClone.scale.setScalar(500);
    this.skyScene.add(skyClone);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.hemi = new THREE.HemisphereLight(0xdfe8f5, 0x6b5a48, 1.1);
    this.sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.near = 1;
    sc.far = 400;
    // Layer 0 plus the city tiles' merged shadow casters (one draw per tile instead of one per material).
    sc.layers.enable(SHADOW_LAYER);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.hemi, this.sun, this.sun.target);

    // Rain: streaks, splashes and spray (see Rain.ts).
    scene.add(this.rainFx.root);
    this.applyWeatherInstant();
  }

  private buildSky() {
    const u = this.u;
    const shapes = cloudTexture();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const puff = (p: any) => texture(shapes, p).r;
    const skyColor = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition)).toVar();
      const h = dir.y.toVar();
      const up = clamp(h, 0, 1).toVar();
      const air = airlight(dir).toVar();
      // Pale at the horizon, deep overhead.
      const base = mix(air, u.zenith, float(1).sub(pow(float(1).sub(up), 3.2))).toVar();
      const sd = max(dot(dir, u.sunDir), 0).toVar();
      const above = smoothstep(-0.05, 0.05, u.sunDir.y);
      base.addAssign(u.sunColor.mul(pow(sd, 10).mul(0.12).add(pow(sd, 90).mul(0.45)).add(pow(sd, 900).mul(1.6))).mul(above));
      base.addAssign(u.sunColor.mul(smoothstep(0.9993, 0.9997, sd).mul(14)).mul(above).mul(float(1).sub(u.clouds.mul(0.9))));
      // Stars and the moon.
      If(u.night.greaterThan(0.02), () => {
        const q = dir.mul(170).toVar(), cell = floor(q).toVar();
        const r = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))).mul(43758.5453)).toVar();
        const at = vec3(fract(r.mul(91.7)), fract(r.mul(47.3)), fract(r.mul(13.9))).mul(0.5).add(0.25);
        const star = smoothstep(0.2, 0.02, length(fract(q).sub(at))).mul(smoothstep(0.992, 1, r)).mul(up.mul(5).min(1));
        base.addAssign(vec3(0.85, 0.92, 1).mul(star.mul(u.night).mul(1.3)));
        const md = max(dot(dir, u.moon), 0);
        base.addAssign(vec3(0.75, 0.82, 1).mul(smoothstep(0.99975, 0.99985, md).mul(1.8).add(pow(md, 700).mul(0.12)).add(pow(md, 40).mul(0.02))).mul(u.night));
      });
      // Heaped clouds on a sheet above the city, lit from the sun's side; streaks of high ice cloud behind them.
      If(h.greaterThan(0.005), () => {
        const p = dir.xz.div(h.add(0.1)).toVar(), t = time.mul(0.0011);
        const veil = puff(vec2(p.x.mul(0.035).add(p.y.mul(0.02)), p.y.mul(0.16)).add(t.mul(0.5))).mul(puff(p.mul(0.05).add(0.37)));
        base.assign(mix(base, u.cloudLit, smoothstep(0.35, 0.95, veil).mul(0.4).mul(smoothstep(0.02, 0.35, h)).mul(float(1).sub(u.skyFog))));
        const q = p.mul(0.105).add(vec2(t, t.mul(0.4))).toVar();
        const fine = puff(q.mul(3.7).add(0.21)).sub(0.5).mul(0.2);
        const d = puff(q).add(fine).toVar();
        const th = float(1).sub(u.clouds).toVar();
        const cover = smoothstep(th, th.add(mix(0.2, 0.42, u.clouds)), d.add(u.clouds.mul(u.clouds).mul(0.25))).toVar();
        // Thinner toward the sun = its lit edge; thick in the middle = its dark belly.
        const toSun = u.sunDir.xz.div(max(length(u.sunDir.xz), 0.2)).mul(0.022);
        const lit = clamp(d.sub(puff(q.add(toSun)).add(fine.mul(0.5))).mul(2.4).add(0.72).sub(cover.mul(0.32)), 0, 1);
        const edge = pow(sd, 12).mul(float(1).sub(cover)).mul(cover).mul(3);
        const col = mix(u.cloudDark, u.cloudLit, lit).add(u.sunColor.mul(edge).mul(above));
        base.assign(mix(base, col, min(cover.mul(0.96), 1).mul(smoothstep(0.015, 0.16, h))));
      });
      // Haze swallowing the horizon (the same air the streets fade into).
      const hazeAmt = u.skyFog.mul(float(1).sub(smoothstep(-0.02, mix(0.14, 0.6, u.skyFog), h)));
      return mix(base, air, clamp(hazeAmt.add(smoothstep(0.02, -0.02, h)), 0, 1));
    });
    void abs;
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    mat.colorNode = skyColor();
    // On the far plane, whatever the dome's size: everything in the city covers it.
    mat.vertexNode = Fn(() => {
      const c = cameraProjectionMatrix.mul(positionView).toVar();
      return vec4(c.x, c.y, c.w.mul(0.999999), c.w);
    })();
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
    // Behind everything and drawn after it, so the clouds are only worked out where the sky shows
    // (drawn first, they were computed for the whole screen: a fifth of a modest GPU's frame).
    mesh.scale.setScalar(700);
    mesh.frustumCulled = false;
    mesh.renderOrder = 900;
    return mesh;
  }

  /** Map materials that get darker and glossier in the wet (roads, pavements). */
  registerWet(m: THREE.MeshStandardMaterial) {
    if (this.wetMats.includes(m)) return;
    this.wetMats.push(m);
    applyWetNodes(m);
  }

  /** Starts the rain sound (needs the audio context, made on the first user gesture). */
  startAudio(ctx: AudioContext, out: AudioNode) {
    this.rainAudio.start(ctx, out);
  }

  /** Emissive materials that switch on at night (windows, signs, lamps). */
  registerNight(m: THREE.MeshStandardMaterial, max = 1) {
    this.nightMats.push({ m, max });
    m.emissiveIntensity = 0;
  }

  setWeather(w: WeatherKind, instant = false) {
    this.state.weather = w;
    if (instant) this.applyWeatherInstant();
  }

  private applyWeatherInstant() {
    const t = WEATHER[this.state.weather];
    Object.assign(this.cur, { ...t, tint: t.tint.clone(), zenith: t.zenith.clone() });
    this.wetness = t.wet;
    this.puddles = t.wet;
    this.rain = t.rain;
    this.rainNow = t.rain;
  }

  get timeString() {
    const h = Math.floor(this.state.hours), m = Math.floor((this.state.hours - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  /** Sun direction from Delhi's latitude, the day of the year and the hour. */
  private solar(hours: number, out: THREE.Vector3) {
    const decl = ((23.44 * Math.PI) / 180) * Math.sin((2 * Math.PI * (284 + this.state.dayOfYear)) / 365);
    const H = ((hours - 12) * 15 * Math.PI) / 180;
    const sinAlt = Math.sin(LAT) * Math.sin(decl) + Math.cos(LAT) * Math.cos(decl) * Math.cos(H);
    const alt = Math.asin(sinAlt);
    let az = Math.acos(Math.max(-1, Math.min(1, (Math.sin(decl) - sinAlt * Math.sin(LAT)) / (Math.cos(alt) * Math.cos(LAT)))));
    if (H > 0) az = 2 * Math.PI - az;
    // Azimuth clockwise from north; +Z is north and +X is west.
    out.set(-Math.sin(az) * Math.cos(alt), Math.sin(alt), Math.cos(az) * Math.cos(alt));
    return out;
  }

  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera) {
    const s = this.state;
    s.hours = (s.hours + (dt * s.timeScale) / 60) % 24;
    // Blend weather over ~15 s.
    const t = WEATHER[s.weather];
    const k = 1 - Math.exp(-dt / 5);
    const cw = this.cur;
    cw.near += (t.near - cw.near) * k;
    cw.far += (t.far - cw.far) * k;
    // (By ratio: from a clear day into fog the depth falls to a thirtieth.)
    cw.depth *= Math.pow(t.depth / cw.depth, k);
    cw.tint.lerp(t.tint, k);
    cw.zenith.lerp(t.zenith, k);
    cw.clouds += (t.clouds - cw.clouds) * k;
    cw.sun += (t.sun - cw.sun) * k;
    cw.skyFog += (t.skyFog - cw.skyFog) * k;
    this.rain += (t.rain - this.rain) * k;
    // Roads soak up fast and dry slowly; puddles fill later and dry last.
    this.wetness += (t.wet - this.wetness) * (t.wet > this.wetness ? k * 1.5 : k * 0.15);
    this.puddles += (this.wetness - this.puddles) * (this.wetness > this.puddles ? k * 0.35 : k * 0.12);
    // Gusts and lulls: a downpour comes and goes in waves.
    this.clock += dt;
    const ck = this.clock;
    const gust = 0.72 + 0.18 * Math.sin(ck * 0.071) + 0.1 * Math.sin(ck * 0.23 + 1.3);
    this.rainNow = this.rain * gust;
    this.windAngle += dt * 0.02 * Math.sin(ck * 0.05);
    const ws = (1.5 + 2.5 * this.rain) * (0.6 + 0.4 * Math.sin(ck * 0.37) * Math.sin(ck * 0.11));
    this.wind.set(Math.cos(this.windAngle) * ws, 0, Math.sin(this.windAngle) * ws);

    const sun = this.solar(s.hours, this.sunDir);
    const elev = sun.y;
    const day = THREE.MathUtils.smoothstep(elev, -0.12, 0.12);
    this.night = 1 - THREE.MathUtils.smoothstep(elev, -0.1, 0.05);
    const golden = Math.max(0, 1 - Math.abs(elev - 0.05) / 0.22) * (1 - this.night * 0.6);

    // Sky colours: daylight tints, warm near sunset, deep blue at night.
    const u = this.u;
    const nightHorizon = this.tmpColor.setRGB(0.045, 0.047, 0.066);
    const horizon = (u.horizon.value as THREE.Color).copy(cw.tint).multiplyScalar(0.25 + 0.75 * day);
    horizon.lerp(GOLD, golden * 0.55 * (1 - cw.skyFog * 0.5)).lerp(nightHorizon, this.night * 0.92);
    const zenith = (u.zenith.value as THREE.Color).copy(cw.zenith).lerp(DUSK, golden * 0.35).multiplyScalar(0.2 + 0.8 * day).lerp(MIDNIGHT, this.night * 0.95);
    void zenith;
    this.updateLightning(dt, horizon, zenith);
    (u.sunDir.value as THREE.Vector3).copy(sun);
    const sunColor = (u.sunColor.value as THREE.Color).setRGB(1, 0.93 - golden * 0.23, 0.8 - golden * 0.38).multiplyScalar(cw.sun);
    u.clouds.value = cw.clouds;
    // Sunlit tops (peach at sunset, slate under a downpour, city-lit at night) and shaded bellies.
    const lit = (u.cloudLit.value as THREE.Color).setRGB(1.02, 1, 0.98).lerp(SUNSET, golden * 0.8).multiplyScalar(0.12 + 0.88 * day).lerp(horizon, 0.75 * (1 - cw.sun));
    lit.lerp(this.tmpColor.setRGB(0.05, 0.05, 0.07), this.night * 0.95);
    (u.cloudDark.value as THREE.Color).copy(zenith).lerp(horizon, 0.62).multiplyScalar(0.86).lerp(this.tmpColor.setRGB(0.42, 0.3, 0.36), golden * 0.35 * day);
    airU.near.value = cw.near;
    airU.depth.value = cw.depth;
    (u.moon.value as THREE.Vector3).set(-sun.x, Math.max(0.35, -sun.y), -sun.z).normalize();
    u.skyFog.value = cw.skyFog;
    u.night.value = this.night;

    this.fog.color.copy(horizon);
    this.fog.near = cw.near;
    this.fog.far = cw.far;

    // Lights.
    const sunUp = THREE.MathUtils.smoothstep(elev, -0.03, 0.1);
    this.sunlight = sunUp * THREE.MathUtils.smoothstep(cw.sun, 0.2, 0.9);
    this.sun.color.copy(sunColor).multiplyScalar(1 / Math.max(0.2, cw.sun));
    // (On the ground a low sun is paler than its glow in the sky, or grey asphalt turns brown.)
    this.sun.color.lerp(this.tmpColor.setRGB(1, 0.92, 0.82), golden * 0.35);
    this.sun.intensity = 4.1 * sunUp * cw.sun + 0.8 * this.night;
    if (sunUp < 0.05) {
      // Moonlight from roughly opposite the sun.
      this.sun.color.setRGB(0.55, 0.65, 0.9);
    }
    const lightDir = sunUp > 0.05 ? sun : this.tmpVec.set(-sun.x, Math.max(0.35, -sun.y), -sun.z).normalize();
    this.aimShadow(focus, camera, lightDir);
    // A city's night isn't black: blue from the sky, a little sodium orange back from the streets.
    this.hemi.color.copy(horizon).lerp(PALE, 0.4 * day).lerp(NIGHT_SKY, this.night);
    this.hemi.groundColor.setRGB(0.42, 0.36, 0.3).multiplyScalar(0.3 + 0.7 * day).lerp(NIGHT_STREET, this.night);
    this.hemi.intensity = 0.25 + this.night * 0.75 + 0.8 * day * (0.6 + 0.4 * cw.sun) + (1 - cw.sun) * 0.35 * day + this.flash * 2.2;
    if (this.flash > 0.01) this.hemi.color.lerp(this.tmpColor.setRGB(0.8, 0.85, 1), this.flash);
    this.renderer.toneMappingExposure = 1.0 + this.night * 0.55;

    this.sky.position.copy(camera.position);

    for (const n of this.nightMats) n.m.emissiveIntensity = n.max * this.night;

    this.updateRain(dt, focus, camera as THREE.PerspectiveCamera);
    this.updateEnvMap(dt);
  }

  /** Direct sun on the ground now, 0..1. */
  private sunlight = 0;
  private tmpVec = new THREE.Vector3();
  private side = new THREE.Vector3();
  private rise = new THREE.Vector3();

  /**
   * Sets the box the sun's shadows are drawn in: mostly ahead of the car, where one looks, wider with a
   * finer shadow map, and moved in whole steps of the map so that shadow edges don't crawl.
   */
  private aimShadow(focus: THREE.Vector3, camera: THREE.Camera, dir: THREE.Vector3) {
    const map = this.sun.shadow.mapSize.x, half = map >= 3000 ? 100 : 70, sc = this.sun.shadow.camera;
    if (sc.right !== half) {
      sc.left = sc.bottom = -half;
      sc.right = sc.top = half;
      sc.updateProjectionMatrix();
    }
    const at = this.sun.target.position;
    camera.getWorldDirection(at);
    at.y = 0;
    if (at.lengthSq() > 1e-4) at.normalize();
    at.multiplyScalar(this.indoors ? 0 : half * 0.38).add(focus);
    this.side.set(0, 1, 0).cross(dir).normalize();
    this.rise.copy(dir).cross(this.side);
    const px = (half * 2) / map;
    for (const v of [this.side, this.rise]) {
      const d = at.dot(v);
      at.addScaledVector(v, Math.round(d / px) * px - d);
    }
    this.sun.position.copy(at).addScaledVector(dir, 160);
  }

  private updateRain(dt: number, focus: THREE.Vector3, camera: THREE.PerspectiveCamera) {
    // Wet roads, puddles and their ripples (Wet.ts) and the reflections in them (Post.ts).
    wetU.wet.value = this.indoors ? 0 : this.wetness; // the shop floor is dry
    wetU.puddle.value = this.indoors ? 0 : this.puddles;
    // Water focuses the sun into a net of light; a grey sky or street lamps only hint at it.
    wetU.caustics.value = 1.1 + 5 * this.sunlight;
    const falling = this.indoors ? 0 : this.rainNow;
    wetU.rain.value = falling;
    wetU.flash.value = this.flash;

    // How the camera and the car are moving (from frame to frame; a teleport resets it).
    const inv = 1 / Math.max(dt, 1e-3);
    if (!this.hadPrev || this.lastFocus.distanceToSquared(focus) > 400 || dt <= 0) {
      this.camVel.set(0, 0, 0);
      this.carVel.set(0, 0, 0);
    } else {
      const kv = Math.min(1, dt * 10);
      this.camVel.lerp(this.tmpVec.subVectors(camera.position, this.lastCam).multiplyScalar(inv), kv);
      this.carVel.lerp(this.tmpVec.subVectors(focus, this.lastFocus).multiplyScalar(inv), kv);
    }
    this.hadPrev = true;
    this.lastCam.copy(camera.position);
    this.lastFocus.copy(focus);
    const speed = Math.hypot(this.carVel.x, this.carVel.z);
    // Facing: along the motion when moving, else the way the camera looks.
    if (speed > 2) this.carFwd.set(this.carVel.x, 0, this.carVel.z).normalize();
    else {
      camera.getWorldDirection(this.tmpVec);
      this.tmpVec.y = 0;
      if (this.tmpVec.lengthSq() > 1e-4) this.carFwd.lerp(this.tmpVec.normalize(), Math.min(1, dt * 2)).normalize();
    }

    this.rainAudio.update(this.indoors ? this.rain * 0.6 : this.rainNow, this.wetness, speed, this.indoors);

    // Lens drops: chase cameras only (the bonnet cams sit behind the windscreen), fewer at
    // speed as the air blows them off.
    const chase = THREE.MathUtils.smoothstep(camera.position.distanceTo(focus), 2.6, 3.6);
    wetU.lens.value = this.indoors ? 0 : falling * chase * (1 - Math.min(0.75, speed / 45));

    const ground = focus.y + this.carGround;
    this.headPos.copy(focus).addScaledVector(this.carFwd, 2).setY(ground + 0.7);
    this.headDir.copy(this.carFwd).setY(-0.08).normalize();
    // What the drops pick up: the daylight (or the dark), the sodium street glow at night,
    // and lightning.
    const day = 1 - this.night;
    this.dropLight.copy(this.fog.color).multiplyScalar(1.3 + 0.6 * day).addScalar(0.04 + this.flash * 1.5);
    this.dropGlow.setRGB(0.42, 0.27, 0.12).multiplyScalar(this.night * 0.55);
    this.rainFx.update(dt, camera, {
      rain: falling,
      wind: this.wind,
      camVel: this.camVel,
      ground,
      light: this.dropLight,
      glow: this.dropGlow,
      head: this.lampsOn ? 1 : 0,
      headPos: this.headPos,
      headDir: this.headDir,
      carPos: focus,
      carVel: this.carVel,
      carFwd: this.carFwd,
      spray: this.indoors ? 0 : this.wetness * THREE.MathUtils.smoothstep(speed, 7, 26),
    });
  }

  /** Lightning in a heavy downpour: a strike every half minute or so, flickering 2–4 times. */
  private updateLightning(dt: number, horizon: THREE.Color, zenith: THREE.Color) {
    const storm = this.indoors ? 0 : this.rainNow;
    this.flash = Math.max(0, this.flash - dt * 6);
    if (storm > 0.6) {
      this.strikeIn -= dt;
      if (this.strikeIn <= 0) {
        this.strikeIn = 18 + Math.random() * 35;
        const n = 2 + Math.floor(Math.random() * 3);
        let at = 0;
        for (let i = 0; i < n; i++) {
          this.flicker.push(at, 0.5 + Math.random() * 0.5);
          at += 0.06 + Math.random() * 0.14;
        }
        const near = Math.random();
        this.rainAudio.thunder(0.6 + (1 - near) * 4, near);
      }
    }
    for (let i = 0; i < this.flicker.length; i += 2) {
      this.flicker[i] -= dt;
      if (this.flicker[i] <= 0) {
        this.flash = Math.max(this.flash, this.flicker[i + 1]);
        this.flicker.splice(i, 2);
        i -= 2;
      }
    }
    if (this.flash > 0.01) {
      const f = this.flash;
      horizon.lerp(this.tmpColor.setRGB(0.75, 0.78, 0.9), f * 0.8);
      zenith.lerp(this.tmpColor.setRGB(0.55, 0.58, 0.72), f * 0.8);
    }
  }

  /** Re-renders the reflection environment when the sky has changed enough. */
  private updateEnvMap(dt: number) {
    this.envTimer -= dt;
    const weatherKey = WEATHER_KINDS.indexOf(this.state.weather);
    const moved = this.sunDir.angleTo(this.lastEnvSun) > 0.05;
    if (this.envTimer > 0 || (!moved && weatherKey === this.lastEnvWeather && this.envTarget)) return;
    this.envTimer = 2;
    this.lastEnvSun.copy(this.sunDir);
    this.lastEnvWeather = weatherKey;
    const target = this.pmrem.fromScene(this.skyScene, 0, 0.1, 1000, { size: 128, renderTarget: this.envTarget ?? undefined } as never);
    this.envTarget = target;
    this.scene.environment = target.texture;
  }

  /** The haze for monuments on the skyline: they stay a good while longer than the houses round them. */
  get skyline() {
    const f = this.farHaze;
    f.color.copy(this.fog.color);
    f.near = this.cur.near;
    f.far = this.cur.depth;
    return f;
  }
  private farHaze = new THREE.Fog(0xffffff);

  /** Light intensity multiplier for lamps (street lights, headlights). */
  get lampsOn() {
    return this.night > 0.35 || this.state.weather === 'fog' || this.state.weather === 'rain' || this.state.weather === 'dust';
  }
}
