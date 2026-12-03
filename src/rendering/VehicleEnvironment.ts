import * as THREE from 'three';
import { TIME_OF_DAY } from './DaylightRig';
import type { TimeOfDayPreset } from './DaylightRig';
import type { VehicleBodyParts } from '../world/VehicleBodies';

/**
 * Phase 1B — PBR materials + environment reflections, no binaries.
 *
 * What already existed: DaylightRig built ONE shared scene environment
 * with PMREMGenerator from the procedural `environmentTexture()` canvas
 * (a fixed late-morning gradient), and `scene.environment` applied it to
 * every standard/physical material automatically. Vehicle paint was
 * already a clearcoat physical material and glass already carried an
 * envMapIntensity.
 *
 * What this phase adds:
 * 1. The env map now follows the time-of-day sky instead of staying a
 *    morning gradient: `buildSkyEnvironmentTarget()` renders the active
 *    preset's sky (zenith / horizon / ground + sun glow) to an equirect
 *    canvas and PMREMs it. DaylightRig regenerates it only when the
 *    preset actually changes — never per frame, one shared map.
 * 2. Vehicle paint/glass move to tuned PBR values (clearcoat 1.0, glass
 *    near-mirror metalness) in one place, applied to procedural bodies
 *    at build time and to imported shells via `applySharedEnvironment`.
 * 3. `skyGradientStops()` is the pure, node-testable heart of (1): the
 *    preset → gradient mapping, with no canvas or WebGL involved.
 */

export const VEHICLE_PAINT_PBR = {
  metalness: 0.1,
  roughness: 0.3,
  clearcoat: 1,
  clearcoatRoughness: 0.08,
  envMapIntensity: 1,
} as const;

export const VEHICLE_GLASS_PBR = {
  metalness: 0.85,
  roughness: 0.05,
  envMapIntensity: 1.5,
} as const;

/** Apply the tuned PBR values to a built body's paint + glass. */
export function applyVehiclePbr(parts: VehicleBodyParts): void {
  parts.paint.metalness = VEHICLE_PAINT_PBR.metalness;
  parts.paint.roughness = VEHICLE_PAINT_PBR.roughness;
  parts.paint.clearcoat = VEHICLE_PAINT_PBR.clearcoat;
  parts.paint.clearcoatRoughness = VEHICLE_PAINT_PBR.clearcoatRoughness;
  parts.paint.envMapIntensity = VEHICLE_PAINT_PBR.envMapIntensity;
  parts.glass.metalness = VEHICLE_GLASS_PBR.metalness;
  parts.glass.roughness = VEHICLE_GLASS_PBR.roughness;
  parts.glass.envMapIntensity = VEHICLE_GLASS_PBR.envMapIntensity;
}

/**
 * Point every standard/physical material under `root` at the shared
 * scene environment. Imported shells arrive with whatever the author
 * set (often envMapIntensity 0 or absent); this normalises them to the
 * one shared env map instead of giving each vehicle its own.
 */
export function applySharedEnvironment(root: THREE.Object3D, envMapIntensity = 1): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (material instanceof THREE.MeshStandardMaterial) material.envMapIntensity = envMapIntensity;
    }
  });
}

export interface SkyGradientStop {
  offset: number;
  color: [number, number, number];
}

function hexToRgb(hex: number): [number, number, number] {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

/**
 * Pure preset → sky gradient mapping (zenith → horizon → ground).
 * Morning is bright, night is near-black; the canvas builder and the
 * tests both read this, so the env map can never disagree with the sky.
 */
export function skyGradientStops(preset: TimeOfDayPreset): SkyGradientStop[] {
  const values = TIME_OF_DAY[preset];
  return [
    { offset: 0, color: values.skyZenith },
    { offset: 0.48, color: values.skyHorizon },
    { offset: 0.55, color: values.skyHorizon },
    { offset: 1, color: hexToRgb(values.hemisphereGround) },
  ];
}

/** Mean luminance of a gradient's colours (0..1) — the test hook for "night is darker than morning". */
export function skyGradientLuminance(stops: readonly SkyGradientStop[]): number {
  let total = 0;
  for (const stop of stops) {
    const [r, g, b] = stop.color;
    total += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return stops.length ? total / stops.length : 0;
}

function rgbCss(color: [number, number, number]): string {
  const [r, g, b] = color;
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
}

/**
 * Runtime only (needs `document` + WebGL): render the active preset's
 * sky to a 512x256 equirect canvas — vertical gradient from
 * `skyGradientStops` plus a soft sun-glow blob at the preset's sun
 * direction — and PMREM it into a render target. The caller owns the
 * returned target and disposes the previous one. Never call per frame:
 * DaylightRig calls this only when the time-of-day preset changes.
 */
export function buildSkyEnvironmentTarget(
  renderer: THREE.WebGLRenderer,
  preset: TimeOfDayPreset,
): THREE.WebGLRenderTarget {
  const values = TIME_OF_DAY[preset];
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Sky environment needs Canvas 2D.');
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  for (const stop of skyGradientStops(preset)) gradient.addColorStop(stop.offset, rgbCss(stop.color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 256);
  // Sun glow: equirect x = azimuth, y = elevation. A soft radial blob is
  // all the PMREM blur needs — the exact disc is the sky shader's job.
  const sun = new THREE.Vector3(...values.sunOffset).normalize();
  const sunX = ((Math.atan2(sun.x, sun.z) / (Math.PI * 2) + 0.5) % 1) * 512;
  const sunY = (0.5 - Math.asin(Math.max(-1, Math.min(1, sun.y))) / Math.PI) * 256;
  const glow = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 90);
  const [gr, gg, gb] = values.sunGlowColor;
  glow.addColorStop(0, `rgba(${Math.round(gr * 255)},${Math.round(gg * 255)},${Math.round(gb * 255)},0.9)`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromEquirectangular(texture);
  pmrem.dispose();
  texture.dispose();
  return target;
}
