(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StockConsent = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function defaultNow() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  // A consent gate starts closed and must be armed for every visible reading
  // period. It uses a monotonic clock so changing the system time cannot make
  // the agreement actionable early.
  function createReadGate(options = {}) {
    const duration = Number.isFinite(options.duration) ? Math.max(0, options.duration) : 3000;
    const now = typeof options.now === 'function' ? options.now : defaultNow;
    let armed = false;
    let deadline = 0;

    return {
      duration,
      arm() {
        deadline = now() + duration;
        armed = true;
      },
      disarm() {
        armed = false;
        deadline = 0;
      },
      isReady() {
        return armed && now() >= deadline;
      },
      remaining() {
        return armed ? Math.max(0, deadline - now()) : duration;
      },
      secondsLeft() {
        return Math.ceil(this.remaining() / 1000);
      },
    };
  }

  return { createReadGate };
});
