











 
 
 

import type { EffectDefinition } from "@/components/visual/sensoryui/sounds/core/effects";

export type OscillatorWaveform = "sine" | "square" | "sawtooth" | "triangle";







export interface InstrumentConfig {
   
  filterFreq: number;
   
  q: number;
   
  oscType: OscillatorWaveform;
   
  decayMult: number;
   
  gainMult: number;
   
  pitchMult: number;
   
  effects?: EffectDefinition[];
}

 
 
 

 
export const SOFT_INSTRUMENT: InstrumentConfig = {
  filterFreq: 2000,
  q: 1,
  oscType: "sine",
  decayMult: 1.5,
  gainMult: 0.7,
  pitchMult: 0.8,
};

 
export const AERO_INSTRUMENT: InstrumentConfig = {
  filterFreq: 3500,
  q: 2,
  oscType: "sine",
  decayMult: 1.0,
  gainMult: 0.9,
  pitchMult: 1.0,
};

 
export const ARCADE_INSTRUMENT: InstrumentConfig = {
  filterFreq: 4000,
  q: 8,
  oscType: "square",
  decayMult: 0.5,
  gainMult: 1.0,
  pitchMult: 1.5,
};

 
export const ORGANIC_INSTRUMENT: InstrumentConfig = {
  filterFreq: 2500,
  q: 3,
  oscType: "triangle",
  decayMult: 1.3,
  gainMult: 0.85,
  pitchMult: 0.9,
};

 
export const GLASS_INSTRUMENT: InstrumentConfig = {
  filterFreq: 6000,
  q: 10,
  oscType: "sine",
  decayMult: 1.2,
  gainMult: 0.75,
  pitchMult: 1.8,
};

 
export const INDUSTRIAL_INSTRUMENT: InstrumentConfig = {
  filterFreq: 3000,
  q: 12,
  oscType: "sawtooth",
  decayMult: 0.6,
  gainMult: 1.0,
  pitchMult: 0.7,
};

 
export const MINIMAL_INSTRUMENT: InstrumentConfig = {
  filterFreq: 2000,
  q: 1,
  oscType: "sine",
  decayMult: 0.8,
  gainMult: 0.4,
  pitchMult: 1.0,
};

 
export const RETRO_INSTRUMENT: InstrumentConfig = {
  filterFreq: 1500,
  q: 2,
  oscType: "square",
  decayMult: 1.1,
  gainMult: 0.8,
  pitchMult: 0.85,
};

 
export const CRISP_INSTRUMENT: InstrumentConfig = {
  filterFreq: 5500,
  q: 4,
  oscType: "triangle",
  decayMult: 0.6,
  gainMult: 1.0,
  pitchMult: 1.1,
};

 
 
 

export const INSTRUMENTS = {
  soft: SOFT_INSTRUMENT,
  aero: AERO_INSTRUMENT,
  arcade: ARCADE_INSTRUMENT,
  organic: ORGANIC_INSTRUMENT,
  glass: GLASS_INSTRUMENT,
  industrial: INDUSTRIAL_INSTRUMENT,
  minimal: MINIMAL_INSTRUMENT,
  retro: RETRO_INSTRUMENT,
  crisp: CRISP_INSTRUMENT,
} as const;

export type InstrumentName = keyof typeof INSTRUMENTS;

 
 
 




export function createNoiseBuffer(
  ctx: AudioContext,
  duration: number,
  type: "white" | "pink" | "brown" = "white"
): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  if (type === "white") {
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  } else if (type === "pink") {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
  } else {
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + (0.02 * white)) / 1.02;
      data[i] = lastOut * 3.5;
    }
  }

  return buffer;
}




export function applyDecayToBuffer(
  buffer: AudioBuffer,
  decayRate: number = 0.3
): void {
  const data = buffer.getChannelData(0);
  const length = data.length;
  for (let i = 0; i < length; i++) {
    data[i] *= Math.exp(-i / (length * decayRate));
  }
}




export function createOscillator(
  ctx: AudioContext,
  freq: number,
  instrument: InstrumentConfig
): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.type = instrument.oscType;
  osc.frequency.value = freq * instrument.pitchMult;
  return osc;
}




export function createEnvelopedGain(
  ctx: AudioContext,
  time: number,
  volume: number,
  duration: number,
  instrument: InstrumentConfig
): GainNode {
  const gain = ctx.createGain();
  const attackTime = 0.005;
  const decayTime = duration * instrument.decayMult;

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(volume * instrument.gainMult, time + attackTime);
  gain.gain.exponentialRampToValueAtTime(0.001, time + attackTime + decayTime);

  return gain;
}




export function createFilter(
  ctx: AudioContext,
  freq: number,
  q: number,
  type: BiquadFilterType = "bandpass"
): BiquadFilterNode {
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  return filter;
}
