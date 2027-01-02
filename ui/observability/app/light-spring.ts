export function lightSpring() {
  let position: number[] = [];
  let last = 0;
  const velocity = [0, 0, 0, 0, 0, 0];
  return (goal: number[], now: number, following: boolean) => {
    if (!position.length) position = goal.slice();
    // Retain velocity on reversal. A slower spring carries the light home.
    const dt = Math.min((now - last) / 1000, 0.032);
    last = now;
    const speed = following ? 27 : 12;
    const decay = Math.exp(-speed * dt);
    let moving = false;
    for (let i = 0; i < goal.length; i++) {
      const delta = position[i] - goal[i];
      const slope = velocity[i] + speed * delta;
      velocity[i] = (velocity[i] - speed * slope * dt) * decay;
      position[i] = goal[i] + (delta + slope * dt) * decay;
      if (Math.abs(position[i] - goal[i]) > 0.05 || Math.abs(velocity[i]) > 0.5) moving = true;
    }
    return { position, moving };
  };
}
