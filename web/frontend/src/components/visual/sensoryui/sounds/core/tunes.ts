












 
 
 

 
export const NOTES = {
   
  C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.0, A3: 220.0, B3: 246.94,
   
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
   
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, B5: 987.77,
   
  C6: 1046.5, D6: 1174.66, E6: 1318.51
} as const;

 
 
 

export type TuneType =
  | "click"         
  | "pop"           
  | "toggle"        
  | "tick"          
  | "sweep"         
  | "chime"         
  | "arpeggio"      
  | "chord"         
  | "burst"         
  | "pulse"         
  | "drop"          
  | "rise"          
  | "wobble"        
  | "boop"          
  | "bounce"        
  | "spring"        

export interface BaseTune {
  type: TuneType;
   
  duration: number;
   
  frequency?: number;
   
  endFrequency?: number;
   
  notes?: number[];
   
  noteDuration?: number;
   
  noteGap?: number;
   
  filterFreq?: number;
   
  filterQ?: number;
   
  volume?: number;
   
  attack?: number;
   
  decay?: number;
   
  sustain?: number;
   
  release?: number;
   
  harmonics?: boolean;
   
  harmonicRatio?: number;
   
  harmonicVolume?: number;
   
  fmRatio?: number;
   
  fmDepth?: number;
   
  modFreq?: number;
   
  modDepth?: number;
   
  pulseCount?: number;
   
  meta?: Record<string, unknown>;
}

 
 
 
 
 

export const INTERACTION_TUNES: Record<string, BaseTune> = {
  

  tap: {
    type: "click",
    duration: 0.008,
    filterFreq: 3800,
    filterQ: 2.5,
    volume: 0.28,
    meta: { decayConstant: 35 }
  },

  

  subtle: {
    type: "click",
    duration: 0.008,
    filterFreq: 3600,
    filterQ: 3.5,
    volume: 0.25,
    meta: { decayConstant: 25 }
  },

  

  toggle: {
    type: "pop",
    duration: 0.035,
    frequency: 700,
    endFrequency: 480,
    volume: 0.28,
    fmRatio: 0.5,
    fmDepth: 60,
    attack: 0.001,
    decay: 0.03,
  },

  

  confirm: {
    type: "click",
    duration: 0.012,
    filterFreq: 5500,
    filterQ: 4,
    volume: 0.30,
    meta: { decayConstant: 55 }
  },
};

 
 
 

export const NAVIGATION_TUNES: Record<string, BaseTune> = {
   
  forward: {
    type: "sweep",
    duration: 0.14,
    frequency: 280,
    endFrequency: 440,
    volume: 0.28,
    harmonics: true,
    harmonicRatio: 4,
    harmonicVolume: 0.08
  },

   
  backward: {
    type: "sweep",
    duration: 0.14,
    frequency: 440,
    endFrequency: 280,
    volume: 0.28,
    harmonics: true,
    harmonicRatio: 4,
    harmonicVolume: 0.08
  },

  

  tab: {
    type: "pop",
    duration: 0.04,
    frequency: 1100,
    endFrequency: 1500,
    volume: 0.28,
    fmRatio: 0.5,
    fmDepth: 50,
    attack: 0.001,
    decay: 0.035
  },
};

 
 
 
 
 

export const NOTIFICATION_TUNES: Record<string, BaseTune> = {
  

  info: {
    type: "chime",
    duration: 0.22,
    frequency: 880,
    volume: 0.35,
    sustain: 0.04,
    release: 0.12,
    fmRatio: 2,
    fmDepth: 120,
    harmonics: true,
    harmonicRatio: 2,
    harmonicVolume: 0.08
  },

  

  success: {
    type: "arpeggio",
    duration: 0.45,
    notes: [523.25, 659.25, 783.99],
    noteDuration: 0.08,
    noteGap: 0.07,
    volume: 0.35,
    fmRatio: 0.5,
    fmDepth: 60,
    meta: { finalRing: 0.3 }
  },

  

  warning: {
    type: "arpeggio",
    duration: 0.35,
    notes: [440, 466],
    noteDuration: 0.06,
    noteGap: 0.01,
    volume: 0.35,
    meta: { finalRing: 0.12 }
  },

  

  error: {
    type: "burst",
    duration: 0.2,
    frequency: 320,
    endFrequency: 140,
    filterFreq: 1200,
    filterQ: 1.5,
    volume: 0.40,
    meta: { endFilterFreq: 400 }
  },
};

 
 
 
 

export const OVERLAY_TUNES: Record<string, BaseTune> = {
  

  open: {
    type: "rise",
    duration: 0.18,
    frequency: 350,
    endFrequency: 1000,
    volume: 0.28,
    fmRatio: 0.5,
    fmDepth: 40,
    meta: { clickLayer: true, clickGain: 0.20 }
  },

  

  close: {
    type: "drop",
    duration: 0.18,
    frequency: 800,
    endFrequency: 350,
    volume: 0.28,
    fmRatio: 0.5,
    fmDepth: 40,
    meta: { clickLayer: true, clickGain: 0.20 }
  },

  

  expand: {
    type: "rise",
    duration: 0.12,
    frequency: 500,
    endFrequency: 700,
    volume: 0.25,
    fmRatio: 0.5,
    fmDepth: 30,
    meta: { clickLayer: true, clickGain: 0.15 }
  },

  

  collapse: {
    type: "drop",
    duration: 0.12,
    frequency: 700,
    endFrequency: 500,
    volume: 0.25,
    fmRatio: 0.5,
    fmDepth: 30,
    meta: { clickLayer: true, clickGain: 0.15 }
  },
};

 
 
 

export const HERO_TUNES: Record<string, BaseTune> = {
  

  complete: {
    type: "arpeggio",
    duration: 0.9,
    notes: [523.25, 659.25, 783.99, 1046.5],
    noteDuration: 0.06,
    noteGap: 0.015,
    volume: 0.45,
    fmRatio: 0.5,
    fmDepth: 80,
    meta: { finalRing: 0.4, shimmerCents: 7 }
  },

  

  milestone: {
    type: "arpeggio",
    duration: 0.5,
    notes: [523.25, 659.25, 783.99],
    noteDuration: 0.06,
    noteGap: 0.07,
    volume: 0.40,
    fmRatio: 0.5,
    fmDepth: 60,
    meta: { finalRing: 0.25, shimmerCents: 7 }
  }
};

 
 
 
 

export const EXTENDED_TUNES: Record<string, BaseTune> = {
   
  pop: {
    type: "pop",
    duration: 0.06,
    frequency: 400,
    endFrequency: 150,
    volume: 0.25,
    fmRatio: 0.5,
    fmDepth: 40,
    attack: 0.001,
    decay: 0.05
  },

   
  boop: {
    type: "boop",
    duration: 0.1,
    frequency: 600,
    endFrequency: 250,
    volume: 0.22,
    fmRatio: 0.5,
    fmDepth: 40,
  },

   
  bounce: {
    type: "bounce",
    duration: 0.12,
    frequency: 350,
    endFrequency: 180,
    volume: 0.25,
  },

   
  spring: {
    type: "spring",
    duration: 0.15,
    frequency: 400,
    endFrequency: 900,
    volume: 0.22,
    fmRatio: 0.5,
    fmDepth: 50,
  },

   
  tick: {
    type: "tick",
    duration: 0.025,
    filterFreq: 3500,
    filterQ: 5,
    volume: 0.20
  },

   
  drop: {
    type: "drop",
    duration: 0.1,
    frequency: 600,
    endFrequency: 300,
    volume: 0.25,
    harmonics: true,
    harmonicRatio: 0.5,
    harmonicVolume: 0.2
  },

   
  hover: {
    type: "tick",
    duration: 0.02,
    filterFreq: 4000,
    filterQ: 3,
    volume: 0.15
  },

   
  select: {
    type: "pop",
    duration: 0.05,
    frequency: 1400,
    volume: 0.25,
    fmRatio: 0.5,
    fmDepth: 60,
    attack: 0.002,
    decay: 0.04
  },

   
  deselect: {
    type: "pop",
    duration: 0.04,
    frequency: 1200,
    volume: 0.22,
    fmRatio: 0.5,
    fmDepth: 60,
    attack: 0.001,
    decay: 0.03
  },

   
  lock: {
    type: "drop",
    duration: 0.08,
    frequency: 500,
    endFrequency: 350,
    volume: 0.25,
    harmonics: true,
    harmonicRatio: 2,
    harmonicVolume: 0.10
  },

   
  unlock: {
    type: "rise",
    duration: 0.08,
    frequency: 350,
    endFrequency: 500,
    volume: 0.25,
    harmonics: true,
    harmonicRatio: 2,
    harmonicVolume: 0.10
  },

   
  copy: {
    type: "pop",
    duration: 0.04,
    frequency: 1200,
    endFrequency: 1400,
    volume: 0.25,
    fmRatio: 0.5,
    fmDepth: 50,
  },

   
  undo: {
    type: "sweep",
    duration: 0.12,
    frequency: 900,
    endFrequency: 600,
    volume: 0.25,
  },

   
  redo: {
    type: "sweep",
    duration: 0.12,
    frequency: 600,
    endFrequency: 900,
    volume: 0.25,
  },

   
  delete: {
    type: "burst",
    duration: 0.15,
    frequency: 300,
    endFrequency: 100,
    filterFreq: 800,
    filterQ: 1.5,
    volume: 0.30,
    meta: { endFilterFreq: 300 }
  },

   
  refresh: {
    type: "wobble",
    duration: 0.15,
    frequency: 523,
    modFreq: 8,
    modDepth: 40,
    volume: 0.25
  },

   
  sparkle: {
    type: "chime",
    duration: 0.3,
    frequency: 1047,
    volume: 0.22,
    sustain: 0.04,
    release: 0.15,
    fmRatio: 3.5,
    fmDepth: 200,
    harmonics: true,
    harmonicRatio: 2,
    harmonicVolume: 0.10,
    meta: { shimmerCents: 7 }
  },

   
  heart: {
    type: "arpeggio",
    duration: 0.25,
    notes: [500, 523],
    noteDuration: 0.06,
    noteGap: 0.08,
    volume: 0.25,
    fmRatio: 2.5,
    fmDepth: 100,
    meta: { finalRing: 0.15 }
  },
};

 
 
 

export const ALL_TUNES = {
  interaction: INTERACTION_TUNES,
  overlay: OVERLAY_TUNES,
  navigation: NAVIGATION_TUNES,
  notification: NOTIFICATION_TUNES,
  hero: HERO_TUNES,
  extended: EXTENDED_TUNES
} as const;

export type TuneCategory = keyof typeof ALL_TUNES;
