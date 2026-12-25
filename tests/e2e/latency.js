((slide, [name, event, expected, first]) => {
  // Stay inside the browser clock. Playwright actionability checks and
  // Python round trips are outside the measurement interval.
  const roots = [slide];
  for (const root of roots) {
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) roots.push(element.shadowRoot);
    }
  }
  function find(selector) {
    for (const root of roots) {
      const node = root.querySelector(selector);
      if (node) return node;
    }
  }
  const target = name === "altair" ? find("iframe").contentWindow : globalThis;
  const output = () => {
    if (name === "reproduccion") {
      return getComputedStyle(find(".ampliacion")).animationPlayState;
    }
    if (name === "plotly") {
      const ticks = find(".js-plotly-plot").querySelectorAll(".xtick text");
      const tick = ticks[ticks.length - 1];
      return tick && tick.textContent !== "9" ? "zoom" : "original";
    }
    if (name === "altair") {
      const tip = target.document.querySelector("#vg-tooltip-element.visible");
      return tip?.innerText || "";
    }
    const svg = find('svg[role="img"]');
    return svg?.getBoundingClientRect().width
      ? svg.getAttribute("aria-label")
      : "";
  };
  if (output()?.includes(expected)) {
    throw Error("Target was already displayed: " + expected);
  }
  globalThis.demoSample = new Promise((resolve) => {
    let previous;
    const shape = first && name === "reproduccion" ? find(".ampliacion") : null;
    const width = shape?.getBoundingClientRect().width;
    const start = (e) => {
      const tick = () => {
        previous = output();
        if (!previous?.includes(expected)) {
          target.requestAnimationFrame(tick);
          return;
        }
        const detected = target.performance.now() - e.timeStamp;
        // Allow a paint opportunity. This does not measure the physical display.
        target.requestAnimationFrame(() => {
          const result = {
            detected,
            frame: target.performance.now() - e.timeStamp,
          };
          function finish() {
            if (shape) {
              if (Math.abs(shape.getBoundingClientRect().width - width) < 1) {
                target.requestAnimationFrame(finish);
                return;
              }
              result.motion = target.performance.now() - e.timeStamp;
            }
            clearTimeout(timeout);
            resolve(result);
          }
          finish();
        });
      };
      target.requestAnimationFrame(tick);
    };
    const timeout = setTimeout(
      () => resolve({ error: "response timeout", previous, expected }),
      5000,
    );
    target.addEventListener(event, start, { capture: true, once: true });
  });
});
