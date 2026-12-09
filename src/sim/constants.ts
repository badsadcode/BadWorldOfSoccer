/** Every tunable number of the match lives here, so balancing never means hunting through logic. */

/** Pitch geometry (metres), standard 105 × 68. */
export const PITCH = {
  halfLength: 52.5,
  halfWidth: 34,
  goalHalfWidth: 3.66,
  goalHeight: 2.44,
  goalDepth: 2.0,
  penaltyDepth: 16.5,
  penaltyHalfWidth: 20.16,
  goalAreaDepth: 5.5,
  goalAreaHalfWidth: 9.16,
  centreRadius: 9.15,
  penaltySpot: 11,
  postRadius: 0.06,
} as const;

export const BALL = {
  radius: 0.11,
  gravity: 9.81,
  /** quadratic air drag: dv/dt = -airDrag · |v| · v */
  airDrag: 0.011,
  /** rolling: dv/dt = -(rollDecel + rollDrag · v) */
  rollDecel: 1.6,
  rollDrag: 0.3,
  /** vertical speed kept after a bounce, and horizontal speed kept on impact */
  bounce: 0.55,
  bounceFriction: 0.82,
  /** below this downward speed the ball stops bouncing and rolls */
  settleSpeed: 1.0,
  /** curl (sideways acceleration, m/s²) dies away at these rates per second */
  spinDecayAir: 0.5,
  spinDecayGround: 4,
  maxSpin: 10,
  postRestitution: 0.6,
} as const;

export const PLAYER = {
  maxSpeed: 7.2,
  accel: 26,
  /** fraction of top speed while dribbling */
  dribbleSpeed: 0.86,
  turnRate: 16,
  radius: 0.32,
  /** ball within this horizontal distance and below controlHeight can be taken */
  controlRadius: 0.7,
  controlHeight: 0.9,
  /** where a dribbled ball sits in front of the feet */
  dribbleOffset: 0.55,
  headMin: 0.9,
  headMax: 2.4,
  headRadius: 0.8,
  /** seconds a player can't touch the ball after kicking it or losing it */
  kickLockout: 0.3,
  /** protection from tackles after winning the ball */
  winProtection: 0.45,
  /** per-second chance (×tackle skill) that a close opponent wins a dribbled ball */
  stealRate: 1.6,
  /** for this long after a kick, nearby opponents can only try to block the ball, not trap it */
  reactionTime: 0.22,
  blockChance: 0.2,
  slideTime: 0.55,
  slideSpeed: 9,
  slideGetUp: 0.45,
  knockedDown: 1.0,
} as const;

export const KEEPER = {
  reach: 1.0,
  diveReach: 1.7,
  diveSpeed: 8.5,
  diveTime: 0.55,
  diveRecover: 0.7,
  maxCatchHeight: 2.7,
  /** shots slower than this are always caught; faster ones may be parried */
  safeCatchSpeed: 17,
  holdTime: 1.1,
} as const;

export const KICK = {
  /** shorter fire presses are passes, longer ones are shots */
  tapTime: 0.16,
  /** holding fire this long gives a full-power shot (it then shoots by itself) */
  maxCharge: 1.0,
  shotMin: 17,
  shotMax: 31,
  passMax: 25,
  passArrive: 5,
  /** passes longer than this are lofted */
  longPass: 30,
  throwMax: 15,
  headerMax: 15,
  /** aftertouch window after a human kick, and its strength */
  aftertouchTime: 0.5,
  aftertouchCurl: 34,
  aftertouchLift: 8,
  aftertouchDip: 5,
} as const;

export const MATCH = {
  /** real seconds per half; the clock shows 45 football minutes over this time */
  halfSeconds: 150,
  goalPause: 3.2,
  halfTimePause: 3.0,
  restartWalkTimeout: 2.5,
  aiRestartDelay: 0.9,
} as const;

export const REFEREE = {
  /** chance a foul goes unseen (the referee is only human. Well, a few lines of code) */
  missChance: 0.1,
  /** free kicks closer than this to goal get a wall */
  wallRange: 30,
  /** how far the other side stands from a free kick or a corner */
  distance: 9.15,
  /** a CPU free-kick taker waits at most this long for the wall to get back */
  freeKickWait: 4,
} as const;

export const SIM_DT = 1 / 60;
