((shape, duration) => {
  const initial = shape.getBoundingClientRect().width;
  const frames = [];
  globalThis.motionResult = new Promise((resolve) => {
    globalThis.addEventListener("click", (event) => {
      const sample = (timestamp) => {
        const width = shape.getBoundingClientRect().width;
        frames.push({
          timestamp,
          elapsed: performance.now() - event.timeStamp,
          width,
          running: getComputedStyle(shape).animationPlayState === "running",
        });
        if (frames.at(-1).elapsed < duration) requestAnimationFrame(sample);
        else resolve({ initial, frames });
      };
      requestAnimationFrame(sample);
    }, { capture: true, once: true });
  });
});
