(() => {
  const main = typeof document !== "undefined";
  if (main && globalThis !== globalThis.top) return;
  const proto = main ? Worker.prototype : globalThis;
  const original = proto.postMessage;
  const seen = new WeakSet();
  const log = globalThis.pipeline = [];
  const input = (data) => data?.params?.payload?.type === "update-ui-element";
  const output = (data) =>
    data?.payload?.event?.startsWith('{"event":"output"');
  function receive(event) {
    const data = event.data?.data;
    if (main ? output(data) : input(data)) {
      log.push(["receive", performance.now()]);
    }
  }
  if (!main) globalThis.addEventListener("message", receive, true);
  proto.postMessage = function (...args) {
    const data = args[0]?.data;
    if (main && !seen.has(this)) {
      seen.add(this);
      this.addEventListener("message", receive, true);
    }
    if (main ? input(data) : output(data)) {
      log.push(["send", performance.now()]);
    }
    return original.apply(this, args);
  };
  if (!main) return;
  globalThis.addEventListener("pointermove", (e) => {
    if (e.buttons) log.push(["pointer", performance.now(), e.timeStamp]);
  }, true);
  // Match only the Reveal readiness observers by their attribute filter.
  globalThis.MutationObserver = class extends MutationObserver {
    constructor(callback) {
      super((records, observer) => {
        if (!observer.readiness || !globalThis.profiling) {
          return callback(records, observer);
        }
        if (globalThis.skipReadiness) return;
        const start = performance.now();
        callback(records, observer);
        log.push(["observer", start, performance.now() - start]);
      });
    }
    observe(target, options) {
      this.readiness = options?.attributeFilter?.includes("data-cell-role");
      return super.observe(target, options);
    }
  };
})();
