import {clamp} from "./geometry.js";

// Trace the camera boom with enough clearance for the near clipping plane.
// Retraction is immediate when turning at a corner. The return to full length is damped.
export function chaseView(player, yaw, pitch, bike, previous, dt, campus, eyeDrop = 0) {
  const {x,y,z} = player, sin = Math.sin(yaw), cos = Math.cos(yaw);
  const pivot = y + (bike ? 1.43 : 1.39 - eyeDrop);
  const angle = clamp(.28 - pitch, -.32, 1.12);
  const desired = bike ? 4.25 : 3.45;
  const horizontal = Math.cos(angle), vertical = Math.sin(angle);
  let clear = desired;
  const count = Math.ceil(desired / .15);
  for (let i = 1; i <= count; i++) {
    const d = desired * i / count;
    const cx = x + sin * d * horizontal, cz = z + cos * d * horizontal;
    const cy = pivot + d * vertical, floor = campus.walkHeight(cx,cz);
    if (cy < floor + .22 || cy > campus.overhead(cx,cz)-.12 ||
        campus.blocked(cx,cz) || campus.blocked(cx + cos*.14,cz - sin*.14) ||
        campus.blocked(cx - cos*.14,cz + sin*.14)) {
      clear = desired * (i-1) / count;
      break;
    }
  }
  const distance = previous == null || clear <= previous ? clear :
    clear + (previous-clear) * Math.exp(-5.5*dt);
  const inset = clamp((.85-distance)/.85,0,1);
  const cx=x+sin*distance*horizontal,cz=z+cos*distance*horizontal;
  return {
    x:cx, y:Math.min(pivot+distance*vertical+.22*inset,campus.overhead(cx,cz)-.12), z:cz,
    aimX:x-sin*.64, aimY:pivot+Math.tan(pitch-.10)*.64, aimZ:z-cos*.64,
    distance, showAvatar:distance > .80,
  };
}
