const test = require("node:test");
const assert = require("node:assert/strict");

const { attachAutoCollection } =
  require("../../station/station2/auto-collection");

const { attachStation2Operations } =
  require("../../station/station2/operations");

const { attachDetectionMonitor } =
  require("../../station/station2/detection-monitor");

test("Station 2 automatic collector is available", () => {
  assert.equal(typeof attachAutoCollection, "function");
});

test("Station 2 operations module is available", () => {
  assert.equal(typeof attachStation2Operations, "function");
});

test("Station 2 detection monitor is available", () => {
  assert.equal(typeof attachDetectionMonitor, "function");
});
