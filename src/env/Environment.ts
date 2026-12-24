import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from '../render/layers';
import { RainFX } from './Rain';
import { RainAudio } from './RainAudio';
import { wetU, applyWetNodes } from './Wet';
import {
  Fn, uniform, vec3, float, mix, pow, clamp, dot, smoothstep, max, normalize, positionWorld, cameraPosition, time,
  mx_fractal_noise_float, vec2, vec4, fract, sin, floor, cameraProjectionMatrix, positionView,
} from 'three/tsl';

export type WeatherKind = 'clear' | 'haze' | 'dust' | 'rain' | 'fog';
export const WEATHER_KINDS: WeatherKind[] = ['clear', 'haze', 'dust', 'rain', 'fog'];
export const WEATHER_LABELS: Record<WeatherKind, string> = {
  clear: 'Clear', haze: 'Smog', dust: 'Dust storm', rain: 'Monsoon rain', fog: 'Winter fog',
};

interface WeatherDef {
  /** Fog start/end in metres (end must stay inside the streaming radius). */
  near: number;
  far: number;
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
  clear: { near: 90, far: 470, tint: c(0xc6d3df), zenith: c(0x3f78c2), clouds: 0.22, sun: 1, wet: 0, rain: 0, skyFog: 0.25 },
  haze: { near: 35, far: 430, tint: c(0xcdc3ae), zenith: c(0x8ea2b4), clouds: 0.12, sun: 0.72, wet: 0, rain: 0, skyFog: 0.7 },
  dust: { near: 12, far: 260, tint: c(0xc49a68), zenith: c(0xb39a7a), clouds: 0.2, sun: 0.5, wet: 0, rain: 0, skyFog: 0.95 },
  rain: { near: 10, far: 280, tint: c(0x7d868e), zenith: c(0x4b535b), clouds: 1, sun: 0.13, wet: 1, rain: 1, skyFog: 0.92 },
  fog: { near: 3, far: 95, tint: c(0xc4c8cc), zenith: c(0xa9b0b7), clouds: 0.5, sun: 0.25, wet: 0.35, rain: 0, skyFog: 1 },
};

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
    horizon: uniform(new THREE.Color()),
    sunDir: uniform(new THREE.Vector3(0, 1, 0)),
    sunColor: uniform(new THREE.Color()),
    clouds: uniform(0.3),
    cloudColor: uniform(new THREE.Color()),
    skyFog: uniform(0.5),
    night: uniform(0),
  };
  /** Materials whose look depends on wetness / night, registered by other systems. */
  private wetMats: THREE.MeshStandardMaterial[] = [];
  private nightMats: { m: THREE.MeshStandardMaterial; max: number }[] = [];
  private tmpColor = new THREE.Color();

  constructor(private renderer: THREE.WebGPURenderer, private scene: THREE.Scene) {
    this.cur = { ...WEATHER.haze, tint: WEATHER.haze.tint.clone(), zenith: WEATHER.haze.zenith.clone() };
    this.fog = new THREE.Fog(this.cur.tint.clone(), this.cur.near, this.cur.far);
    scene.fog = this.fog;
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
    sc.left = sc.bottom = -70;
    sc.right = sc.top = 70;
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
    const skyColor = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition));
      const h = dir.y;
      const up = clamp(h, 0, 1);
      const base = mix(u.horizon, u.zenith, pow(up, 0.5)).toVar();
      // Sun glow and disc.
      const sd = max(dot(dir, u.sunDir), 0);
      const above = smoothstep(-0.05, 0.05, u.sunDir.y);
      base.addAssign(u.sunColor.mul(pow(sd, 6).mul(0.35).add(pow(sd, 64).mul(0.6))).mul(above));
      base.addAssign(u.sunColor.mul(smoothstep(0.9993, 0.9997, sd).mul(12)).mul(above).mul(float(1).sub(u.clouds.mul(0.9))));
      // Clouds on a plane above the city.
      const p = dir.xz.div(max(h, 0.06)).mul(0.9);
      const n = mx_fractal_noise_float(vec3(p.x.add(time.mul(0.004)), p.y, time.mul(0.003)), 5, 2.0, 0.5);
      const cover = smoothstep(float(0.55).sub(u.clouds), float(0.95).sub(u.clouds.mul(0.6)), n.mul(0.5).add(0.5)).mul(smoothstep(0.0, 0.12, h));
      base.assign(mix(base, u.cloudColor, cover.mul(0.92)));
      // Stars at night.
      const cell = floor(dir.mul(220));
      const r = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
      const star = smoothstep(0.9965, 1.0, r).mul(u.night).mul(up.mul(4).min(1)).mul(float(1).sub(u.clouds));
      base.addAssign(vec3(star.mul(1.4)));
      // Haze swallowing the horizon (matches the scene fog colour).
      const hazeAmt = u.skyFog.mul(float(1).sub(smoothstep(-0.02, mix(0.12, 0.6, u.skyFog), h)));
      return mix(base, u.horizon, clamp(hazeAmt.add(smoothstep(0.0, -0.08, h)), 0, 1));
    });
    void vec2;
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
    const nightHorizon = this.tmpColor.setRGB(0.035, 0.045, 0.07);
    const horizon = (u.horizon.value as THREE.Color).copy(cw.tint).multiplyScalar(0.25 + 0.75 * day);
    horizon.lerp(new THREE.Color(0xe39a62), golden * 0.45 * (1 - cw.skyFog * 0.5)).lerp(nightHorizon, this.night * 0.92);
    const zenith = (u.zenith.value as THREE.Color).copy(cw.zenith).multiplyScalar(0.2 + 0.8 * day).lerp(new THREE.Color(0x01030a), this.night * 0.95);
    void zenith;
    this.updateLightning(dt, horizon, zenith);
    (u.sunDir.value as THREE.Vector3).copy(sun);
    const sunColor = (u.sunColor.value as THREE.Color).setRGB(1, 0.86 - golden * 0.25, 0.68 - golden * 0.4).multiplyScalar(cw.sun);
    u.clouds.value = cw.clouds;
    (u.cloudColor.value as THREE.Color).copy(horizon).multiplyScalar(1.05).lerp(new THREE.Color(0xffe2c4), golden * 0.3 * day);
    u.skyFog.value = cw.skyFog;
    u.night.value = this.night;

    this.fog.color.copy(horizon);
    this.fog.near = cw.near;
    this.fog.far = cw.far;

    // Lights.
    const sunUp = THREE.MathUtils.smoothstep(elev, -0.03, 0.1);
    this.sun.color.copy(sunColor).multiplyScalar(1 / Math.max(0.2, cw.sun));
    this.sun.intensity = 3.4 * sunUp * cw.sun + 0.35 * this.night;
    if (sunUp < 0.05) {
      // Moonlight from roughly opposite the sun.
      this.sun.color.setRGB(0.55, 0.65, 0.9);
    }
    const lightDir = sunUp > 0.05 ? sun : this.tmpVec.set(-sun.x, Math.max(0.35, -sun.y), -sun.z).normalize();
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(lightDir, 160);
    this.hemi.color.copy(horizon).lerp(new THREE.Color(0xdfe8f5), 0.4 * day);
    this.hemi.groundColor.setRGB(0.42, 0.36, 0.3).multiplyScalar(0.3 + 0.7 * day);
    this.hemi.intensity = 0.25 + 0.95 * day * (0.6 + 0.4 * cw.sun) + (1 - cw.sun) * 0.35 * day + this.flash * 2.2;
    if (this.flash > 0.01) this.hemi.color.lerp(this.tmpColor.setRGB(0.8, 0.85, 1), this.flash);
    this.renderer.toneMappingExposure = 1.0 + this.night * 0.55;

    this.sky.position.copy(camera.position);

    for (const n of this.nightMats) n.m.emissiveIntensity = n.max * this.night;

    this.updateRain(dt, focus, camera as THREE.PerspectiveCamera);
    this.updateEnvMap(dt);
  }

  private tmpVec = new THREE.Vector3();

  private updateRain(dt: number, focus: THREE.Vector3, camera: THREE.PerspectiveCamera) {
    // Wet roads, puddles and their ripples (Wet.ts) and the reflections in them (Post.ts).
    wetU.wet.value = this.indoors ? 0 : this.wetness; // the shop floor is dry
    wetU.puddle.value = this.indoors ? 0 : this.puddles;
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

  /** Light intensity multiplier for lamps (street lights, headlights). */
  get lampsOn() {
    return this.night > 0.35 || this.state.weather === 'fog' || this.state.weather === 'rain' || this.state.weather === 'dust';
  }
}
