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
    const s = o.weight * 100 - dist(x, y, o.x, o.y) / FP;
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

// A* grid pathfinding (terrainSpeed>0 passable), cached per unit+goal tile
let navCache=new Map();
function findPath(sx,sy,gx,gy){
  const W=map.width,H=map.height;
  const pass=(x,y)=>x>=0&&y>=0&&x<W&&y<H&&(rules.terrainSpeed[map.terrain[y*W+x]]??0)>0;
  if(!pass(gx,gy)){let best=null,bd=1e9;for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){if(pass(gx+dx,gy+dy)){const d=dx*dx+dy*dy;if(d<bd){bd=d;best=[gx+dx,gy+dy];}}}if(!best)return null;[gx,gy]=best;}
  const key=sx+','+sy+'>'+gx+','+gy;
  const open=[[0,sx,sy]],came=new Map(),gs=new Map([[sx+sy*W,0]]);
  const h=(x,y)=>Math.abs(x-gx)+Math.abs(y-gy);
  let guard=0;
  while(open.length&&guard++<8000){
    let bi=0;for(let i=1;i<open.length;i++)if(open[i][0]<open[bi][0])bi=i;
    const[,x,y]=open.splice(bi,1)[0];
    if(x===gx&&y===gy){const path=[];let cur=x+y*W;while(cur!==undefined){path.push([cur%W,Math.floor(cur/W)]);cur=came.get(cur);}return path.reverse();}
    for(const[dx,dy]of[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
      const nx=x+dx,ny=y+dy;if(!pass(nx,ny))continue;
      if(dx&&dy&&(!pass(x+dx,y)||!pass(x,y+dy)))continue;
      const ng=(gs.get(x+y*W)??1e9)+(dx&&dy?1.41:1);
      if(ng<(gs.get(nx+ny*W)??1e9)){gs.set(nx+ny*W,ng);came.set(nx+ny*W,x+y*W);open.push([ng+h(nx,ny),nx,ny]);}
    }
  }
  return null;
}
function navGoal(u,goal){
  const gx=Math.floor(goal[0]/FP),gy=Math.floor(goal[1]/FP);
  let c=navCache.get(u.id);
  if(!c||c.gx!==gx||c.gy!==gy||tickNo-c.at>240){
    const p=findPath(Math.floor(u.x/FP),Math.floor(u.y/FP),gx,gy);
    c={gx,gy,at:tickNo,path:p,i:0};navCache.set(u.id,c);
  }
  if(!c.path||!c.path.length)return goal;
  while(c.i<c.path.length-1&&dist(u.x,u.y,c.path[c.i][0]*FP+FP/2,c.path[c.i][1]*FP+FP/2)<FP*1.2)c.i++;
  // lookahead: furthest path point within 4 tiles with clear-ish line (passable samples)
  let j=c.i;
  for(let k=c.i+1;k<Math.min(c.path.length,c.i+6);k++){
    const px=c.path[k][0]*FP+FP/2,py=c.path[k][1]*FP+FP/2;
    let ok=true;const steps=8;
    for(let t=1;t<steps;t++){if(!passable(u.x+(px-u.x)*t/steps,u.y+(py-u.y)*t/steps)){ok=false;break;}}
    if(ok)j=k;else break;
  }
  return [c.path[j][0]*FP+FP/2,c.path[j][1]*FP+FP/2];
}
globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "mbt", "mbt"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side; memory = new Map(); tickNo = 0; navCache = new Map();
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
        const keep = spec.gun.maxRange * (u.kind === "scout" ? 0.92 : 0.85);
        if (d > keep) goal = [target.x, target.y];
        else if (u.kind === "scout" && d < keep * 0.5) goal = [u.x * 2 - target.x, u.y * 2 - target.y];
        else goal = null; // hold still: moving adds dispersion
      } else if (target) goal = [target.x, target.y];
      else goal = pickObjective(o.objectives, u.x, u.y);
      if (goal && o.canMove && dist(u.x, u.y, goal[0], goal[1]) > FP * 0.8) steerTo(u, spec, navGoal(u, goal), order);
      // weapons: lead the target by shell flight time
      if (target && fresh && spec.gun.mode === "direct") {
        const flight = d / Math.max(1, spec.gun.shellSpeed || FP * 2);
        const rad = target.heading / FULL * 2 * Math.PI;
        const lx = target.x + Math.cos(rad) * (target.speed || 0) * flight;
        const ly = target.y + Math.sin(rad) * (target.speed || 0) * flight;
        order.aimAt = [Math.round(lx), Math.round(ly)];
        const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lx, ly))) <= spec.gun.aimTolerance;
        if (u.reload === 0 && u.ammo !== 0 && aimed && d <= spec.gun.maxRange) order.fire = true;
      }
      units.push(order);
    }
    return { units };
  },
};
