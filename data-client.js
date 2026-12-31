/* Static snapshot validation and short-lived, in-memory request sharing. */
const AtlasData = (() => {
  // This public preview accepts one reviewed fixture. Update the pin only
  // alongside a reviewed fixture change. The manifest cannot authenticate itself.
  const previewDigest = "7f66dd23360e8a7a747e8270888e8b0b9164e22a6268b0ecba598ee1645bc357";
  let catalogue;
  const cache = new Map();

  async function read(path, digest) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(path, { signal: controller.signal, cache: "no-store" });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
        throw new Error("Data response unavailable");
      }
      if (!digest) return await response.json();
      const bytes = await response.arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const actual = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
      if (actual !== digest) throw new Error("Snapshot mismatch");
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } finally {
      clearTimeout(timeout);
    }
  }

  function validateMetric(value, spec, manifest) {
    const geographies = spec.geographies || manifest.geographies;
    if (!Array.isArray(value?.points) || !value.points.length || !Array.isArray(value.metadata)) {
      throw new Error("Invalid metric payload");
    }
    const keys = new Set();
    for (const p of value.points) {
      if (!Array.isArray(p) || p.length !== 6 || !Object.hasOwn(geographies, p[0]) ||
          !spec.periods.includes(p[1]) || !spec.sectors.includes(p[2]) ||
          !(spec.imputation ? ["without", "with"].includes(p[3]) : p[3] === "") ||
          !Number.isFinite(p[4]) || !Number.isInteger(p[5]) || !value.metadata[p[5]] ||
          !Array.isArray(value.metadata[p[5]].links)) throw new Error("Invalid observation");
      const key = p.slice(0, 4).join("|");
      if (keys.has(key)) throw new Error("Duplicate observation");
      keys.add(key);
    }
    return value;
  }

  async function open() {
    const packet = await read("data/bootstrap.json", previewDigest);
    const manifest = packet?.catalogue;
    const first = manifest?.metrics?.find(({ id }) => id === "mpce");
    if (manifest?.scope !== "synthetic-demo" || packet.firstMetric?.points?.length !== 72 ||
        manifest.schema_version !== 1 || !/^[a-f0-9]{64}$/.test(manifest.build_id) ||
        Object.keys(manifest.geographies || {}).length !== 36 || !first || !manifest.chunks ||
        manifest.default_selection?.metric !== first.id) {
      throw new Error("Unknown dashboard snapshot");
    }
    for (const [id, chunk] of Object.entries(manifest.chunks)) {
      if (!/^[a-z][a-z0-9-]*$/.test(id) || !/^[a-f0-9]{64}$/.test(chunk.sha256) ||
          chunk.path !== "data/" + id + "-" + chunk.sha256.slice(0, 20) + ".json" ||
          !Number.isSafeInteger(chunk.bytes) || chunk.bytes < 1) throw new Error("Invalid data chunk reference");
    }
    if (!manifest.metrics.every(({ id }) => manifest.chunks[id])) throw new Error("Incomplete snapshot");
    validateMetric(packet.firstMetric, first, manifest);
    catalogue = manifest;
    cache.set(first.id, Promise.resolve(packet.firstMetric));
    return manifest;
  }

  function load(id) {
    if (!cache.has(id)) {
      const spec = catalogue.metrics.find((metric) => metric.id === id);
      const path = id === "release-watch" && catalogue.releaseWatch ? "data/release-watch.json" :
        Object.hasOwn(catalogue.chunks, id) ? catalogue.chunks[id].path : undefined;
      if (!path) return Promise.reject(new Error("Data is unavailable in this preview"));
      const request = read(path).then((value) => spec ? validateMetric(value, spec, catalogue) : value);
      cache.set(id, request);
      request.catch(() => cache.delete(id));
    }
    return cache.get(id);
  }

  return { open, load };
})();
