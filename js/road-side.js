// @ts-check
// ============================================================
// WHICH SIDE OF THE ROAD — the one place that says left or right (#917)
// ============================================================
//
// Everything on the road (cones, presents, the bike's _lateralOffset) is placed at
// roadPoint + (cos heading, -sin heading) × offset. Facing the way the road goes, with y up, that
// direction is the rider's LEFT: a positive offset is on the left of the screen, a negative one on the
// right. Code that took "negative = left" pointed the tutorial's arrow, its present marker and the
// stoker's lane map at the wrong side until 2027-01-01. Measured on screen by smoke:cone-prompt.

/** Is something at this road offset on the rider's right? @param {number} offset */
export const onRidersRight = (offset) => offset < 0;
