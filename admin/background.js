// Removes a photo's background in this browser, using U-2-Net (Apache-2.0).
// The photo stays on this computer: only the runtime and the model are downloaded.
window.NebulaBackground = (function () {
  "use strict";

  var CACHE = "nebula-background-v1";
  var MODEL = "https://huggingface.co/BritishWerewolf/U-2-Net/resolve/c08042b462485d8597c89d3ce831d00be8582c5c/onnx/model.onnx";
  var MODEL_BYTES = 175997641;
  var RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
  var SIZE = 320; // The only input size this model accepts.

  // Runs in a worker, so the page stays smooth and the downloaded code can't reach the signed-in session.
  function workerMain() {
    var session = null;

    async function fetchModel(job) {
      var cache = null;
      try { cache = await caches.open(job.cache); } catch (e) {}
      var saved = cache && await cache.match(job.model);
      if (saved) return new Uint8Array(await saved.arrayBuffer());
      var res = await fetch(job.model);
      if (!res.ok) throw new Error("download");
      var reader = res.body.getReader(), bytes = new Uint8Array(job.modelBytes), got = 0;
      for (;;) {
        var part = await reader.read();
        if (part.done) break;
        if (got + part.value.length > bytes.length) {
          var bigger = new Uint8Array((got + part.value.length) * 2);
          bigger.set(bytes);
          bytes = bigger;
        }
        bytes.set(part.value, got);
        got += part.value.length;
        postMessage({ id: job.id, progress: Math.min(got / job.modelBytes, 1) });
      }
      bytes = bytes.subarray(0, got);
      if (cache) await cache.put(job.model, new Response(bytes)).catch(function () {});
      return bytes;
    }

    async function loadModel(job) {
      if (session) return session;
      self.importScripts(job.runtime + "ort.wasm.min.js");
      self.ort.env.wasm.wasmPaths = job.runtime;
      self.ort.env.wasm.numThreads = 1;
      session = await self.ort.InferenceSession.create(await fetchModel(job), { executionProviders: ["wasm"] });
      return session;
    }

    function predict(small, s) {
      var n = s * s, input = new Float32Array(3 * n);
      var mean = [.485, .456, .406], deviation = [.229, .224, .225];
      for (var i = 0; i < n; i++) {
        for (var k = 0; k < 3; k++) input[k * n + i] = (small[i * 4 + k] / 255 - mean[k]) / deviation[k];
      }
      var feeds = {};
      feeds[session.inputNames[0]] = new self.ort.Tensor("float32", input, [1, 3, s, s]);
      return session.run(feeds).then(function (out) {
        return out[session.outputNames[0]].data; // The first output is the finished mask.
      });
    }

    function upscale(mask, s, w, h) {
      var low = Infinity, high = -Infinity, i;
      for (i = 0; i < mask.length; i++) {
        if (mask[i] < low) low = mask[i];
        if (mask[i] > high) high = mask[i];
      }
      var range = high - low || 1, out = new Float32Array(w * h);
      for (var y = 0; y < h; y++) {
        var fy = (y + .5) / h * s - .5, y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(s - 1, y0 + 1), ty = Math.max(0, fy - y0);
        for (var x = 0; x < w; x++) {
          var fx = (x + .5) / w * s - .5, x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(s - 1, x0 + 1), tx = Math.max(0, fx - x0);
          var top = mask[y0 * s + x0] * (1 - tx) + mask[y0 * s + x1] * tx;
          var bottom = mask[y1 * s + x0] * (1 - tx) + mask[y1 * s + x1] * tx;
          out[y * w + x] = ((top * (1 - ty) + bottom * ty) - low) / range;
        }
      }
      return out;
    }

    function boxBlur(src, w, h, r) {
      var sums = new Float64Array((w + 1) * (h + 1)), out = new Float32Array(w * h), x, y;
      for (y = 0; y < h; y++) {
        var row = 0;
        for (x = 0; x < w; x++) {
          row += src[y * w + x];
          sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
        }
      }
      for (y = 0; y < h; y++) {
        var a = Math.max(0, y - r), b = Math.min(h, y + r + 1);
        for (x = 0; x < w; x++) {
          var l = Math.max(0, x - r), m = Math.min(w, x + r + 1);
          out[y * w + x] = (sums[b * (w + 1) + m] - sums[a * (w + 1) + m] - sums[b * (w + 1) + l] + sums[a * (w + 1) + l]) / ((b - a) * (m - l));
        }
      }
      return out;
    }

    // The mask is only 320px across. A guided filter snaps its soft edge onto the edges in the full photo.
    function refine(mask, pixels, w, h) {
      var n = w * h, grey = new Float32Array(n), greySquared = new Float32Array(n), product = new Float32Array(n), i;
      for (i = 0; i < n; i++) {
        grey[i] = (pixels[i * 4] * .299 + pixels[i * 4 + 1] * .587 + pixels[i * 4 + 2] * .114) / 255;
        greySquared[i] = grey[i] * grey[i];
        product[i] = grey[i] * mask[i];
      }
      var r = Math.max(4, Math.round(Math.max(w, h) / 160));
      var meanGrey = boxBlur(grey, w, h, r), meanMask = boxBlur(mask, w, h, r);
      var meanSquared = boxBlur(greySquared, w, h, r), meanProduct = boxBlur(product, w, h, r);
      var slope = new Float32Array(n), offset = new Float32Array(n);
      for (i = 0; i < n; i++) {
        slope[i] = (meanProduct[i] - meanGrey[i] * meanMask[i]) / (meanSquared[i] - meanGrey[i] * meanGrey[i] + .0004);
        offset[i] = meanMask[i] - slope[i] * meanGrey[i];
      }
      slope = boxBlur(slope, w, h, r);
      offset = boxBlur(offset, w, h, r);
      var alpha = new Uint8ClampedArray(n);
      for (i = 0; i < n; i++) {
        var v = Math.min(1, Math.max(0, (slope[i] * grey[i] + offset[i] - .2) / .6)); // Clears the faint halo.
        alpha[i] = v * v * (3 - 2 * v) * 255;
      }
      return alpha;
    }

    self.onmessage = async function (e) {
      var job = e.data;
      try {
        await loadModel(job);
        postMessage({ id: job.id, cutting: true });
        var mask = await predict(job.small, job.size);
        var alpha = refine(upscale(mask, job.size, job.width, job.height), job.pixels, job.width, job.height);
        postMessage({ id: job.id, alpha: alpha }, [alpha.buffer]);
      } catch (error) {
        postMessage({ id: job.id, failed: error && error.message === "download" ? "download" : "run" });
      }
    };
  }

  var worker = null, lastJob = 0;

  function startWorker() {
    if (worker) return worker;
    var source = new Blob(["(" + workerMain.toString() + ")()"], { type: "text/javascript" });
    worker = new Worker(URL.createObjectURL(source));
    return worker;
  }

  function cut(canvas, onProgress) {
    return new Promise(function (resolve, reject) {
      var small = document.createElement("canvas");
      small.width = small.height = SIZE;
      var context = small.getContext("2d", { willReadFrequently: true });
      context.imageSmoothingQuality = "high";
      context.drawImage(canvas, 0, 0, SIZE, SIZE);
      var thumbnail = context.getImageData(0, 0, SIZE, SIZE).data;
      var pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      var job = startWorker(), id = ++lastJob;
      var fail = function (code) {
        job.terminate();
        worker = null;
        reject(new Error(code));
      };
      job.onerror = function () { fail("run"); };
      job.onmessage = function (e) {
        if (e.data.id !== id) return; // An earlier photo the admin has since closed.
        if (e.data.alpha) return resolve(e.data.alpha);
        if (e.data.failed) return fail(e.data.failed);
        onProgress(e.data);
      };
      job.postMessage({
        id: id, cache: CACHE, model: MODEL, modelBytes: MODEL_BYTES, runtime: RUNTIME,
        size: SIZE, small: thumbnail, pixels: pixels, width: canvas.width, height: canvas.height
      }, [thumbnail.buffer, pixels.buffer]);
    });
  }

  // True once the model is saved in this browser, so no download is needed.
  function isReady() {
    try {
      return caches.open(CACHE).then(function (c) { return c.match(MODEL); }).then(Boolean).catch(function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  return { cut: cut, isReady: isReady };
})();
