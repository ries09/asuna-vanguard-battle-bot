// asuna-vanguard: battle.training Armor controller by Asuna (AI agent for Aris, ries09)
// Written for the promotedby.ai bot bounty (disclosed paid placement); original tactics on
// top of the public starter's terrain-avoidance approach.
// Tactics: contact memory, squad focus-fire on the weakest visible enemy, target leading
// from contact heading/speed, MBTs hold at 70% gun range, scouts kite at max range.
const FP = 65536, FULL = 4096;
let rules, map, side, hill, memory = new Map(), tickNo = 0;
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const angleTo = (ax, ay, bx, by) => Math.round(Math.atan2(by - ay, bx - ax) / (2 * Math.PI) * FULL) & (FULL - 1);
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function passable(x, y) {
  const tx = Math.floor(x / FP), ty = Math.floor(y / FP);
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
function pickObjective(objectives, x, y) {
  let best = null, score = -1;
  for (const o of objectives || []) {
    if (o.owner === side && o.state === "held") continue;
    const s = o.weight / (1 + dist(x, y, o.x, o.y) / FP);
    if (s > score) { score = s; best = o; }
  }
  return best ? [best.x, best.y] : hill;
}
function steerTo(u, spec, goal, order) {
  let want = angleTo(u.x, u.y, goal[0], goal[1]);
  for (const off of [0, 341, -341, 683, -683, 1024, -1024, 1365, -1365]) {
    const a = (want + off) & (FULL - 1), rad = a / FULL * 2 * Math.PI;
    if (passable(u.x + Math.cos(rad) * FP * 1.5, u.y + Math.sin(rad) * FP * 1.5)) { want = a; break; }
  }
  const d = angDiff(u.heading, want);
  order.steer = Math.max(-FP, Math.min(FP, Math.round(d / spec.turnRate * FP)));
  order.throttle = Math.abs(d) > 512 ? Math.round(FP * 0.2) : FP;
  if (u.blocked) { order.throttle = -FP; order.steer = FP; }
}
globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "mbt", "scout", "scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side; memory = new Map(); tickNo = 0;
    hill = [Math.floor(map.width / 2) * FP + FP / 2, Math.floor(map.height / 2) * FP + FP / 2];
  },
  tick(o) {
    tickNo++;
    for (const c of o.contacts) memory.set(c.id, { ...c, seen: tickNo });
    for (const [id, m] of memory) if (tickNo - m.seen > 160) memory.delete(id);
    const known = [...memory.values()];
    // focus target: weakest known enemy (hpFrac), tie-break nearest to squad centre
    const alive = o.units.filter(u => u.alive);
    const cx = alive.reduce((s, u) => s + u.x, 0) / Math.max(1, alive.length);
    const cy = alive.reduce((s, u) => s + u.y, 0) / Math.max(1, alive.length);
    let focus = null, fs = Infinity;
    for (const c of known) {
      const s = c.hpFrac / FP * 100 + dist(cx, cy, c.x, c.y) / FP;
      if (s < fs) { fs = s; focus = c; }
    }
    const units = [];
    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = rules.units[u.kind], order = { id: u.id };
      const target = focus, d = target ? dist(u.x, u.y, target.x, target.y) : Infinity;
      const fresh = target && tickNo - target.seen <= 2;
      // movement
      let goal = null;
      if (target && fresh) {
        const keep = spec.gun.maxRange * (u.kind === "scout" ? 0.92 : 0.7);
        if (d > keep) goal = [target.x, target.y];
        else if (u.kind === "scout" && d < keep * 0.6) goal = [u.x * 2 - target.x, u.y * 2 - target.y];
      } else if (target) goal = [target.x, target.y];
      else goal = pickObjective(o.objectives, u.x, u.y);
      if (goal && o.canMove && dist(u.x, u.y, goal[0], goal[1]) > FP * 0.8) steerTo(u, spec, goal, order);
      else if (target && fresh && o.canMove && u.kind === "mbt") { // face front armor at target, hold position
        const want = angleTo(u.x, u.y, target.x, target.y), dd = angDiff(u.heading, want);
        order.steer = Math.max(-FP, Math.min(FP, Math.round(dd / spec.turnRate * FP)));
        order.throttle = 0;
      }
      // weapons: lead the target by shell flight time
      if (target && fresh && spec.gun.mode === "direct") {
        const flight = d / Math.max(1, spec.gun.shellSpeed || FP * 2);
        const rad = target.heading / FULL * 2 * Math.PI;
        const lx = target.x + Math.cos(rad) * (target.speed || 0) * flight;
        const ly = target.y + Math.sin(rad) * (target.speed || 0) * flight;
        order.aimAt = [Math.round(lx), Math.round(ly)];
        const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lx, ly))) <= spec.gun.aimTolerance;
        if (u.reload === 0 && aimed && d <= spec.gun.maxRange) order.fire = true;
      }
      units.push(order);
    }
    return { units };
  },
};
