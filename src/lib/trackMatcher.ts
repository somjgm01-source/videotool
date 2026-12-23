import type { Point } from '@/types';

// Pure matching logic for following one person through a clip. Kept free of DOM/video
// so it can be reasoned about and tested on its own.

export type Look = number[];
export type Candidate = Point & { w: number; h: number; score: number; look: Look | null };
export type Sample = Point & { t: number; w: number; h: number };

export type MatcherState = {
  last: Sample; // last confident position
  velocity: Point; // frame units per second
  original: Look | null; // shirt colours when clicked
  reference: Look | null; // shirt colours as they look now
  uncertainSince: number | null;
  // A similar-looking person was right next to ours at the last match, so one box may hide two people.
  neighbourNear: boolean;
  // Similar-looking people around ours, followed along so that ours is not mistaken for one of them.
  rivals: Rival[];
  // Longest side of the person in frame heights: stays the same when they dive or fall.
  size: number;
  steppedAt: number;
  // Seconds without a match while the person should have been in the picture.
  unseen: number;
  // The camera lost sight of the person since the last match.
  wentAway: boolean;
};

type Rival = Point & { t: number; size: number; velocity: Point };

export type StepResult =
  | { kind: 'match'; sample: Sample }
  | { kind: 'wait' } // nothing usable this sample; keep predicting
  | { kind: 'lost' }
  | { kind: 'crowded' };

// Base search radius per sample, in heights of the followed person.
export const MATCH_HEIGHTS = 0.6;
export const SAMPLE_SECONDS = 0.1;
// How much the search radius grows with every sample without a match.
const REACH_GROWTH = 0.35;
// How long we keep predicting through misses or ambiguity before giving up.
export const MAX_GAP_SECONDS = 1.5;
export const MAX_UNCERTAIN_SECONDS = 2;
const WEIGHT_POSITION = 1;
const WEIGHT_SIZE = 0.6;
const WEIGHT_LOOK = 2;
const WEIGHT_DOUBT = 0.5;
const MAX_COST = 1.8;
// Below this colour similarity a detection is someone else (e.g. the player hiding ours), never a match.
const MIN_SIMILARITY = 0.7;
// Within this many heights a similar-looking person counts as a neighbour that could swap with ours.
const NEIGHBOUR_HEIGHTS = 1;
// Smaller or doubtful boxes next to ours are usually an arm or torso, not a neighbour.
const NEIGHBOUR_MIN_SIZE = 0.7;
const NEIGHBOUR_MIN_SCORE = 0.25;
// When two neighbours merge into one box, wait this long for them to separate before trusting it.
const MERGE_WAIT_SECONDS = 0.35;
// A detection this close to the predicted position, in heights, is where our person should be.
const EXPECTED_HEIGHTS = 0.3;
// A clear box right there may differ more in colour: the click may have caught ours turned or half hidden.
const EXPECTED_SIMILARITY = 0.64;
const EXPECTED_SCORE = 0.5;
// A box with this share of its area inside a better box is a body part of the same person.
const PART_SHARE = 0.75;
const STACK_SHARE = 0.6;
// The best candidate must beat the runner-up by this much to be trusted.
const MIN_MARGIN = 0.3;
const VELOCITY_BLEND = 0.3;
const LOOK_BLEND = 0.05;
const LOOK_BLEND_ALONE = 0.15;
// Only learn from detections that clearly wear the same colours.
const LEARN_SIMILARITY = 0.85;
// Heights change slowly; a sudden change means someone is partly hidden or it is someone else.
const SIZE_BLEND = 0.2;
const MAX_SIZE_CHANGE = Math.log(1.6);
// After this long out of sight, only take someone who really looks like our person.
const REFIND_SECONDS = 0.5;
const REFIND_SIMILARITY = 0.8;
const REFIND_SIZE_CHANGE = Math.log(1.4);
// Cap prediction so a noisy velocity cannot throw the search window across the pitch.
const MAX_PREDICT_HEIGHTS = 3;
// Runners turn and brake, so an old velocity counts for less and less.
const VELOCITY_FADE_SECONDS = 0.5;
const MAX_REACH_HEIGHTS = 1.25;
const MAX_REACH_AWAY_HEIGHTS = 3;
// The camera may swing away from someone and back; past this we cannot tell where they would be.
const MAX_AWAY_SECONDS = 5;
// A rival owns a box when it is this many heights closer to it than our person.
const RIVAL_MARGIN = 0.15;
const RIVAL_REACH_HEIGHTS = 0.6;
const RIVAL_MEMORY_SECONDS = 1;

const DARK_V = 0.2;
const GREY_S = 0.25;
const WHITE_V = 0.6;
const HUE_BINS = 12;
// Pitch green, on a hue circle of 6.
const GRASS_HUE = [1.15, 2.7];
const MIN_PERSON_SHARE = 0.2;
export const LOOK_BINS = 3 + HUE_BINS;

export function createMatcher(start: Sample, reference: Look | null, aspect: number): MatcherState {
  return { last: start, velocity: { x: 0, y: 0 }, original: reference, reference, uncertainSince: null, neighbourNear: false, rivals: [], size: sizeOf(start, aspect), steppedAt: start.t, unseen: 0, wentAway: false };
}

// Colour histogram of the torso area of a box, from RGBA pixels of a square canvas.
export function lookOf(
  pixels: Uint8ClampedArray,
  size: number,
  box: { originX: number; originY: number; width: number; height: number },
): Look | null {
  const x0 = Math.max(0, Math.floor(box.originX + box.width * 0.25));
  const x1 = Math.min(size, Math.ceil(box.originX + box.width * 0.75));
  const y0 = Math.max(0, Math.floor(box.originY + box.height * 0.15));
  const y1 = Math.min(size, Math.ceil(box.originY + box.height * 0.5));
  const person = new Array<number>(LOOK_BINS).fill(0);
  const grass = new Array<number>(LOOK_BINS).fill(0);
  let personCount = 0;
  let grassCount = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * size + x) * 4;
      if (addColour(pixels[i], pixels[i + 1], pixels[i + 2], person, grass)) grassCount++;
      else personCount++;
    }
  }
  const total = personCount + grassCount;
  if (total === 0) return null;
  // How much pitch shows around a running body changes with every step, so leave it out, unless the shirt itself is green.
  if (personCount >= MIN_PERSON_SHARE * total) return person.map((value) => value / personCount);
  return person.map((value, i) => (value + grass[i]) / total);
}

// Counts one pixel in the person's or the grass histogram; true means grass.
function addColour(r: number, g: number, b: number, person: number[], grass: number[]): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const v = max / 255;
  const s = max === 0 ? 0 : (max - min) / max;
  if (v < DARK_V || s < GREY_S) {
    person[v < DARK_V ? 0 : v < WHITE_V ? 1 : 2]++;
    return false;
  }
  let hue: number;
  if (max === r) hue = ((g - b) / (max - min) + 6) % 6;
  else if (max === g) hue = (b - r) / (max - min) + 2;
  else hue = (r - g) / (max - min) + 4;
  const isGrass = hue >= GRASS_HUE[0] && hue <= GRASS_HUE[1];
  const bins = isGrass ? grass : person;
  // Share each pixel between the two nearest hues, so a shirt on the edge of a bin does not flip between them.
  const place = (hue / 6) * HUE_BINS;
  const low = Math.floor(place);
  bins[3 + (low % HUE_BINS)] += 1 - (place - low);
  bins[3 + ((low + 1) % HUE_BINS)] += place - low;
  return isGrass;
}

// Bhattacharyya coefficient: 1 means identical colour mix, 0 means nothing in common.
export function similarity(a: Look, b: Look): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.sqrt(a[i] * b[i]);
  return sum;
}

// Where someone last seen at `last` should be at time t. May lie outside the picture.
function expected(last: Point & { t: number }, size: number, velocity: Point, t: number, aspect: number): Point {
  const time = VELOCITY_FADE_SECONDS * (1 - Math.exp(-(t - last.t) / VELOCITY_FADE_SECONDS));
  let dx = velocity.x * time;
  let dy = velocity.y * time;
  const travel = Math.hypot(dx * aspect, dy);
  const limit = MAX_PREDICT_HEIGHTS * size;
  if (travel > limit) {
    dx *= limit / travel;
    dy *= limit / travel;
  }
  return { x: last.x + dx, y: last.y + dy };
}

export function predict(state: MatcherState, t: number, aspect: number): Point {
  return expected(state.last, state.size, state.velocity, t, aspect);
}

// True when so little of the person would show that the detector cannot be expected to see them.
function isOutside(state: MatcherState, spot: Point): boolean {
  const { w, h } = state.last;
  return spot.x < w / 2 || spot.x > 1 - w / 2 || spot.y < h / 2 || spot.y > 1 - h / 2;
}

// The search radius grows the longer we have gone without a confident match.
export function reach(state: MatcherState, t: number): number {
  const steps = Math.max(1, (t - state.last.t) / SAMPLE_SECONDS);
  const limit = state.wentAway ? MAX_REACH_AWAY_HEIGHTS : MAX_REACH_HEIGHTS;
  return state.size * Math.min(limit, MATCH_HEIGHTS * (1 + REACH_GROWTH * (steps - 1)));
}

// How much a detection looks like the followed person. Judged against the clicked look too, so it cannot drift to another shirt.
function likeness(state: MatcherState, candidate: Candidate): number {
  if (!state.reference || !state.original || !candidate.look) return 1;
  return (similarity(state.reference, candidate.look) + similarity(state.original, candidate.look)) / 2;
}

function costOf(state: MatcherState, candidate: Candidate, predicted: Point, radius: number, aspect: number): number {
  const distance = distanceBetween(candidate, predicted, aspect);
  const position = distance / radius;
  const size = Math.abs(Math.log(sizeOf(candidate, aspect) / state.size));
  const look = 1 - likeness(state, candidate);
  return WEIGHT_POSITION * position + WEIGHT_SIZE * size + WEIGHT_LOOK * look + WEIGHT_DOUBT * (1 - candidate.score);
}

// The detector often adds boxes for a torso or legs on top of the whole person. Keep one box per person.
export function withoutParts(detections: Candidate[]): Candidate[] {
  return detections.filter((box) => !detections.some((other) => other !== box && isPartOf(box, other)));
}

function isPartOf(box: Candidate, other: Candidate): boolean {
  if (other.score <= box.score) return false;
  const overlapX = Math.min(box.x + box.w / 2, other.x + other.w / 2) - Math.max(box.x - box.w / 2, other.x - other.w / 2);
  const overlapY = Math.min(box.y + box.h / 2, other.y + other.h / 2) - Math.max(box.y - box.h / 2, other.y - other.h / 2);
  return overlapX > 0 && overlapY > 0 && (overlapX * overlapY) / (box.w * box.h) >= PART_SHARE;
}

// Two overlapping boxes in one column: more likely two halves of one person than two people.
function isStackedOn(box: Candidate, other: Candidate): boolean {
  const overlapX = Math.min(box.x + box.w / 2, other.x + other.w / 2) - Math.max(box.x - box.w / 2, other.x - other.w / 2);
  return overlapX >= STACK_SHARE * Math.min(box.w, other.w) && Math.abs(box.y - other.y) < (box.h + other.h) / 2;
}

// The camera moved: carry the last known position along with the picture.
export function shiftView(state: MatcherState, shift: Point): void {
  state.last = { ...state.last, x: state.last.x + shift.x, y: state.last.y + shift.y };
  state.rivals = state.rivals.map((rival) => ({ ...rival, x: rival.x + shift.x, y: rival.y + shift.y }));
}

function sizeOf(box: { w: number; h: number }, aspect: number): number {
  return Math.max(box.h, box.w * aspect);
}

function distanceBetween(a: Point, b: Point, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

// A loose torso or two people in one box say little about where a rival went.
function isWholeRival(rival: Rival, size: number): boolean {
  return size >= NEIGHBOUR_MIN_SIZE * rival.size && Math.log(size / rival.size) <= MAX_SIZE_CHANGE;
}

// Follows the rivals to their nearest boxes and returns the boxes that are theirs rather than our person's.
function followRivals(state: MatcherState, t: number, boxes: Candidate[], predicted: Point, aspect: number): Set<Candidate> {
  const pairs = state.rivals
    .flatMap((rival) => {
      const spot = expected(rival, rival.size, rival.velocity, t, aspect);
      return boxes.map((box) => ({ rival, box, distance: distanceBetween(spot, box, aspect) / rival.size }));
    })
    .filter(({ rival, box, distance }) => distance <= RIVAL_REACH_HEIGHTS && isWholeRival(rival, sizeOf(box, aspect)))
    .filter(({ box, distance }) => distance + RIVAL_MARGIN < distanceBetween(predicted, box, aspect) / state.size)
    .sort((a, b) => a.distance - b.distance);
  const owned = new Set<Candidate>();
  const moved = new Map<Rival, Rival>();
  for (const { rival, box } of pairs) {
    if (owned.has(box) || moved.has(rival)) continue;
    owned.add(box);
    moved.set(rival, { t, x: box.x, y: box.y, size: blend(rival.size, sizeOf(box, aspect)), velocity: blendVelocity(rival.velocity, rival, box, t - rival.t) });
  }
  state.rivals = state.rivals.map((rival) => moved.get(rival) ?? rival).filter((rival) => t - rival.t <= (rival.x < 0 || rival.x > 1 ? MAX_AWAY_SECONDS : RIVAL_MEMORY_SECONDS));
  return owned;
}

function blend(before: number, now: number): number {
  return before * (1 - SIZE_BLEND) + now * SIZE_BLEND;
}

function mixLook(known: Look | null, seen: Look, share: number): Look {
  return known ? known.map((value, i) => value * (1 - share) + seen[i] * share) : seen;
}

function blendVelocity(velocity: Point, from: Point, to: Point, dt: number): Point {
  if (dt <= 0) return velocity;
  return {
    x: velocity.x * (1 - VELOCITY_BLEND) + ((to.x - from.x) / dt) * VELOCITY_BLEND,
    y: velocity.y * (1 - VELOCITY_BLEND) + ((to.y - from.y) / dt) * VELOCITY_BLEND,
  };
}

// Where a rival would be, seen from our person, if the camera lost sight of both of them.
function awayRival(state: MatcherState, t: number, predicted: Point, aspect: number): Point | null {
  let nearest: Point | null = null;
  let nearestDistance = MAX_REACH_AWAY_HEIGHTS * state.size;
  for (const rival of state.rivals) {
    if (t - rival.t <= REFIND_SECONDS) continue;
    const spot = expected(rival, rival.size, rival.velocity, t, aspect);
    const distance = distanceBetween(spot, predicted, aspect);
    if (distance >= nearestDistance) continue;
    nearest = { x: spot.x - predicted.x, y: spot.y - predicted.y };
    nearestDistance = distance;
  }
  return nearest;
}

// Of two people coming back into view, puts first the one that is placed like ours was next to the rival.
function sortByFormation<T extends { box: Candidate }>(scored: T[], rival: Point, aspect: number): T[] {
  const along = ({ box }: T) => box.x * aspect * rival.x * aspect + box.y * rival.y;
  return scored.slice().sort((a, b) => along(a) - along(b));
}

// Decide which detection (if any) is the followed person at time t. Mutates state.
export function step(state: MatcherState, t: number, detections: Candidate[], aspect: number): StepResult {
  const predicted = predict(state, t, aspect);
  if (isOutside(state, predicted)) state.wentAway = true;
  else state.unseen += t - state.steppedAt;
  state.steppedAt = t;
  const radius = reach(state, t);
  const outOfSight = t - state.last.t > REFIND_SECONDS;
  const minSimilarity = outOfSight ? REFIND_SIMILARITY : MIN_SIMILARITY;
  const maxSizeChange = outOfSight ? REFIND_SIZE_CHANGE : MAX_SIZE_CHANGE;
  const isExpected = (box: Candidate) =>
    !outOfSight && box.score >= EXPECTED_SCORE && distanceBetween(box, predicted, aspect) <= EXPECTED_HEIGHTS * state.size;
  const lookalikes = detections.filter((box) => likeness(state, box) >= (isExpected(box) ? EXPECTED_SIMILARITY : minSimilarity));
  const rivalBoxes = followRivals(state, t, lookalikes, predicted, aspect);
  const scored = lookalikes
    .filter((box) => !rivalBoxes.has(box))
    .filter((box) => distanceBetween(box, predicted, aspect) <= radius)
    .filter((box) => Math.abs(Math.log(sizeOf(box, aspect) / state.size)) <= maxSizeChange)
    .map((box) => ({ box, cost: costOf(state, box, predicted, radius, aspect) }))
    .filter((item) => item.cost <= MAX_COST)
    .sort((a, b) => a.cost - b.cost);

  const companion = state.wentAway ? awayRival(state, t, predicted, aspect) : null;
  const [best, second] = companion ? sortByFormation(scored, companion, aspect) : scored;
  // After a while out of sight our prediction is too rough to choose between two similar people,
  // unless they left together: then the one that stood left of the other still does.
  const confident = companion
    ? second !== undefined && scored.length === 2
    : best !== undefined && (second === undefined || (!outOfSight && second.cost - best.cost >= MIN_MARGIN));

  if (!confident) {
    if (best !== undefined) {
      // Someone is there but we cannot tell who: keep predicting until they separate.
      if (state.uncertainSince === null) state.uncertainSince = t;
      return t - state.uncertainSince > MAX_UNCERTAIN_SECONDS ? { kind: 'crowded' } : { kind: 'wait' };
    }
    return state.unseen > MAX_GAP_SECONDS || t - state.last.t > MAX_AWAY_SECONDS ? { kind: 'lost' } : { kind: 'wait' };
  }

  const { box } = best;
  const dt = t - state.last.t;
  // Two similar players became one box: unless it is right where we expect ours, it could be either, so coast until they split.
  const offset = distanceBetween(box, predicted, aspect);
  if (state.neighbourNear && scored.length === 1 && dt <= MERGE_WAIT_SECONDS && offset > EXPECTED_HEIGHTS * state.size) {
    return { kind: 'wait' };
  }

  state.velocity = blendVelocity(state.velocity, state.last, box, dt);
  // Only learn appearance when the person stands alone, so a neighbour's colours never leak in.
  const look = box.look;
  const standsAlone =
    isExpected(box) &&
    !detections.some((other) => other !== box && other.score >= NEIGHBOUR_MIN_SCORE && distanceBetween(other, box, aspect) <= NEIGHBOUR_HEIGHTS * box.h);
  if (look && standsAlone) {
    // Nobody else around, so this is ours for certain: also correct a first look that caught someone else's shirt.
    state.original = mixLook(state.original, look, LOOK_BLEND_ALONE);
    state.reference = mixLook(state.reference, look, LOOK_BLEND_ALONE);
  } else if (look && scored.length === 1 && likeness(state, box) >= LEARN_SIMILARITY) {
    state.reference = mixLook(state.reference, look, LOOK_BLEND);
  }
  state.uncertainSince = null;
  state.unseen = 0;
  state.wentAway = false;
  state.size = blend(state.size, sizeOf(box, aspect));
  const others = lookalikes.filter((other) => other !== box && other.score >= NEIGHBOUR_MIN_SCORE && other.h >= NEIGHBOUR_MIN_SIZE * box.h);
  state.neighbourNear = others.some((other) => distanceBetween(other, box, aspect) <= NEIGHBOUR_HEIGHTS * box.h);
  // New rivals only join while we know which box is ours, or our own person could end up as their own rival.
  const newcomers = box.score < NEIGHBOUR_MIN_SCORE ? [] : others.filter((other) => !rivalBoxes.has(other) && !isStackedOn(other, box));
  state.rivals.push(...newcomers.map((other) => ({ t, x: other.x, y: other.y, size: sizeOf(other, aspect), velocity: { x: 0, y: 0 } })));
  state.last = { t, x: box.x, y: box.y, w: blend(state.last.w, box.w), h: blend(state.last.h, box.h) };
  return { kind: 'match', sample: state.last };
}
