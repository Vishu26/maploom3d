export function followAngle(current, target, rate, dt) {
  const delta = target-current;
  return current + Math.atan2(Math.sin(delta),Math.cos(delta)) * -Math.expm1(-rate*dt);
}

export const crouchDrop = .40;
export const standingHeight = 1.81;

export function travelPace(bike, fast, crouch) {
  if (bike) return fast ? 11.8 : 9.2;
  const upright = fast && !crouch ? 4.5 : 1.8;
  return upright + (.95 - upright) * crouch;
}

export function jumpMotion() {
  const takeoff = .14, recovery = .24, gravity = 11.2;
  let phase = "ground", time = 0, velocity = 0, impulse = 0;
  return {
    get grounded() { return phase !== "air"; },
    get velocity() { return velocity; },
    get phase() { return phase; },
    get progress() {
      if (phase === "air") return Math.min(1, (impulse - velocity) / (2 * impulse));
      return phase === "load" ? time / takeoff : phase === "land" ? time / recovery : 0;
    },
    reset() { phase = "ground"; time = velocity = 0; },
    launch(bike) {
      if (phase !== "ground" && !(phase === "land" && time >= .14)) return;
      impulse = bike ? 2.55 : 3.55;
      phase = bike ? "air" : "load";
      time = 0;
      velocity = bike ? impulse : 0;
    },
    step(y,floor,ceiling,dt) {
      if (phase === "load") {
        time += dt;
        if (time < takeoff) return floor;
        dt = time - takeoff;
        phase = "air"; time = 0; velocity = impulse; y = floor;
      } else if (phase !== "air") {
        if (phase === "land" && (time += dt) >= recovery) phase = "ground";
        return floor;
      }
      const next = y + velocity * dt - .5 * gravity * dt * dt;
      if (next >= ceiling && velocity > 0) {
        velocity=0;
        return Math.max(floor,ceiling);
      }
      velocity -= gravity * dt;
      if (next <= floor && velocity<=0) {
        phase = "land"; time = velocity = 0;
        return floor;
      }
      return Math.max(next,floor);
    },
  };
}

export function approachSpeed(current, target, dt, bike = false) {
  const braking = Math.abs(target) < Math.abs(current) || current * target < 0;
  const acceleration = bike ? (braking ? 7 : 3.2) : (braking ? 10 : 6.8);
  const step = acceleration * dt;
  return current + Math.max(-step, Math.min(step, target - current));
}
