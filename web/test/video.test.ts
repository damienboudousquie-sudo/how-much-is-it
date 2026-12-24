import { describe, expect, it } from "vitest";
import { videoName } from "../src/player/video";

describe("the name of a video", () => {
  it("says who and what, in letters every system takes", () => {
    expect(videoName({ player: "TYROOOO", title: "Delta Decision", version: "Extra" }, "mp4")).toBe("TYROOOO - Delta Decision [Extra].mp4");
    expect(videoName({ player: "", title: 'What/"Is": this?*', version: "<a>|b\\c" }, "webm")).toBe("What Is this [ a b c].webm");
    expect([...videoName({ player: "あ".repeat(80), title: "🎵".repeat(80), version: "x" }, "mp4")].length).toBe(124);
    expect(videoName({ player: "あ", title: "🎵".repeat(200), version: "x" }, "mp4").isWellFormed()).toBe(true);
  });
});
