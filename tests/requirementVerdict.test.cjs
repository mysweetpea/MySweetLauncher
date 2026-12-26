const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadModule } = require("./helpers/loadModule.cjs");

const load = () => loadModule("src/lib/requirementVerdict.js");
const GIB = 1024 ** 3;

const PROFILE = {
  os: "Microsoft Windows 11 Education",
  cpu: "AMD Ryzen 7 9700X 8-Core Processor",
  cpuClockMhz: 3800,
  gpu: "NVIDIA GeForce RTX 4070 Ti SUPER",
  ramBytes: 32 * GIB,
  disks: [{ Drive: "C:\\", FreeSpace: 300 * GIB }, { Drive: "D:\\", FreeSpace: 50 * GIB }],
};

test("requirementKey maps Steam row labels onto canRunCheck keys", async () => {
  const { requirementKey } = await load();
  assert.equal(requirementKey("OS"), "os");
  assert.equal(requirementKey("Processor"), "cpu");
  assert.equal(requirementKey("Memory"), "ram");
  assert.equal(requirementKey("Graphics"), "gpu");
  assert.equal(requirementKey("Storage"), "storage");
  assert.equal(requirementKey("Min RAM"), "ram");
  assert.equal(requirementKey("Network"), null);
  assert.equal(requirementKey("Additional Notes"), null);
  assert.equal(requirementKey(""), null);
});

test("specsFromProfile reads the OS name, release, arch and memory", async () => {
  const { specsFromProfile } = await load();
  const specs = specsFromProfile(PROFILE);
  assert.deepEqual([specs.platform, specs.osRelease, specs.arch], ["win32", "10.0.22631", "x64"]);
  assert.equal(specs.totalMemory, 32 * GIB);
  assert.equal(specsFromProfile({ ...PROFILE, os: "Microsoft Windows 8.1 Pro" }).osRelease, "6.3.9600");
  assert.equal(specsFromProfile({ ...PROFILE, os: "Microsoft Windows 7" }).osRelease, "6.1.7601");
  const steamos = specsFromProfile({ ...PROFILE, os: "SteamOS" });
  assert.deepEqual([steamos.platform, steamos.osRelease], ["unknown", ""]);
  assert.equal(specsFromProfile({ ...PROFILE, os: "Microsoft Windows 11 32-bit" }).arch, "x86");
  assert.equal(specsFromProfile({ ...PROFILE, os: "Windows x86-64" }).arch, "x64");
  assert.equal(specsFromProfile(null), null);
});

test("requirementVerdict judges each comparable row against its own value", async () => {
  const { requirementVerdict } = await load();
  const rows = [
    { label: "OS", value: "Windows 10" },
    { label: "Processor", value: "Intel Core i9-14900K" },
    { label: "Memory", value: "16 GB RAM" },
    { label: "Graphics", value: "NVIDIA GeForce GTX 750 Ti" },
    { label: "Network", value: "Broadband internet connection" },
    { label: "Storage", value: "10+ GB available space" },
  ];
  const verdict = requirementVerdict(rows, PROFILE);
  assert.deepEqual(
    verdict.checks.map(check => [check.index, check.key, check.status]),
    [
      [0, "os", "pass"],
      [1, "cpu", "fail"],
      [2, "ram", "pass"],
      [3, "gpu", "pass"],
      [5, "storage", "pass"],
    ]
  );
  assert.equal(verdict.status, "fail");
  assert.equal(requirementVerdict([{ label: "Graphics", value: "NVIDIA GeForce RTX 4080" }], PROFILE).status, "close");
  assert.equal(requirementVerdict([{ label: "Processor", value: "Intel Core i5-750" }], PROFILE).status, "unknown");
});

test("requirementVerdict tolerates a little under the RAM figure and fails a clear shortfall", async () => {
  const { requirementVerdict } = await load();
  const near = { ...PROFILE, ramBytes: 15.8 * GIB };
  assert.equal(requirementVerdict([{ label: "Memory", value: "16 GB RAM" }], near).status, "pass");
  const low = { ...PROFILE, ramBytes: 7 * GIB };
  const verdict = requirementVerdict([{ label: "Memory", value: "16 GB RAM" }], low);
  assert.equal(verdict.status, "fail");
  assert.equal(verdict.checks[0].status, "fail");
});

test("requirementVerdict uses the roomiest drive and returns unknown without data", async () => {
  const { requirementVerdict } = await load();
  const tight = { ...PROFILE, disks: [{ FreeSpace: 5 * GIB }, { FreeSpace: 40 * GIB }] };
  assert.equal(requirementVerdict([{ label: "Storage", value: "50 GB available space" }], tight).checks[0].status, "fail");
  assert.equal(requirementVerdict([{ label: "Storage", value: "20 GB available space" }], tight).checks[0].status, "pass");
  const noDisk = { ...PROFILE, disks: [] };
  assert.equal(requirementVerdict([{ label: "Storage", value: "20 GB available space" }], noDisk).status, "unknown");
  assert.equal(requirementVerdict([{ label: "Memory", value: "8 GB RAM" }], { ...PROFILE, ramBytes: 0 }).status, "unknown");
  const linuxProfile = { ...PROFILE, os: "SteamOS" };
  assert.equal(requirementVerdict([{ label: "OS", value: "Windows 10" }], linuxProfile).status, "unknown");
  assert.equal(requirementVerdict([{ label: "Network", value: "Broadband" }], PROFILE), null);
  assert.equal(requirementVerdict([{ label: "Memory", value: "8 GB RAM" }], null), null);
});

test("requirementVerdict handles Playnite Min/Rec duplicates and bare OS versions", async () => {
  const { requirementVerdict } = await load();
  const profile = { ...PROFILE, ramBytes: 12 * GIB };
  const rows = [
    { label: "Min RAM", value: "8 GB" },
    { label: "Rec RAM", value: "24 GB" },
    { label: "Min OS", value: "10" },
  ];
  const verdict = requirementVerdict(rows, profile);
  assert.deepEqual(
    verdict.checks.map(check => [check.index, check.key, check.status]),
    [
      [0, "ram", "pass"],
      [1, "ram", "fail"],
      [2, "os", "pass"],
    ]
  );
  assert.equal(verdict.status, "fail", "the stricter Rec row is judged on its own value");
});
