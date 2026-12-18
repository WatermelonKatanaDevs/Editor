'use strict';

      const nativePerformance = globalThis.performance || null;
      const observers = new Set();
      const now = () => nativePerformance?.now?.() ?? Date.now();
      function publishEntry(entry) {
        for (const observer of observers) {
          if (!observer._entryTypes.has(entry.entryType)) continue;
          observer._records.push(entry);
          if (observer._scheduled) continue;
          observer._scheduled = true;
          queueMicrotask(() => {
            observer._scheduled = false;
            if (!observer._records.length || !observer._callback) return;
            const records = observer.takeRecords();
            observer._callback({
              getEntries: () => records,
              getEntriesByType: type => records.filter(item => item.entryType === type),
              getEntriesByName: name => records.filter(item => item.name === name)
            }, observer);
          });
        }
      }

      class Histogram {
        constructor(options = {}) {
          this._values = [];
          this._maxSamples = Math.max(1, Number(options.maxSamples) || 10000);
          this._lastDelta = null;
          this.reset();
        }
        record(value) {
          const sample = Number(value);
          if (!Number.isFinite(sample) || sample < 0) throw new RangeError('Histogram values must be finite non-negative numbers.');
          this._values.push(sample);
          if (this._values.length > this._maxSamples) this._values.shift();
          if (sample > 0xffffffff) this.exceeds++;
          if (this.count === 0) {
            this.min = sample;
            this.max = sample;
            this.mean = sample;
            this.stddev = 0;
            this.count = 1;
            this.sum = sample;
            this._m2 = 0;
            return;
          }
          this.min = Math.min(this.min, sample);
          this.max = Math.max(this.max, sample);
          this.count++;
          this.sum += sample;
          const delta = sample - this.mean;
          this.mean += delta / this.count;
          this._m2 += delta * (sample - this.mean);
          this.stddev = Math.sqrt(this._m2 / this.count);
        }
        recordDelta() {
          const current = now() * 1e6;
          if (this._lastDelta !== null) this.record(Math.max(0, current - this._lastDelta));
          this._lastDelta = current;
        }
        reset() {
          this._values = [];
          this.min = Number(0x7fffffffffffffffn);
          this.max = 0;
          this.mean = NaN;
          this.stddev = NaN;
          this.count = 0;
          this.sum = 0;
          this._m2 = 0;
          this._lastDelta = null;
          this.exceeds = 0;
        }
        percentile(percentile) {
          if (!this._values.length) return 0;
          const sorted = this._values.slice().sort((a, b) => a - b);
          const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(Number(percentile) / 100 * sorted.length) - 1));
          return sorted[index];
        }
        percentileBigInt(percentile) { return BigInt(Math.max(0, Math.floor(this.percentile(percentile)))); }
        get percentiles() {
          const result = new Map();
          for (let value = 0; value <= 100; value++) result.set(value, this.percentile(value));
          return result;
        }
        get percentilesBigInt() {
          const result = new Map();
          for (let value = 0; value <= 100; value++) result.set(value, this.percentileBigInt(value));
          return result;
        }
        get percentileBigIntMap() { return this.percentilesBigInt; }
        get minBigInt() {
          return this.count === 0 ? 0x7fffffffffffffffn : BigInt(Math.floor(this.min));
        }
        get maxBigInt() { return BigInt(Math.max(0, Math.floor(this.max))); }
      }

      class PerformanceObserver {
        constructor(callback) {
          if (typeof callback !== 'function') throw new TypeError('PerformanceObserver callback must be a function.');
          this._callback = callback;
          this._entryTypes = new Set();
          this._records = [];
          this._scheduled = false;
        }
        observe(options = {}) {
          if (Array.isArray(options.entryTypes)) this._entryTypes = new Set(options.entryTypes);
          else if (options.type) this._entryTypes = new Set([options.type]);
          else throw new TypeError('PerformanceObserver.observe() requires type or entryTypes.');
          observers.add(this);
        }
        disconnect() {
          observers.delete(this);
          this._records.length = 0;
          this._entryTypes.clear();
        }
        takeRecords() {
          const records = this._records.slice();
          this._records.length = 0;
          return records;
        }
      }
      PerformanceObserver.supportedEntryTypes = ['function', 'measure', 'mark'];

      const performanceApi = Object.create(null);
      performanceApi.now = now;
      performanceApi.timeOrigin = nativePerformance?.timeOrigin ?? Date.now() - now();
      for (const method of ['getEntries','getEntriesByType','getEntriesByName','toJSON']) {
        if (typeof nativePerformance?.[method] === 'function') {
          performanceApi[method] = nativePerformance[method].bind(nativePerformance);
        }
      }
      performanceApi.mark = function(name, options) {
        if (typeof nativePerformance?.mark !== 'function') throw new Error('performance.mark() is unavailable.');
        const entry = nativePerformance.mark(name, options);
        publishEntry(entry);
        return entry;
      };
      performanceApi.measure = function(name, startOrOptions, endMark) {
        if (typeof nativePerformance?.measure !== 'function') throw new Error('performance.measure() is unavailable.');
        const entry = nativePerformance.measure(name, startOrOptions, endMark);
        publishEntry(entry);
        return entry;
      };
      performanceApi.clearMarks = name => nativePerformance?.clearMarks?.(name);
      performanceApi.clearMeasures = name => nativePerformance?.clearMeasures?.(name);
      performanceApi.timerify = function(fn, options = {}) {
        if (typeof fn !== 'function') throw new TypeError('The "fn" argument must be of type function.');
        const histogram = options.histogram;
        function record(startTime, error) {
          const duration = Math.max(0, now() - startTime);
          histogram?.record?.(duration * 1e6);
          publishEntry({
            name: fn.name || '<anonymous>',
            entryType: 'function',
            startTime,
            duration,
            detail: error ? { error } : null,
            toJSON() {
              return {
                name: this.name, entryType: this.entryType,
                startTime: this.startTime, duration: this.duration, detail: this.detail
              };
            }
          });
        }
        return function(...args) {
          const startTime = now();
          let result;
          try { result = Reflect.apply(fn, this, args); }
          catch (error) { record(startTime, error); throw error; }
          if (result && typeof result.then === 'function') {
            return Promise.resolve(result).then(
              value => { record(startTime); return value; },
              error => { record(startTime, error); throw error; }
            );
          }
          record(startTime);
          return result;
        };
      };
      performanceApi.eventLoopUtilization = function() {
        const error = new Error('eventLoopUtilization() is not measurable in the browser runtime.');
        error.code = 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM';
        throw error;
      };

      module.exports = {
        performance: performanceApi,
        PerformanceObserver,
        PerformanceEntry: globalThis.PerformanceEntry,
        PerformanceMark: globalThis.PerformanceMark,
        PerformanceMeasure: globalThis.PerformanceMeasure,
        monitorEventLoopDelay(options = {}) {
          const resolution = options?.resolution === undefined ? 10 : options.resolution;
          if (!Number.isInteger(resolution) || resolution < 1 || resolution > 0x7fffffff) {
            const error = new RangeError(
              'The \"resolution\" option must be an integer between 1 and 2147483647.'
            );
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }

          const histogram = new Histogram();
          const resolutionNanoseconds = resolution * 1e6;
          let enabled = false;
          let timer = null;
          let expected = 0;

          const sample = () => {
            if (!enabled) return;

            const current = now() * 1e6;
            histogram.record(Math.max(0, current - expected));
            expected = current + resolutionNanoseconds;
            timer = globalThis.setTimeout(sample, resolution);
          };

          histogram.enable = function enable() {
            if (enabled) return false;
            enabled = true;
            expected = now() * 1e6 + resolutionNanoseconds;
            timer = globalThis.setTimeout(sample, resolution);
            return true;
          };

          histogram.disable = function disable() {
            if (!enabled) return false;
            enabled = false;
            if (timer !== null) globalThis.clearTimeout(timer);
            timer = null;
            return true;
          };

          const resetHistogram = histogram.reset.bind(histogram);
          histogram.reset = function reset() {
            resetHistogram();
            if (enabled) expected = now() * 1e6 + resolutionNanoseconds;
            return histogram;
          };

          return histogram;
        },
        createHistogram: options => new Histogram(options),
        constants: {
          NODE_PERFORMANCE_GC_MAJOR: 4,
          NODE_PERFORMANCE_GC_MINOR: 1,
          NODE_PERFORMANCE_GC_INCREMENTAL: 8,
          NODE_PERFORMANCE_GC_WEAKCB: 16,
          NODE_PERFORMANCE_GC_FLAGS_NO: 0,
          NODE_PERFORMANCE_GC_FLAGS_CONSTRUCT_RETAINED: 2,
          NODE_PERFORMANCE_GC_FLAGS_FORCED: 4,
          NODE_PERFORMANCE_GC_FLAGS_SYNCHRONOUS_PHANTOM_PROCESSING: 8,
          NODE_PERFORMANCE_GC_FLAGS_ALL_AVAILABLE_GARBAGE: 16,
          NODE_PERFORMANCE_GC_FLAGS_ALL_EXTERNAL_MEMORY: 32,
          NODE_PERFORMANCE_GC_FLAGS_SCHEDULE_IDLE: 64
        }
      };

