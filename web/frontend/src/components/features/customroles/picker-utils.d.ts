export type Rgb = [number, number, number];

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export function duration(seconds: number): string;
export function formatSize(bytes: number): string;
export function clamp(value: number, low: number, high: number): number;
export function normalizeHex(input: string | null | undefined): string | null;
export function hexToRgb(hex: string): Rgb;
export function rgbToHex(rgb: Rgb): string | null;
export function rgbToHsv(rgb: Rgb): Hsv;
export function hsvToRgb(hsv: Hsv): Rgb;
export function luminance(hex: string): number;
export function contrast(first: string, second: string): number;
