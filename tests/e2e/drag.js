((slide, [index, goal]) => {
  const roots = [slide];
  for (const root of roots) {
    for (const node of root.querySelectorAll("*")) {
      if (node.shadowRoot) roots.push(node.shadowRoot);
    }
  }
  const findAll = (selector) =>
    roots.flatMap((root) => Array.from(root.querySelectorAll(selector)));
  const thumb = findAll('[role="slider"]')[index];
  const value = () => Number(thumb.getAttribute("aria-valuenow"));
  const output = () => {
    const svg = findAll('svg[role="img"]')[0];
    if (!svg?.getBoundingClientRect().width) return null;
    const nums = svg.getAttribute("aria-label").match(/[\d.]+/g);
    return Number(nums[slide.id === "intervalo" ? index : 0]);
  };
  const initial = value();
  if (output() !== initial || initial === goal) {
    throw Error("Invalid initial state: " + [initial, output(), goal]);
  }
  const dom = globalThis.profiling
    ? new MutationObserver(() => {
      const svg = findAll('svg[role="img"]')[0];
      const label = svg?.getAttribute("aria-label");
      if (label) globalThis.pipeline.push(["svg", performance.now(), label]);
    })
    : null;
  dom?.observe(findAll('svg[role="img"]')[0].getRootNode(), {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-label"],
  });
  const changes = [], frames = [], outputs = [];
  let down, up, lastEvent, lastValue = initial, lastOutput = initial, moves = 0;
  const events = new AbortController();
  const capture = (e) => {
    if (e.type === "pointerdown") down = e.timeStamp;
    if (down === undefined) return;
    if (e.type === "pointerup") up = e.timeStamp;
    else lastEvent = e.timeStamp;
    if (e.type === "pointermove" && !up) moves++;
  };
  for (const type of ["pointerdown", "pointermove", "pointerup"]) {
    globalThis.addEventListener(type, capture, {
      capture: true,
      signal: events.signal,
    });
  }
  const observer = new MutationObserver(() => {
    const n = value();
    if (n !== lastValue) {
      changes.push({ value: n, input: lastEvent, thumb: performance.now() });
      lastValue = n;
    }
  });
  observer.observe(thumb, {
    attributes: true,
    attributeFilter: ["aria-valuenow"],
  });
  globalThis.dragResult = new Promise((resolve) => {
    let done = false;
    function finish(error) {
      done = true;
      observer.disconnect();
      dom?.disconnect();
      events.abort();
      clearTimeout(timeout);
      resolve({
        initial,
        goal,
        down,
        up,
        moves,
        changes,
        outputs,
        frames,
        error,
      });
    }
    function sample(timestamp) {
      if (done) return;
      if (down !== undefined) {
        frames.push(timestamp);
        const n = output();
        const now = performance.now();
        if (outputs.length && !outputs.at(-1).frame) outputs.at(-1).frame = now;
        if (n !== null && n !== lastOutput) {
          outputs.push({ value: n, detected: now });
          lastOutput = n;
        }
        if (
          up !== undefined && value() === goal && n === goal &&
          outputs.at(-1)?.frame
        ) {
          finish(null);
          return;
        }
      }
      requestAnimationFrame(sample);
    }
    const timeout = setTimeout(
      () => finish("Final value did not settle"),
      6500,
    );
    requestAnimationFrame(sample);
  });
});
