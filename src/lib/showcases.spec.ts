import { describe, expect, it } from "vitest";
import { parseRooms, roomFrom } from "./showcases";

describe("parseRooms", () => {
  it("expands ranges and keeps names", () => {
    expect(parseRooms("101-103, Pool bar\n201")).toEqual(["101", "102", "103", "Pool bar", "201"]);
  });
  it("keeps leading zeros, accepts reversed ranges, drops duplicates", () => {
    expect(parseRooms("03-01, 02")).toEqual(["01", "02", "03"]);
  });
  it("caps at 300 cards", () => {
    expect(parseRooms("1-1000")).toHaveLength(300);
  });
});

describe("roomFrom", () => {
  it("reads a plain room", () => {
    expect(roomFrom("?room=204")).toBe("204");
    expect(roomFrom("?room=Villa%203")).toBe("Villa 3");
  });
  it("ignores anything else", () => {
    expect(roomFrom("?room=<script>")).toBeNull();
    expect(roomFrom("")).toBeNull();
  });
});
