import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FrameToHostMessageSchema,
  HostToFrameMessageSchema,
  MolanThemeSchema,
  parseFrameToHostMessage,
  parseHostToFrameMessage,
} from "./index.js";

test("MolanThemeSchema 只接受四款纸面", () => {
  assert.equal(MolanThemeSchema.safeParse("night").success, true);
  assert.equal(MolanThemeSchema.safeParse("xuan").success, true);
  assert.equal(MolanThemeSchema.safeParse("paper").success, false);
});

test("HostToFrameMessageSchema init/setContent 正例", () => {
  const init = HostToFrameMessageSchema.parse({
    type: "init",
    value: "# hello",
    fileName: "demo.md",
    readOnly: false,
    dirty: false,
  });
  assert.equal(init.type, "init");

  const setContent = HostToFrameMessageSchema.parse({
    type: "setContent",
    value: "next",
    fileName: "demo.md",
    dirty: true,
  });
  assert.equal(setContent.dirty, true);
  assert.equal(setContent.readOnly, undefined);
  assert.equal(setContent.keepScroll, undefined);

  const kept = HostToFrameMessageSchema.parse({
    type: "setContent",
    value: "next",
    fileName: "demo.md",
    keepScroll: true,
  });
  assert.equal(kept.keepScroll, true);

  const initWithPosition = HostToFrameMessageSchema.parse({
    type: "init",
    value: "# hello",
    fileName: "demo.md",
    readPosition: "b3o96",
  });
  assert.equal(initWithPosition.readPosition, "b3o96");
  assert.equal(HostToFrameMessageSchema.safeParse({ type: "init", value: "x", readPosition: 3 }).success, false);
});

test("HostToFrameMessageSchema 拒绝缺字段", () => {
  assert.equal(
    HostToFrameMessageSchema.safeParse({ type: "init", value: "x" }).success,
    false,
  );
  assert.equal(
    HostToFrameMessageSchema.safeParse({ type: "unknown" }).success,
    false,
  );
});

test("FrameToHostMessageSchema 正例", () => {
  assert.deepEqual(FrameToHostMessageSchema.parse({ type: "ready" }), { type: "ready" });
  const state = FrameToHostMessageSchema.parse({
    type: "state",
    requestId: 1,
    value: "body",
    dirty: true,
    isPreview: false,
  });
  assert.equal(state.requestId, 1);
  assert.equal(state.isPreview, false);
});

test("parseHostToFrameMessage / parseFrameToHostMessage 安全解析", () => {
  assert.equal(parseHostToFrameMessage(null), null);
  assert.equal(parseHostToFrameMessage({ type: "find" })?.type, "find");
  assert.equal(parseHostToFrameMessage({ type: "formatBold" })?.type, "formatBold");
  assert.equal(parseHostToFrameMessage({ type: "cut" })?.type, "cut");
  assert.equal(parseHostToFrameMessage({ type: "undo" })?.type, "undo");
  assert.equal(parseHostToFrameMessage({ type: "redo" })?.type, "redo");
  assert.equal(parseHostToFrameMessage({ type: "formatItalic" })?.type, "formatItalic");
  assert.equal(parseHostToFrameMessage({ type: "formatLink" })?.type, "formatLink");
  assert.equal(parseHostToFrameMessage({ type: "toggleMode" })?.type, "toggleMode");
  assert.equal(parseHostToFrameMessage({ type: "outlineToggle" })?.type, "outlineToggle");
  assert.equal(parseHostToFrameMessage({ type: "openFeedback" })?.type, "openFeedback");
  const usage = parseFrameToHostMessage({ type: "usage", name: "find" });
  assert.equal(usage?.type, "usage");
  if (usage?.type === "usage") assert.equal(usage.name, "find");
  assert.equal(parseFrameToHostMessage({ type: "usage", name: "path" }), null);
  assert.equal(parseFrameToHostMessage({ type: "theme", theme: "hack" })?.theme, "hack");
  assert.equal(parseFrameToHostMessage({ type: "theme", theme: "bad" }), null);
  assert.equal(parseFrameToHostMessage({ type: "copyText", value: "abc" })?.type, "copyText");
  assert.equal(parseFrameToHostMessage({ type: "quickOpen" })?.type, "quickOpen");
  assert.equal(parseFrameToHostMessage({ type: "saveReadPosition", value: "b2o48" })?.value, "b2o48");
  assert.equal(parseFrameToHostMessage({ type: "saveReadPosition" }), null);
  assert.equal(
    parseFrameToHostMessage({ type: "savePastedImage", requestId: 2, mime: "image/png", data: "abc" })
      ?.type,
    "savePastedImage",
  );
  assert.equal(
    parseHostToFrameMessage({ type: "pastedImage", requestId: 3, markdown: "![x](a.png)" })?.type,
    "pastedImage",
  );
  assert.equal(
    parseFrameToHostMessage({ type: "saveExport", requestId: 4, filename: "note.html", text: "<p>hi</p>" })
      ?.type,
    "saveExport",
  );
  assert.equal(parseFrameToHostMessage({ type: "saveExport", requestId: 4, filename: "note.html" }), null);
  const savedExport = parseHostToFrameMessage({
    type: "savedExport",
    requestId: 4,
    status: "saved",
    path: "/tmp/note.html",
  });
  assert.equal(savedExport?.type, "savedExport");
  if (savedExport?.type === "savedExport") assert.equal(savedExport.path, "/tmp/note.html");
  assert.equal(
    parseHostToFrameMessage({ type: "savedExport", requestId: 4, status: "nope", path: "" }),
    null,
  );
  const selection = parseFrameToHostMessage({
    type: "selection",
    headingPath: ["用户故事"],
    quote: "作为用户我想要一键关灯。",
  });
  assert.equal(selection?.type, "selection");
  if (selection?.type === "selection") {
    assert.deepEqual(selection.headingPath, ["用户故事"]);
  }
});
